import assert from 'node:assert/strict'
import test from 'node:test'
import { getStoragePolicy, getStoragePolicyLimits, matchesStorageFileHeader, storageTargetHash, validateStorageUpload } from '../../server/utils/storage/file-policy.ts'
import { mapSongStorageSettings, songStoragePlayback } from '../../server/utils/storage/song-storage.ts'
import { presignStorageUrl } from '../../server/utils/storage/s3-presign.ts'

const runtime = mapSongStorageSettings({ storageAccessMode: 'private', storageEndpoint: 'https://s3.example.com',
  storageBucket: 'voicehub', storageAccessKey: 'test', storageSecretKey: 'test', storageSignedUrlTtlSeconds: 300 })
const now = new Date('2026-12-03T00:00:00Z')

test('未开放业务不能借通用模块上传图片或任意文件', () => {
  assert.equal(getStoragePolicy('song-audio').permission, 'songs:write')
  assert.throws(() => getStoragePolicy('announcement-image'))
  assert.throws(() => getStoragePolicy('__proto__'))
  assert.throws(() => validateStorageUpload('song-audio', 'test.svg', 1024, { maxFileSizeMb: 100, allowedExtensions: ['svg'] }))
  assert.throws(() => validateStorageUpload('song-audio', 'test.png', 1024, { maxFileSizeMb: 100, allowedExtensions: ['png'] }))
  assert.equal(validateStorageUpload('song-audio', 'test.mp3', 1024, runtime).contentType, 'audio/mpeg')
})

test('封面策略只接受图片类型与自身大小上限', () => {
  const limits = getStoragePolicyLimits('song-cover')!
  assert.equal(limits.maxFileSizeMb, 10)
  assert.deepEqual(limits.allowedExtensions, ['jpg', 'jpeg', 'png', 'webp', 'gif'])
  assert.equal(getStoragePolicyLimits('song-audio'), null)
  assert.equal(validateStorageUpload('song-cover', 'cover.PNG', 2048, limits).contentType, 'image/png')
  assert.throws(() => validateStorageUpload('song-cover', 'cover.svg', 2048, limits))
  assert.throws(() => validateStorageUpload('song-cover', 'cover.mp3', 2048, limits))
  assert.throws(() => validateStorageUpload('song-cover', 'cover.png', 11 * 1024 * 1024, limits))
})

test('站点图片策略只允许系统设置写权限上传图片', () => {
  const policy = getStoragePolicy('site-image')
  assert.equal(policy.permission, 'system-settings:write')
  const limits = getStoragePolicyLimits('site-image')!
  assert.equal(limits.maxFileSizeMb, 10)
  assert.deepEqual(limits.allowedExtensions, ['jpg', 'jpeg', 'png', 'webp', 'gif'])
  assert.equal(validateStorageUpload('site-image', 'logo.PNG', 2048, limits).contentType, 'image/png')
  assert.throws(() => validateStorageUpload('site-image', 'logo.svg', 2048, limits))
  assert.throws(() => validateStorageUpload('site-image', 'logo.mp3', 2048, limits))
  assert.throws(() => validateStorageUpload('site-image', 'logo.png', 11 * 1024 * 1024, limits))
})

test('文件头验证拒绝 HTML 伪装，图片类别可复用验证', () => {
  const bytes = (text: string) => new TextEncoder().encode(text.padEnd(20, ' '))
  assert.equal(matchesStorageFileHeader('mp3', bytes('<html>bad</html>')), false)
  assert.equal(matchesStorageFileHeader('wav', bytes('RIFF1234WAVE')), true)
  assert.equal(matchesStorageFileHeader('webp', bytes('RIFF1234WEBP')), true)
  assert.equal(matchesStorageFileHeader('gif', bytes('GIF89a')), true)
  assert.equal(matchesStorageFileHeader('svg', bytes('<svg></svg>')), false)
})

test('配置的签名有效期传到播放响应，续签不改变资源版本', () => {
  const first = songStoragePlayback({ storageKey: 'songs/a.mp3' }, runtime.config, now)
  const second = songStoragePlayback({ storageKey: 'songs/a.mp3' }, runtime.config, new Date(now.getTime() + 5000))
  assert.equal(new URL(first.playUrl!).searchParams.get('X-Amz-Expires'), '300')
  assert.equal(first.playUrlExpiresAt, now.getTime() + 300_000)
  assert.equal(first.audioVersion, second.audioVersion)
  assert.notEqual(first.playUrl, second.playUrl)
})

test('目标身份不受密钥轮换影响，但换桶或前缀会改变', () => {
  const target = storageTargetHash(runtime.config)
  assert.equal(storageTargetHash({ ...runtime.config, secretKey: 'rotated' }), target)
  assert.notEqual(storageTargetHash({ ...runtime.config, bucket: 'other' }), target)
  assert.notEqual(storageTargetHash({ ...runtime.config, pathPrefix: 'other' }), target)
})

test('条件复制请求头进入真实签名而非仅中间对象', () => {
  const result = presignStorageUrl({ config: runtime.config, method: 'PUT', key: 'songs/final/a.mp3', expiresIn: 300, now,
    headers: { 'x-amz-copy-source': '/voicehub/songs/tmp.mp3', 'x-amz-copy-source-if-match': '"version"', 'Content-Type': 'audio/mpeg' } })
  const signed = new URL(result.url).searchParams.get('X-Amz-SignedHeaders')!
  assert.ok(signed.includes('x-amz-copy-source-if-match'))
  assert.equal(result.headers['x-amz-copy-source-if-match'], '"version"')
  assert.throws(() => presignStorageUrl({ config: runtime.config, method: 'PUT', key: 'songs/a.mp3', expiresIn: 300, now, headers: { host: 'attacker.example' } }))
})
