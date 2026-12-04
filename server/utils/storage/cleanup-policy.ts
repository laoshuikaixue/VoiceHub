// 清理任务的保留判定：与数据库访问分离，便于单测。
export interface CleanupJobDecision {
  /** 目标与配置一致、文件未标记为历史保留且 key 在前缀内 */
  safe: boolean
  /** 仍有歌曲的 storageKey 指向该对象（历史兼容列，不随成品 key 变化） */
  legacyReference: boolean
  /** 仍有歌曲封面指向该文件 */
  coverReference: boolean
  /** 存在业务引用行 */
  reference: boolean
  /** 任务对象是否为文件当前的成品 key（历史临时对象为 false） */
  currentObject: boolean
  fileStatus: string | null
}

export const CLEANUP_HELD_REASON = '目标不匹配、归属不明或对象仍被引用'

/** 只有当前成品对象的引用会阻止删除；历史临时对象的清理不受成品引用影响。 */
export function cleanupJobMustHold(job: CleanupJobDecision): boolean {
  if (!job.safe || job.legacyReference || job.coverReference) return true
  return job.currentObject && (job.reference || !['delete-pending', 'deleting'].includes(job.fileStatus || ''))
}

/** 封面引用只在任务对象是当前成品 key 时才需要查询，避免临时对象被永久保留。 */
export function shouldCheckCoverReference(currentObject: boolean, fileId: string | null | undefined): boolean {
  return currentObject && Boolean(fileId)
}

/** 恢复或清空后的文件标记为 legacy，其云对象按设计保留，不接受重新排队。 */
export function heldJobRequeueable(file: { legacy: boolean } | null | undefined): boolean {
  return Boolean(file) && !file!.legacy
}
