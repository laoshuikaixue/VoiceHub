import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SONG_MATCH_HIGH_SCORE,
  computeSongMatchScore,
  normalizeMatchCandidate,
  normalizeMatchDuration,
  resolveMatchPlatform,
  songMatchLevel,
  splitMatchArtists
} from '../../app/utils/song-match.ts'

const target = { title: '晴天', artist: '周杰伦', durationSeconds: 240 }

test('评分口径：标题与歌手全等加时长接近为高匹配', () => {
  assert.equal(computeSongMatchScore(target, { title: '晴天', artist: '周杰伦', durationSeconds: 242 }), 170)
  assert.equal(computeSongMatchScore(target, { title: '晴天', artist: '周杰伦', durationSeconds: 300 }), 150)
  assert.equal(computeSongMatchScore(target, { title: '晴天 Live', artist: '周杰伦', durationSeconds: 240 }), 110)
  assert.equal(computeSongMatchScore(target, { title: '晴天', artist: '群星', durationSeconds: 240 }), 120)
  assert.equal(computeSongMatchScore(target, { title: '稻香', artist: '周杰伦', durationSeconds: 240 }), 70)
  assert.equal(computeSongMatchScore(target, { title: '稻香', artist: '别人', durationSeconds: 240 }), 20)
  assert.equal(SONG_MATCH_HIGH_SCORE, 140)
  assert.equal(songMatchLevel(170), 'high')
  assert.equal(songMatchLevel(100), 'medium')
  assert.equal(songMatchLevel(20), 'low')
})

test('歌手按分隔符拆分后比较，包含关系只加部分分', () => {
  assert.deepEqual(splitMatchArtists('周杰伦/温岚'), ['周杰伦', '温岚'])
  assert.equal(computeSongMatchScore({ title: '晴天', artist: '周杰伦' }, { title: '晴天', artist: '周杰伦/温岚' }), 150)
})

test('时长单位按平台归一，插件按数值量级判断', () => {
  assert.equal(normalizeMatchDuration(240000, 'netease'), 240)
  assert.equal(normalizeMatchDuration(240, 'tencent'), 240)
  assert.equal(normalizeMatchDuration(240, 'bilibili'), 240)
  assert.equal(normalizeMatchDuration(240000, 'plugin:demo'), 240)
  assert.equal(normalizeMatchDuration(0, 'netease'), null)
  assert.equal(normalizeMatchDuration('abc', 'netease'), null)
})

test('候选归一化保留封面、平台、ID 与分 P，并按目标评分', () => {
  const candidate = normalizeMatchCandidate({
    title: '晴天', singer: '周杰伦', id: '10001', duration: 240000, album: '叶惠美',
    cover: 'https://cdn.example.com/a.jpg', pages: [{ cid: 1, page: 1, part: 'P1', duration: 240 }]
  }, 'netease', 'netease', 0, target)
  assert.equal(candidate?.musicPlatform, 'netease')
  assert.equal(candidate?.musicId, '10001')
  assert.equal(candidate?.durationSeconds, 240)
  assert.equal(candidate?.album, '叶惠美')
  assert.equal(candidate?.cover, 'https://cdn.example.com/a.jpg')
  assert.equal(candidate?.pages.length, 1)
  assert.equal(candidate?.score, 170)
  assert.equal(normalizeMatchCandidate({ title: '晴天' }, 'netease', 'netease', 0, target), null)
})

test('平台解析优先实际平台，其次按音源标识回退', () => {
  assert.equal(resolveMatchPlatform({ actualMusicPlatform: 'netease-backup' }, 'tencent', 'tencent'), 'netease')
  assert.equal(resolveMatchPlatform({ musicPlatform: 'qq-resolver' }, 'netease', 'netease'), 'tencent')
  assert.equal(resolveMatchPlatform({}, 'tencent', 'vkeys'), 'tencent')
  assert.equal(resolveMatchPlatform({}, 'netease', 'unknown'), 'netease')
})
