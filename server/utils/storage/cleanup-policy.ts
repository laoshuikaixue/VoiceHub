// 清理任务的保留判定：与数据库访问分离，便于单测。
export interface CleanupJobDecision {
  /** 目标与配置一致、文件未标记为历史保留且 key 在前缀内 */
  safe: boolean
  /** 仍有歌曲的 storageKey 指向该对象（历史兼容列，不随成品 key 变化） */
  legacyReference: boolean
  /** 仍有歌曲封面指向该文件 */
  coverReference: boolean
  /** 站点配置仍引用该图片 */
  siteImageReference: boolean
  /** 存在业务引用行 */
  reference: boolean
  /** 任务对象是否为文件当前的成品 key（历史临时对象为 false） */
  currentObject: boolean
  fileStatus: string | null
}

/** 任务 lastError 只存以下码或 http_<状态码>，由界面本地化。 */
export const CLEANUP_ERROR_CODES = ['held_target', 'held_reference', 'timeout', 'network', 'redirect', 'blocked', 'unknown'] as const
export type CleanupErrorCode = typeof CLEANUP_ERROR_CODES[number] | `http_${number}`

/** 只有当前成品对象的引用会阻止删除；历史临时对象的清理不受成品引用影响。 */
export function cleanupJobMustHold(job: CleanupJobDecision): boolean {
  return cleanupHoldReason(job) !== null
}

export function cleanupHoldReason(job: CleanupJobDecision): CleanupErrorCode | null {
  if (!job.safe) return 'held_target'
  if (job.legacyReference || job.coverReference || job.siteImageReference) return 'held_reference'
  if (!job.currentObject) return null
  return job.reference || !['delete-pending', 'deleting'].includes(job.fileStatus || '') ? 'held_reference' : null
}

/** 删除请求失败分类：超时、网络、重定向、出站拦截与 HTTP 状态。 */
export function classifyCleanupError(error: unknown): CleanupErrorCode {
  const value = error as { name?: string; code?: unknown; statusCode?: number; cause?: { name?: string; code?: unknown } } | null
  const names = [value?.name, value?.cause?.name]
  if (names.includes('TimeoutError') || names.includes('AbortError')) return 'timeout'
  const code = String(value?.code ?? value?.cause?.code ?? '')
  if (code === 'OUTBOUND_REDIRECT') return 'redirect'
  if (value?.statusCode === 400) return 'blocked'
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'timeout'
  if (/^E[A-Z_]+$/.test(code)) return 'network'
  return 'unknown'
}

export function cleanupHttpError(status: number): CleanupErrorCode | null {
  return status >= 200 && status < 300 || status === 404 ? null : `http_${status}`
}

/** 失败重试间隔：30 秒起倍增，上限 1 小时。 */
export function cleanupRetryDelayMs(attempts: number): number {
  return Math.min(3600_000, 30_000 * 2 ** Math.min(Math.max(0, attempts), 7))
}

/** 删除歌曲或更换封面后，未被其它歌曲引用的站内封面可立即进入清理。 */
export function storageCoverReleasable(file: { purpose: string; legacy: boolean; status: string } | null | undefined,
  referencedElsewhere: boolean): boolean {
  return Boolean(file) && !referencedElsewhere && file!.purpose === 'song-cover' && !file!.legacy && file!.status === 'ready'
}

/** 封面引用只在任务对象是当前成品 key 时才需要查询，避免临时对象被永久保留。 */
export function shouldCheckCoverReference(currentObject: boolean, fileId: string | null | undefined): boolean {
  return currentObject && Boolean(fileId)
}

/** 恢复或清空后的文件标记为 legacy，其云对象按设计保留，不接受重新排队。 */
export function heldJobRequeueable(file: { legacy: boolean } | null | undefined): boolean {
  return Boolean(file) && !file!.legacy
}
