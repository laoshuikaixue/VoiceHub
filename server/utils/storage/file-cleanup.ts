import { randomUUID } from 'node:crypto'
import { and, desc, eq, gt, inArray, lte, or, sql } from 'drizzle-orm'
import { db } from '~/drizzle/db'
import { storageFiles, storageFileReferences, storageCleanupJobs, songs, systemSettings } from '~/drizzle/schema'
import { STORAGE_UPLOAD_LIMITS as limits } from '../../config/constants'
import { getServerDate, getServerTimestamp } from '../serverTime'
import { loadSongStorageRuntimeConfig } from './settings'
import { storageTargetHash } from './file-policy'
import { isStorageKeyInPrefix } from './song-storage'
import { lockStorage, queueStorageCleanup, siteImageReferenceExists } from './file-store'
import { storageRequest } from './file-upload'
import { classifyCleanupError, cleanupHoldReason, cleanupHttpError, cleanupRetryDelayMs, heldJobRequeueable,
  shouldCheckCoverReference, type CleanupErrorCode } from './cleanup-policy'
import { storageCoverUrl, STORAGE_COVER_URL_PREFIX, STORAGE_COVER_URL_SUFFIX } from '../../../app/utils/storage-cover.ts'

async function queueExpiredFiles() {
  await db.transaction(async tx => {
    await lockStorage(tx)
    const expired = await tx.select().from(storageFiles).where(and(eq(storageFiles.legacy, false),
      inArray(storageFiles.status, ['uploading', 'verifying', 'ready']), lte(storageFiles.expiresAt, getServerDate()),
      sql`NOT EXISTS (SELECT 1 FROM ${storageFileReferences} r WHERE r."fileId" = ${storageFiles.id})`,
      sql`NOT EXISTS (SELECT 1 FROM ${songs} s WHERE s.cover = ${STORAGE_COVER_URL_PREFIX} || ${storageFiles.id}::text || ${STORAGE_COVER_URL_SUFFIX})`,
      sql`NOT ${siteImageReferenceExists(storageFiles.id)}`
    )).limit(limits.CLEANUP_BATCH).for('update')
    for (const file of expired) {
      if (file.verifyUntil && file.verifyUntil > getServerDate()) continue
      await tx.update(storageFiles).set({ status: 'delete-pending', verifyToken: null, verifyUntil: null, updatedAt: getServerDate() }).where(eq(storageFiles.id, file.id))
      if (file.objectKey) await queueStorageCleanup(tx, file.id, file.targetHash, file.objectKey, 'final')
    }
  })
}

async function claimCleanup() {
  return db.transaction(async tx => {
    await lockStorage(tx)
    const now = getServerDate()
    const [job] = await tx.select().from(storageCleanupJobs).where(or(
      and(eq(storageCleanupJobs.status, 'pending'), lte(storageCleanupJobs.availableAt, now)),
      and(eq(storageCleanupJobs.status, 'running'), lte(storageCleanupJobs.leaseUntil, now))
    )).orderBy(storageCleanupJobs.availableAt).limit(1).for('update', { skipLocked: true })
    if (!job) return null
    const runtime = await loadSongStorageRuntimeConfig(tx, true)
    const [file] = job.fileId ? await tx.select().from(storageFiles).where(eq(storageFiles.id, job.fileId)).limit(1).for('update') : []
    // 配置不完整时目标指纹无法解析，按不安全处理并保留任务。
    let safe: boolean
    try {
      safe = Boolean(runtime && file && !file.legacy && storageTargetHash(runtime.config) === job.targetHash &&
        isStorageKeyInPrefix(runtime.config, job.objectKey))
    } catch { safe = false }
    const currentObject = file?.objectKey === job.objectKey
    const [reference] = file ? await tx.select().from(storageFileReferences).where(eq(storageFileReferences.fileId, file.id)).limit(1) : []
    const [legacyReference] = await tx.select({ id: songs.id }).from(songs).where(eq(songs.storageKey, job.objectKey)).limit(1)
    const [coverReference] = shouldCheckCoverReference(currentObject, job.fileId)
      ? await tx.select({ id: songs.id }).from(songs).where(eq(songs.cover, storageCoverUrl(job.fileId!))).limit(1)
      : []
    const [siteImageReference] = currentObject && job.fileId
      ? await tx.select({ id: systemSettings.id }).from(systemSettings).where(siteImageReferenceExists(job.fileId)).limit(1)
      : []
    const holdReason = cleanupHoldReason({ safe, legacyReference: Boolean(legacyReference), coverReference: Boolean(coverReference),
      siteImageReference: Boolean(siteImageReference), reference: Boolean(reference), currentObject, fileStatus: file?.status ?? null })
    if (holdReason) {
      await tx.update(storageCleanupJobs).set({ status: 'held', leaseToken: null, leaseUntil: null,
        lastError: holdReason }).where(eq(storageCleanupJobs.id, job.id))
      return 'held' as const
    }
    if (currentObject) await tx.update(storageFiles).set({ status: 'deleting', updatedAt: now }).where(eq(storageFiles.id, file.id))
    const leaseToken = randomUUID()
    await tx.update(storageCleanupJobs).set({ status: 'running', leaseToken,
      leaseUntil: new Date(now.getTime() + 30_000), attempts: job.attempts + 1 }).where(eq(storageCleanupJobs.id, job.id))
    return { ...job, leaseToken, config: runtime.config, currentObject }
  })
}

