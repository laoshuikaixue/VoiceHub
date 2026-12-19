/**
 * 后台补全歌曲时长的范围筛选、失败分类与重试口径。
 * 平台列表与服务端 server/api/admin/songs/duration.post.ts 的处理分支一一对应。
 */
export const DURATION_FETCH_PLATFORMS = ['netease', 'netease-podcast', 'tencent', 'migu', 'bilibili'] as const

export type DurationFailureReason =
  | 'no-duration'
  | 'unsupported-platform'
  | 'invalid-id'
  | 'preview-only'
  | 'out-of-range'
  | 'timeout'
  | 'rate-limited'
  | 'not-found'
  | 'failed'

// 永久性失败，重试不会得到不同结果
const NON_RETRYABLE_DURATION_REASONS = new Set<string>([
  'unsupported-platform',
  'invalid-id',
  'preview-only',
  'out-of-range'
])

const DURATION_FAILURE_TEXT_KEYS: Record<string, string> = {
  'no-duration': 'reasonNoDuration',
  'unsupported-platform': 'reasonUnsupportedPlatform',
  'invalid-id': 'reasonInvalidId',
  'preview-only': 'reasonPreviewOnly',
  'out-of-range': 'reasonOutOfRange',
  timeout: 'reasonTimeout',
  'rate-limited': 'reasonRateLimited',
  'not-found': 'reasonNotFound',
  failed: 'reasonFailed'
}

export interface DurationScopeSong {
  durationSeconds?: unknown
  musicPlatform?: string | null
  musicId?: string | null
}

export interface DurationScopeSummary {
  total: number
  missing: number
  fillable: number
  unsupported: number
}

/** 歌曲缺少有效时长（null / 0 / 非法值均视为缺失） */
export const isMissingDuration = (song?: DurationScopeSong | null): boolean => {
  const value = Number(song?.durationSeconds ?? 0)
  return !Number.isFinite(value) || value <= 0
}

/** 具备可由服务端接口获取时长的音源信息 */
export const canAutoFillDuration = (song?: DurationScopeSong | null): boolean => {
  if (!song?.musicId) return false
  const platform = String(song.musicPlatform || '')
  return (DURATION_FETCH_PLATFORMS as readonly string[]).includes(platform)
}

/** 需要补全且可自动补全的目标歌曲 */
export const getDurationFillTargets = <T extends DurationScopeSong>(songs?: T[] | null): T[] =>
  (Array.isArray(songs) ? songs : []).filter(
    (song) => isMissingDuration(song) && canAutoFillDuration(song)
  )

export const summarizeDurationScope = (songs?: DurationScopeSong[] | null): DurationScopeSummary => {
  const list = Array.isArray(songs) ? songs : []
  let missing = 0
  let fillable = 0
  for (const song of list) {
    if (!isMissingDuration(song)) continue
    missing++
    if (canAutoFillDuration(song)) fillable++
  }
  return { total: list.length, missing, fillable, unsupported: missing - fillable }
}

export const normalizeDurationFailureReason = (reason?: unknown): DurationFailureReason => {
  const text = String(reason || '')
  return text in DURATION_FAILURE_TEXT_KEYS ? (text as DurationFailureReason) : 'failed'
}

export const isRetryableDurationFailure = (reason?: unknown): boolean =>
  !NON_RETRYABLE_DURATION_REASONS.has(normalizeDurationFailureReason(reason))

export const getDurationFailureTextKey = (reason?: unknown): string =>
  DURATION_FAILURE_TEXT_KEYS[normalizeDurationFailureReason(reason)]

export interface DurationRetryOptions<T> {
  maxRetries: number
  attempt: (attempt: number) => Promise<T>
  isRetryable: (result: T) => boolean
  onRetry?: (attempt: number) => void
  wait?: (delayMs: number, attempt: number) => Promise<void>
  isAborted?: () => boolean
}

/** 按允许次数重试获取时长，重试间隔随次数线性增加（600ms 起） */
export const requestDurationWithRetry = async <T>(
  options: DurationRetryOptions<T>
): Promise<T> => {
  const maxRetries = Math.max(0, Math.floor(Number(options.maxRetries) || 0))
  let result = await options.attempt(0)
  for (let retry = 1; retry <= maxRetries; retry++) {
    if (options.isAborted?.()) return result
    if (!options.isRetryable(result)) return result
    options.onRetry?.(retry)
    const delayMs = 600 * retry
    if (options.wait) await options.wait(delayMs, retry)
    else await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (options.isAborted?.()) return result
    result = await options.attempt(retry)
  }
  return result
}
