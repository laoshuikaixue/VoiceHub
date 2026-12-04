import assert from 'node:assert/strict'
import test from 'node:test'
import { isStoragePlayback, resolveStoragePlayback, storageUrlExpired } from '../../app/utils/storage-playback.ts'
import { lyricTrackDuration, lyricTrackIdentity } from '../../app/utils/lyric/trackIdentity.ts'

const requests: string[] = []
Object.assign(globalThis, { $fetch: async (path: string) => {
  requests.push(path)
  if (path.endsWith('/2/play-url')) return { playUrl: 'https://bucket.example/b.mp3?v=2', audioSource: 'storage', audioVersion: 'v2', playUrlExpiresAt: Date.now() + 60_000 }
  return { playUrl: 'https://bucket.example/a.mp3?v=1', audioSource: 'storage', audioVersion: 'v1', playUrlExpiresAt: Date.now() + 60_000 }
} })

test('仅存储来源进入专用续签，平台歌曲不受影响', () => {
  assert.equal(isStoragePlayback({ audioSource: 'storage' }), true)
  assert.equal(isStoragePlayback({ audioSource: 'platform', playUrl: 'https://x' }), false)
  assert.equal(isStoragePlayback(null), false)
  assert.equal(storageUrlExpired({ audioSource: 'storage', playUrl: null }), true)
  assert.equal(storageUrlExpired({ audioSource: 'storage', playUrl: 'x', playUrlExpiresAt: Date.now() + 120_000 }), false)
})

test('未过期直接复用，过期后按歌曲 ID 续签且并发合并', async () => {
  requests.length = 0
  const fresh = { id: 1, audioSource: 'storage', audioVersion: 'v1', playUrl: 'https://bucket.example/a.mp3', playUrlExpiresAt: Date.now() + 120_000 }
  assert.equal(await resolveStoragePlayback(fresh), 'https://bucket.example/a.mp3')
  assert.equal(requests.length, 0)

  const stale = { id: 1, audioSource: 'storage', audioVersion: 'v1', playUrl: 'https://bucket.example/a.mp3', playUrlExpiresAt: Date.now() - 1 }
  const [a, b] = await Promise.all([resolveStoragePlayback(stale), resolveStoragePlayback(stale)])
  assert.equal(a, 'https://bucket.example/a.mp3?v=1')
  assert.equal(b, a)
  assert.deepEqual(requests, ['/api/songs/1/play-url'])
  assert.equal(stale.playUrlExpiresAt > Date.now(), true)
})

test('资源版本变化时不把新链接写回旧歌曲，并带可本地化错误码', async () => {
  const stale = { id: 2, audioSource: 'storage', audioVersion: 'old', playUrl: null }
  await assert.rejects(() => resolveStoragePlayback(stale), (error: any) => error.data?.code === 'STORAGE_PLAYBACK_CHANGED')
  await assert.rejects(() => resolveStoragePlayback({ audioSource: 'storage', playUrl: null }), (error: any) => error.data?.code === 'STORAGE_PLAYBACK_UNAVAILABLE')
})

test('歌词身份包含文件版本与秒级时长，续签不触发重新匹配', () => {
  const base = { id: 5, title: '歌', artist: '手', durationSeconds: 200 }
  assert.equal(lyricTrackDuration(base), 200_000)
  assert.equal(lyricTrackDuration({ duration: 200 }), 200_000)
  assert.equal(lyricTrackDuration({ durationSeconds: 0 }), undefined)
  const identity = lyricTrackIdentity({ ...base, audioSource: 'storage', audioVersion: 'v1' })
  assert.notEqual(identity, lyricTrackIdentity({ ...base, audioSource: 'storage', audioVersion: 'v2' }))
  assert.equal(identity, lyricTrackIdentity({ ...base, audioSource: 'storage', audioVersion: 'v1', playUrl: 'https://other' }))
  assert.equal(lyricTrackIdentity(null), null)
})