// 手动清理时跳过失败退避；未执行过的任务（如上传宽限期内的临时对象）保持原定时间。
async function retryFailedCleanupNow() {
  await db.update(storageCleanupJobs).set({ availableAt: getServerDate() }).where(and(
    eq(storageCleanupJobs.status, 'pending'), gt(storageCleanupJobs.attempts, 0), gt(storageCleanupJobs.availableAt, getServerDate())))
}

export async function drainStorageCleanup(options: { retryFailed?: boolean } = {}) {
  const deadline = getServerTimestamp() + limits.CLEANUP_BUDGET_MS
  await queueExpiredFiles()
  if (options.retryFailed) await retryFailedCleanupNow()
  let claimed = 0
  let completed = 0
  let failed = 0
  let held = 0
  const worker = async () => {
    // 预算只限制领取新任务，单次删除使用独立超时。
    while (claimed < limits.CLEANUP_BATCH && getServerTimestamp() < deadline) {
      claimed++
      const job = await claimCleanup()
      if (!job) return
      if (job === 'held') { held++; continue }
      let error: CleanupErrorCode | null = null
      try {
        const response = await storageRequest(job.config, job.objectKey, 'DELETE', {},
          AbortSignal.timeout(limits.CLEANUP_REQUEST_TIMEOUT_MS))
        error = cleanupHttpError(response.status)
      } catch (cause) {
        error = classifyCleanupError(cause)
        console.warn(`[Storage] 清理对象失败 ${job.objectKey}: ${error}`, (cause as Error)?.message || cause)
      }
      await db.transaction(async tx => {
        await lockStorage(tx)
        const [owned] = await tx.select().from(storageCleanupJobs).where(and(eq(storageCleanupJobs.id, job.id),
          eq(storageCleanupJobs.leaseToken, job.leaseToken))).limit(1).for('update')
        if (!owned) return
        await tx.update(storageCleanupJobs).set({ status: error ? 'pending' : 'done', leaseToken: null, leaseUntil: null,
          lastError: error, availableAt: new Date(getServerTimestamp() + cleanupRetryDelayMs(job.attempts))
        }).where(eq(storageCleanupJobs.id, job.id))
        if (!error && job.currentObject && job.fileId) await tx.update(storageFiles).set({ status: 'deleted', updatedAt: getServerDate() }).where(eq(storageFiles.id, job.fileId))
      })
      if (error) failed++
      else completed++
    }
  }
  await Promise.all(Array.from({ length: limits.CLEANUP_CONCURRENCY }, worker))
  // 没有成品的取消会话在临时对象和失败副本清理后结束。
  await db.update(storageFiles).set({ status: 'deleted', updatedAt: getServerDate() }).where(and(
    eq(storageFiles.status, 'delete-pending'), sql`${storageFiles.objectKey} IS NULL`,
    sql`NOT EXISTS (SELECT 1 FROM ${storageCleanupJobs} j WHERE j."fileId" = ${storageFiles.id} AND j.status <> 'done')`
  ))
  return { success: true, completed, failed, held }
}

/** 把保留任务重新排队；领取时仍会复核引用与目标，历史保留文件不参与。 */
export async function requeueHeldStorageCleanup() {
  return db.transaction(async tx => {
    await lockStorage(tx)
    const now = getServerDate()
    const held = await tx.select({ id: storageCleanupJobs.id, fileId: storageCleanupJobs.fileId })
      .from(storageCleanupJobs).where(eq(storageCleanupJobs.status, 'held')).for('update')
    let requeued = 0
    let skipped = 0
    for (const job of held) {
      const [file] = job.fileId
        ? await tx.select({ legacy: storageFiles.legacy }).from(storageFiles).where(eq(storageFiles.id, job.fileId)).limit(1)
        : []
      if (!heldJobRequeueable(file)) { skipped++; continue }
      await tx.update(storageCleanupJobs).set({ status: 'pending', availableAt: now, attempts: 0,
        lastError: null, leaseToken: null, leaseUntil: null }).where(eq(storageCleanupJobs.id, job.id))
      requeued++
    }
    return { success: true, requeued, skipped }
  })
}

export async function storageCleanupStatus() {
  const counts = await db.select({ status: storageCleanupJobs.status, count: sql<number>`count(*)::int` })
    .from(storageCleanupJobs).groupBy(storageCleanupJobs.status)
  const recent = await db.select({ id: storageCleanupJobs.id, status: storageCleanupJobs.status,
    attempts: storageCleanupJobs.attempts, lastError: storageCleanupJobs.lastError })
    .from(storageCleanupJobs).where(inArray(storageCleanupJobs.status, ['pending', 'held']))
    .orderBy(desc(storageCleanupJobs.attempts)).limit(20)
  return { counts, recent }
}
