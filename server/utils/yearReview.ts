import {
  addDaysToString,
  formatDateTime,
  getBeijingDateString,
  parseUtcTimestamp
} from '~/utils/timeUtils'
import { normalizeForMatch } from '~/utils/song-name-normalize'

export interface ReviewSong {
  id: number
  title: string
  artist: string
  cover: string | null
  createdAt: string | Date
  played: boolean
  musicPlatform: string | null
  durationSeconds: number | null
  semester: string | null
}

export interface ReviewVote {
  createdAt: string | Date
}
export interface ReviewReceivedVote {
  songId: number
  count: number | string
}

/** 按现存年度记录生成统计，不推断实际收听或历史播放次数。 */
export function summarizeYearReview(input: {
  year: number
  now: Date
  songs: ReviewSong[]
  votes: ReviewVote[]
  receivedVotes: ReviewReceivedVote[]
  collaborations: Array<{ songId: number }>
  replays: Array<{ status: string }>
}) {
  const ordered = [...input.songs].sort(
    (a, b) =>
      parseUtcTimestamp(a.createdAt).getTime() - parseUtcTimestamp(b.createdAt).getTime() ||
      a.id - b.id
  )
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, requests: 0, votes: 0 }))
  const periods = [
    { key: 'night', startHour: 0, endHour: 6, count: 0 },
    { key: 'morning', startHour: 6, endHour: 12, count: 0 },
    { key: 'afternoon', startHour: 12, endHour: 18, count: 0 },
    { key: 'evening', startHour: 18, endHour: 24, count: 0 }
  ]
  const days = new Set<string>()
  const artists = new Map<string, { name: string; count: number }>()
  const platforms = new Map<string, number>()
  const semesters = new Map<string, number>()
  let knownDurationCount = 0
  let totalDurationSeconds = 0
  let playedRequests = 0
  for (const song of ordered) {
    const time = parseUtcTimestamp(song.createdAt)
    const month = Number(formatDateTime(time, 'M'))
    if (months[month - 1]) months[month - 1].requests++
    days.add(getBeijingDateString(time))
    const hour = Number(formatDateTime(time, 'H'))
    const period = periods.find((item) => hour >= item.startHour && hour < item.endHour)
    if (period) period.count++
    if (song.played) playedRequests++
    if (
      typeof song.durationSeconds === 'number' &&
      Number.isFinite(song.durationSeconds) &&
      song.durationSeconds > 0
    ) {
      knownDurationCount++
      totalDurationSeconds += song.durationSeconds
    }
    const name = song.artist?.trim()
    const artistKey = normalizeForMatch(name || '')
    if (artistKey) {
      const existing = artists.get(artistKey)
      artists.set(artistKey, { name: existing?.name || name, count: (existing?.count || 0) + 1 })
    }
    const platform = song.musicPlatform === 'qq' ? 'tencent' : song.musicPlatform || 'unknown'
    platforms.set(platform, (platforms.get(platform) || 0) + 1)
    if (song.semester?.trim())
      semesters.set(song.semester.trim(), (semesters.get(song.semester.trim()) || 0) + 1)
  }
  for (const vote of input.votes) {
    const month = Number(formatDateTime(parseUtcTimestamp(vote.createdAt), 'M'))
    if (months[month - 1]) months[month - 1].votes++
  }
  const rankedArtists = [...artists.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  )
  const platformDistribution = [...platforms]
    .map(([platform, count]) => ({
      platform,
      count,
      percentage: ordered.length ? Math.round((count / ordered.length) * 100) : 0
    }))
    .sort((a, b) => b.count - a.count || a.platform.localeCompare(b.platform))
  let longestStreak = 0
  let streak = 0
  let previousDay = ''
  for (const day of [...days].sort()) {
    streak = previousDay && addDaysToString(previousDay, 1) === day ? streak + 1 : 1
    longestStreak = Math.max(longestStreak, streak)
    previousDay = day
  }
  const voteCounts = new Map(input.receivedVotes.map((row) => [row.songId, Number(row.count) || 0]))
  const publicSong = (song: ReviewSong) => ({
    id: song.id,
    title: song.title,
    artist: song.artist,
    cover: song.cover,
    createdAt: song.createdAt,
    requestedAt: formatDateTime(parseUtcTimestamp(song.createdAt), 'YYYY/M/D H:mm'),
    requestedDate: getBeijingDateString(parseUtcTimestamp(song.createdAt))
  })
  const popularSongs = ordered
    .filter((song) => (voteCounts.get(song.id) || 0) > 0)
    .map((song) => ({ ...publicSong(song), voteCount: voteCounts.get(song.id) || 0 }))
    .sort((a, b) => b.voteCount - a.voteCount || a.id - b.id)
  const peak = [...months].sort((a, b) => b.requests - a.requests || a.month - b.month)[0]
  const topPeriod = [...periods].sort((a, b) => b.count - a.count || a.startHour - b.startHour)[0]
  return {
    year: input.year,
    asOf: formatDateTime(input.now, 'YYYY/M/D H:mm'),
    totalRequests: ordered.length,
    playedRequests,
    playedRate: ordered.length ? Math.round((playedRequests / ordered.length) * 100) : 0,
    totalVotes: input.votes.length,
    receivedVotes: popularSongs.reduce((total, song) => total + song.voteCount, 0),
    topArtist: rankedArtists[0]?.name || null,
    topArtists: rankedArtists.slice(0, 3),
    artistCount: rankedArtists.length,
    topPlatform: platformDistribution[0]?.platform || null,
    platformDistribution,
    months,
    activeMonth: peak?.requests ? peak.month : null,
    activeDays: days.size,
    longestStreak,
    periods,
    topPeriod: topPeriod?.count ? topPeriod.key : null,
    firstSong: ordered[0] ? publicSong(ordered[0]) : null,
    lastSong: ordered.length > 1 ? publicSong(ordered[ordered.length - 1]) : null,
    popularSongs: popularSongs.slice(0, 5),
    knownDurationCount,
    totalDurationSeconds,
    semesterDistribution: [...semesters].map(([name, count]) => ({ name, count })),
    collaborationCount: new Set(input.collaborations.map((row) => row.songId)).size,
    replayRequestCount: input.replays.length,
    fulfilledReplayCount: input.replays.filter((row) => row.status === 'FULFILLED').length
  }
}
