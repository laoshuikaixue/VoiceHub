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
