import { convertToHttps, getCoverLargeUrl } from './url.ts'

/** 只预加载实际展示的封面，同一大图地址合并为一个请求。 */
export function getYearReviewCoverSources(
  data:
    | {
        firstSong?: { cover?: string | null } | null
        popularSongs?: Array<{ cover?: string | null }>
      }
    | null
    | undefined
): Array<{ src: string; fallbackSrc: string }> {
  const sources = new Map<string, { src: string; fallbackSrc: string }>()
  for (const song of [data?.firstSong, data?.popularSongs?.[0]]) {
    const original = typeof song?.cover === 'string' ? song.cover.trim() : ''
    if (!original) continue
    const src = getCoverLargeUrl(original)
    if (!sources.has(src)) sources.set(src, { src, fallbackSrc: convertToHttps(original) })
  }
  return [...sources.values()]
}

export function getYearReviewChapters(
  data:
    | {
        firstSong?: unknown
        totalRequests?: number
        totalVotes?: number
        popularSongs?: unknown[]
        topArtists?: unknown[]
        platformDistribution?: unknown[]
        collaborationCount?: number
        replayRequestCount?: number
        knownDurationCount?: number
      }
    | null
    | undefined
): string[] {
  if (!data) return []
  return [
    'intro',
    ...(data.firstSong ? ['first'] : []),
    ...(data.totalRequests || data.totalVotes ? ['rhythm'] : []),
    ...(data.popularSongs?.length ? ['popular'] : []),
    ...(data.topArtists?.length || data.platformDistribution?.length ? ['taste'] : []),
    ...(data.collaborationCount || data.replayRequestCount ? ['community'] : []),
    ...(data.knownDurationCount ? ['duration'] : []),
    'outro'
  ]
}

/** 页码仅允许有效整数，异步数据减少章节时回退至有效范围。 */
export function clampYearReviewIndex(index: number, length: number): number {
  return Math.max(0, Math.min(Number.isInteger(index) ? index : 0, Math.max(0, length - 1)))
}
