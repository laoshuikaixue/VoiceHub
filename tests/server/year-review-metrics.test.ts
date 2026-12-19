import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const compiled = await build({
  entryPoints: [resolve(root, 'server/utils/yearReview.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'real-year-review',
      setup(b) {
        b.onResolve({ filter: /^~\// }, ({ path }) => ({
          path: resolve(root, `app/${path.slice(2)}.ts`)
        }))
        b.onResolve({ filter: /^dayjs(\/.*)?$/ }, ({ path }) => ({
          path: import.meta.resolve(path),
          external: true
        }))
      }
    }
  ]
})
const { summarizeYearReview } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)
const song = (id: number, createdAt: string, extra: Record<string, unknown> = {}) => ({
  id,
  createdAt,
  title: `歌曲 ${id}`,
  artist: '周杰伦',
  cover: null,
  played: false,
  musicPlatform: 'netease',
  durationSeconds: null,
  semester: null,
  ...extra
})
const summarize = (songs: unknown[], extra: Record<string, unknown> = {}) =>
  summarizeYearReview({
    year: 2026,
    now: new Date('2026-12-19T00:00:00Z'),
    songs,
    votes: [],
    receivedVotes: [],
    collaborations: [],
    replays: [],
    ...extra
  })

test('月度、日活、连续投稿和投稿时段使用真实北京时间，重复日不延长连续记录', () => {
  const out = summarize(
    [
      song(1, '2026-03-31 16:00:00'),
      song(2, '2026-04-01 15:59:59'),
      song(3, '2026-04-01 16:00:00'),
      song(4, '2026-04-02 16:00:00'),
      song(5, '2026-05-01 04:00:00')
    ],
    { votes: [{ createdAt: '2026-03-31 16:30:00' }, { createdAt: '2026-11-30 16:00:00' }] }
  )
  assert.equal(out.months[2].requests, 0)
  assert.equal(out.months[3].requests, 4)
  assert.equal(out.months[3].votes, 1)
  assert.equal(out.months[11].votes, 1)
  assert.equal(out.activeDays, 4)
  assert.equal(out.longestStreak, 3)
  assert.equal(out.topPeriod, 'night')
  assert.equal(out.activeMonth, 4)
  assert.equal(out.firstSong.requestedAt, '2026/4/1 0:00')
  assert.equal(out.lastSong.requestedDate, '2026-05-01')
})

test('偏好保留歌手组合，归一繁简与大小写，QQ 别名合并，比例分母为投稿总数', () => {
  const out = summarize([
    song(1, '2026-01-01 00:00:00', { artist: '周傑倫', musicPlatform: 'qq' }),
    song(2, '2026-01-02 00:00:00', { musicPlatform: 'tencent' }),
    song(3, '2026-01-03 00:00:00', { artist: '周杰伦 / 林俊杰' }),
    song(4, '2026-01-04 00:00:00', { artist: '', musicPlatform: null })
  ])
  assert.equal(out.topArtists[0].count, 2)
  assert.equal(out.artistCount, 2)
  assert.equal(out.platformDistribution[0].platform, 'tencent')
  assert.equal(out.platformDistribution[0].percentage, 50)
  assert.equal(out.platformDistribution.find((p: any) => p.platform === 'unknown').count, 1)
})

test('人气歌曲只汇总所属投稿，限制榜单数量但不丢失总获票，时间与同票顺序确定', () => {
  const songs = Array.from({ length: 8 }, (_, i) => song(i + 1, '2026-01-01 00:00:00'))
  const out = summarize(songs, {
    receivedVotes: [
      ...songs.map((s) => ({ songId: s.id, count: '2' })),
      { songId: 999, count: 100 }
    ]
  })
  assert.equal(out.receivedVotes, 16)
  assert.equal(out.popularSongs.length, 5)
  assert.equal(out.popularSongs[0].id, 1)
  assert.ok(!JSON.stringify(out).includes('999'))
})

test('时长只累加已知正数，播放状态不推断次数，合作去重、重播申请与完成数分开', () => {
  const out = summarize(
    [
      song(1, '2026-01-01 00:00:00', { durationSeconds: 120, played: true, semester: '春季' }),
      song(2, '2026-02-01 00:00:00', { durationSeconds: null, semester: '春季' }),
      song(3, '2026-08-01 00:00:00', { durationSeconds: 0, semester: '秋季' }),
      song(4, '2026-08-02 00:00:00', { durationSeconds: -1, semester: '秋季' })
    ],
    {
      collaborations: [{ songId: 1 }, { songId: 1 }, { songId: 5 }],
      replays: [{ status: 'FULFILLED' }, { status: 'PENDING' }, { status: 'REJECTED' }]
    }
  )
  assert.equal(out.knownDurationCount, 1)
  assert.equal(out.totalDurationSeconds, 120)
  assert.equal(out.playedRequests, 1)
  assert.equal(out.playedRate, 25)
  assert.equal(out.collaborationCount, 2)
  assert.equal(out.replayRequestCount, 3)
  assert.equal(out.fulfilledReplayCount, 1)
  assert.deepEqual(out.semesterDistribution, [
    { name: '春季', count: 2 },
    { name: '秋季', count: 2 }
  ])
})

test('空数据与仅投票用户的指标不产生 NaN、虚构偏好或重复第一首和最后一首', () => {
  const out = summarize([], { votes: [{ createdAt: '2026-12-01 00:00:00' }] })
  assert.equal(out.totalRequests, 0)
  assert.equal(out.totalVotes, 1)
  assert.equal(out.playedRate, 0)
  assert.equal(out.topArtist, null)
  assert.equal(out.topPeriod, null)
  assert.equal(out.activeMonth, null)
  assert.equal(out.longestStreak, 0)
  assert.equal(summarize([song(1, '2026-01-01 00:00:00')]).lastSong, null)
  assert.equal(JSON.stringify(out).includes('NaN'), false)
})
