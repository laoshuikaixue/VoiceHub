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
import { storageTargetHash, assertVerifiedObject, matchesStorageFileHeader } from './file-policy'
import { normalizeStoragePathPrefix } from './song-storage'
import { encodeStorageKeyPath, presignStorageUrl } from './s3-presign'
import { resolveStorageTarget } from './provider'
import { fileError, lockStorage, queueStorageCleanup, readOwnedStorageFile } from './file-store'
import type { StorageConfig, StorageHttpMethod } from './types'

export async function storageRequest(config: StorageConfig, key: string, method: StorageHttpMethod,
  headers: Record<string, string> = {}, signal = AbortSignal.timeout(15_000), maxBytes = 64 * 1024) {
  const signed = presignStorageUrl({ config, key, method, headers, expiresIn: 300, now: getServerDate() })
  return fetchSafeOutbound(signed.url, { method, headers: signed.headers, signal, maxBytes })
}

export async function verifyAndPromoteStorageFile(config: StorageConfig,
  file: { temporaryKey: string | null; extension: string; expectedSize: number; contentType: string },
  destination: string, request: typeof storageRequest = storageRequest) {
  if (!file.temporaryKey) throw fileError()
  const signal = AbortSignal.timeout(30_000)
  const head = await request(config, file.temporaryKey, 'HEAD', {}, signal)
  if (!head.ok) throw fileError('STORAGE_FILE_VERIFY_FAILED')
  const source = assertVerifiedObject(head.headers, file)
  const probe = await request(config, file.temporaryKey, 'GET', {
    Range: `bytes=0-${Math.min(limits.HEADER_BYTES, source.size) - 1}`, 'If-Match': source.etag
  }, signal, limits.HEADER_BYTES)
  if (probe.status !== 206 || !matchesStorageFileHeader(file.extension, new Uint8Array(await probe.arrayBuffer()))) {
    throw fileError('STORAGE_FILE_VERIFY_FAILED')
  }
  const target = resolveStorageTarget(config)
  const copy = await request(config, destination, 'PUT', {
    'x-amz-copy-source': `/${encodeURIComponent(target.bucket)}/${encodeStorageKeyPath(file.temporaryKey)}`,
    'x-amz-copy-source-if-match': source.etag,
    'x-amz-metadata-directive': 'REPLACE',
    'Content-Type': file.contentType
  }, signal)
  const result = await copy.text()
  if (!copy.ok || /<(?:\w+:)?Error(?:\s|>)/i.test(result) || !/<(?:\w+:)?CopyObjectResult(?:\s|>)/.test(result)) {
    throw fileError('STORAGE_OPERATION_FAILED', 502)
  }
  const final = await request(config, destination, 'HEAD', {}, signal)
  if (!final.ok) throw fileError('STORAGE_FILE_VERIFY_FAILED')
  return assertVerifiedObject(final.headers, file)
}

export async function completeStorageUpload(event: H3Event, id: string) {
  const claim = await withPermissionTransaction(event, async tx => {
    await lockStorage(tx)
    const file = await readOwnedStorageFile(tx, id, event.context.user.id)
    if (file.status === 'ready') return { ready: true as const, file }
    const now = getServerDate()
    if (!['uploading', 'verifying'].includes(file.status) || file.expiresAt <= now ||
      (file.verifyUntil && file.verifyUntil > now)) throw fileError('STORAGE_FILE_CONFLICT', 409)
    const runtime = await loadSongStorageRuntimeConfig(tx)
    if (!runtime || file.targetHash !== storageTargetHash(runtime.config)) throw fileError('STORAGE_FILE_INVALID')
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
    const verified = await verifyAndPromoteStorageFile(claim.config, claim.file, claim.destination)
    return await withPermissionTransaction(event, async tx => {
      await lockStorage(tx)
      const file = await readOwnedStorageFile(tx, id, event.context.user.id)
      if (file.status !== 'verifying' || file.verifyToken !== claim.token || !file.verifyUntil || file.verifyUntil <= getServerDate()) {
        throw fileError('STORAGE_FILE_CONFLICT', 409)
      }
      const runtime = await loadSongStorageRuntimeConfig(tx)
      if (!runtime || storageTargetHash(runtime.config) !== file.targetHash) throw fileError()
      await tx.update(storageFiles).set({ status: 'ready', objectKey: claim.destination,
        ...verified, verifyToken: null, verifyUntil: null, updatedAt: getServerDate() }).where(eq(storageFiles.id, id))
      await tx.update(storageCleanupJobs).set({ status: 'done' }).where(and(
        eq(storageCleanupJobs.targetHash, file.targetHash), eq(storageCleanupJobs.objectKey, claim.destination)))
      return { success: true, fileId: id, status: 'ready', size: verified.size, contentType: file.contentType }
    })
  } catch (error) {
    // 只释放本次租约；失败副本保留在持久化清理队列中。
    await db.update(storageFiles).set({ status: 'uploading', verifyToken: null, verifyUntil: null, updatedAt: getServerDate() })
      .where(and(eq(storageFiles.id, id), eq(storageFiles.verifyToken, claim.token))).catch(() => {})
    throw error
  }
}
