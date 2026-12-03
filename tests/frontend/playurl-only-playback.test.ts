import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  getDirectPlayUrl,
  hasPlayableSource,
  isDirectPlayUrlSource
} from '../../app/utils/playbackSource.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('直链读取去除首尾空白，空白与非字符串视为未配置', () => {
  assert.equal(getDirectPlayUrl({ playUrl: '  https://cdn.example.com/a.mp3  ' }), 'https://cdn.example.com/a.mp3')
  assert.equal(getDirectPlayUrl({ playUrl: '   ' }), null)
  assert.equal(getDirectPlayUrl({ playUrl: null }), null)
  assert.equal(getDirectPlayUrl({ playUrl: 123 as any }), null)
  assert.equal(getDirectPlayUrl(null), null)
  // 只接受 http/https：javascript:/data:/file: 等地址不得进入播放链路
  assert.equal(getDirectPlayUrl({ playUrl: 'javascript:alert(1)' }), null)
  assert.equal(getDirectPlayUrl({ playUrl: 'data:audio/mpeg;base64,AAAA' }), null)
  assert.equal(getDirectPlayUrl({ playUrl: 'file:///C:/music/a.mp3' }), null)
  assert.equal(getDirectPlayUrl({ playUrl: 'not-a-url' }), null)
})

test('仅有直链的歌曲也可进入播放链路', () => {
  assert.equal(hasPlayableSource({ playUrl: 'https://cdn.example.com/a.mp3' }), true)
  assert.equal(hasPlayableSource({ musicPlatform: 'netease', musicId: '123' }), true)
  assert.equal(hasPlayableSource({ musicPlatform: 'bilibili', musicId: 'BV1xx' }), true)
  assert.equal(hasPlayableSource({}), false)
  assert.equal(hasPlayableSource({ playUrl: '  ' }), false)
  assert.equal(hasPlayableSource({ playUrl: 'javascript:alert(1)' }), false)
  assert.equal(hasPlayableSource(null), false)
})

test('直链是否承担实际播放来源按 musicUrl 是否等于直链判定', () => {
  const direct = 'https://cdn.example.com/a.mp3'
  assert.equal(isDirectPlayUrlSource({ playUrl: direct, musicUrl: direct }), true)
  assert.equal(isDirectPlayUrlSource({ playUrl: direct, musicUrl: ` ${direct} ` }), true)
  assert.equal(isDirectPlayUrlSource({ playUrl: direct, musicUrl: 'https://other.example.com/b.mp3' }), false)
  assert.equal(isDirectPlayUrlSource({ playUrl: direct }), false)
  assert.equal(isDirectPlayUrlSource({ musicUrl: direct }), false)
})

test('游客排期歌曲提取保留直链', () => {
  const source = read('../../app/composables/useSongs.ts')
  const body = source.slice(
    source.indexOf('const extractSongsFromSchedules'),
    source.indexOf('const fetchPublicSchedules')
  )
  assert.match(body, /playUrl: schedule\.song\.playUrl \|\| null/)
})

test('入队、上下首、预取、音频元素与失败重试均覆盖仅直链歌曲', () => {
  const player = read('../../app/composables/useAudioPlayer.ts')
  const songPlayer = read('../../app/composables/useSongPlayer.ts')
  const element = read('../../app/components/UI/AudioPlayer/AudioElement.vue')
  const audioPlayer = read('../../app/components/UI/AudioPlayer.vue')
  assert.match(player, /!song\.musicUrl && !hasPlayableSource\(song\)/)
  assert.match(player, /getDirectPlayUrl\(nextSong\)/)
  assert.match(player, /getDirectPlayUrl\(prevSong\)/)
  assert.match(songPlayer, /hasPlayableSource\(s\)/)
  // 直链来源不保证 CORS，音频元素按普通资源加载
  assert.match(element, /isDirectPlayUrlSource\(props\.song\)/)
  // 失败后先重载直链一次再打开原链接
  assert.match(audioPlayer, /retryDirectPlayUrlOnce/)
})
