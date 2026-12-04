import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { db } from '~/drizzle/db'
import { storageFiles, storageCleanupJobs } from '~/drizzle/schema'
import { withPermissionTransaction } from '../permission-admin'
import { getServerDate } from '../serverTime'
import { fetchSafeOutbound } from '../outbound-url'
import { STORAGE_UPLOAD_LIMITS as limits } from '../../config/constants'
import { loadSongStorageRuntimeConfig } from './settings'
import { storageTargetHash, getStoragePolicyLimits, validateStorageUpload } from './file-policy'
import { normalizeStoragePathPrefix } from './song-storage'
import { presignStorageUrl } from './s3-presign'
import { verifyAndPromoteStorageFile, type StorageRequestOptions } from './file-verify'
import { fileError, lockStorage, queueStorageCleanup, readOwnedStorageFile } from './file-store'
import type { StorageConfig, StorageHttpMethod } from './types'

export async function storageRequest(config: StorageConfig, key: string, method: StorageHttpMethod,
  headers: Record<string, string> = {}, signal = AbortSignal.timeout(15_000), options: StorageRequestOptions = {}) {
  const signed = presignStorageUrl({ config, key, method, headers, expiresIn: 300, now: getServerDate() })
  return fetchSafeOutbound(signed.url, { method, headers: signed.headers, signal, body: options.body,
    maxBytes: options.maxBytes, truncate: options.truncate, headersOnly: options.headersOnly, onChunk: options.onChunk })
}

export async function completeStorageUpload(event: H3Event, id: string, purpose: string) {
  const claim = await withPermissionTransaction(event, async tx => {
    await lockStorage(tx)
    const file = await readOwnedStorageFile(tx, id, event.context.user.id, purpose)
    if (file.status === 'ready') return { ready: true as const, file }
    const now = getServerDate()
    if (!['uploading', 'verifying'].includes(file.status) || file.expiresAt <= now ||
      (file.verifyUntil && file.verifyUntil > now)) throw fileError('STORAGE_FILE_CONFLICT', 409)
    const runtime = await loadSongStorageRuntimeConfig(tx)
    if (!runtime || file.targetHash !== storageTargetHash(runtime.config)) throw fileError('STORAGE_FILE_INVALID')
    validateStorageUpload(purpose, file.fileName, file.expectedSize, getStoragePolicyLimits(purpose) || runtime)
    const token = randomUUID()
    const destination = `${normalizeStoragePathPrefix(runtime.config.pathPrefix)}/${file.purpose}/${file.id}/${token}.${file.extension}`
    await tx.update(storageFiles).set({ status: 'verifying', verifyToken: token,
      verifyUntil: new Date(now.getTime() + limits.VERIFY_LEASE_MS), updatedAt: now }).where(eq(storageFiles.id, file.id))
    await queueStorageCleanup(tx, file.id, file.targetHash, destination, 'candidate',
      new Date(now.getTime() + limits.UPLOAD_CLEANUP_GRACE_MS))
    return { ready: false as const, file, config: runtime.config, token, destination }
  })
  if (claim.ready) return { success: true, fileId: claim.file.id, status: 'ready' }
  try {
    const verified = await verifyAndPromoteStorageFile(claim.config, claim.file, claim.destination, storageRequest)
    return await withPermissionTransaction(event, async tx => {
      await lockStorage(tx)
      const file = await readOwnedStorageFile(tx, id, event.context.user.id, purpose)
      if (file.status !== 'verifying' || file.verifyToken !== claim.token || !file.verifyUntil || file.verifyUntil <= getServerDate()) {
        throw fileError('STORAGE_FILE_CONFLICT', 409)
      }
      const runtime = await loadSongStorageRuntimeConfig(tx)
      if (!runtime || storageTargetHash(runtime.config) !== file.targetHash) throw fileError()
      await tx.update(storageFiles).set({ status: 'ready', objectKey: verified.objectKey,
        size: verified.size, etag: verified.etag, verifyToken: null, verifyUntil: null, updatedAt: getServerDate() }).where(eq(storageFiles.id, id))
      await tx.update(storageCleanupJobs).set({ status: 'done', leaseToken: null, leaseUntil: null }).where(and(
        eq(storageCleanupJobs.targetHash, file.targetHash), eq(storageCleanupJobs.objectKey, verified.objectKey)))
      return { success: true, fileId: id, status: 'ready', size: verified.size, contentType: file.contentType, copied: verified.copied }
    })
  } catch (error) {
    // 只释放本次租约；失败副本保留在持久化清理队列中。
    await db.update(storageFiles).set({ status: 'uploading', verifyToken: null, verifyUntil: null, updatedAt: getServerDate() })
      .where(and(eq(storageFiles.id, id), eq(storageFiles.verifyToken, claim.token))).catch(() => {})
    throw error
  }
}
