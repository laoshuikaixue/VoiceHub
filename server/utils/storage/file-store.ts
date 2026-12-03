import { randomUUID } from 'node:crypto'
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { songs, storageFiles, storageFileReferences, storageCleanupJobs } from '~/drizzle/schema'
import { createApiError } from '../apiError'
import { SERVER_ERROR_CODES as codes, STORAGE_UPLOAD_LIMITS as limits } from '../../config/constants'
import { getServerDate } from '../serverTime'
import { withPermissionTransaction, type PermissionTransaction } from '../permission-admin'
import { loadSongStorageRuntimeConfig } from './settings'
import { storageTargetHash, validateStorageUpload } from './file-policy'
import { normalizeStoragePathPrefix, isStorageKeyInPrefix } from './song-storage'
import { presignStorageUrl } from './s3-presign'
import { validateStorageConfig } from './provider'
import type { StorageConfig } from './types'

export type StorageTx = PermissionTransaction
export const fileError = (code: keyof typeof codes = 'STORAGE_FILE_INVALID', status = 400) => createApiError(status, codes[code], '文件存储操作不可用')
export async function lockStorage(tx: Pick<StorageTx, 'execute'>) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(19831, 1)`)
}
export function storageFileId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw fileError()
  return value
}
export async function queueStorageCleanup(tx: StorageTx, fileId: string, targetHash: string, objectKey: string,
  kind: 'temporary' | 'candidate' | 'final', availableAt = getServerDate()) {
  await tx.insert(storageCleanupJobs).values({ id: randomUUID(), fileId, targetHash, objectKey, kind, availableAt }).onConflictDoNothing()
}

export async function createStorageUpload(event: H3Event, body: { fileName?: unknown; fileSize?: unknown }) {
  return withPermissionTransaction(event, async tx => {
    await lockStorage(tx)
    const runtime = await loadSongStorageRuntimeConfig(tx)
    if (!runtime || validateStorageConfig(runtime.config).length) throw fileError('SONG_STORAGE_NOT_CONFIGURED')
    const active = await tx.select({ id: storageFiles.id }).from(storageFiles).where(and(
      eq(storageFiles.ownerId, event.context.user.id), inArray(storageFiles.status, ['uploading', 'verifying', 'ready']),
      sql`NOT EXISTS (SELECT 1 FROM ${storageFileReferences} r WHERE r."fileId" = ${storageFiles.id})`
    )).limit(limits.MAX_PENDING_PER_USER)
    if (active.length >= limits.MAX_PENDING_PER_USER) throw fileError('STORAGE_UPLOAD_LIMIT', 429)
    const file = validateStorageUpload('song-audio', body.fileName, body.fileSize, runtime)
    const id = randomUUID()
    const now = getServerDate()
    const targetHash = storageTargetHash(runtime.config)
    const temporaryKey = `${normalizeStoragePathPrefix(runtime.config.pathPrefix)}/_uploads/${id}.${file.extension}`
    const uploadExpiresAt = new Date(now.getTime() + runtime.presignPutExpiresSeconds * 1000)
    const expiresAt = new Date(now.getTime() + limits.ORPHAN_TTL_MS)
    await tx.insert(storageFiles).values({ id, ownerId: event.context.user.id, purpose: 'song-audio', targetHash,
      temporaryKey, ...file, uploadExpiresAt, expiresAt })
    await queueStorageCleanup(tx, id, targetHash, temporaryKey, 'temporary',
      new Date(uploadExpiresAt.getTime() + limits.UPLOAD_CLEANUP_GRACE_MS))
    const upload = presignStorageUrl({ method: 'PUT', config: runtime.config, key: temporaryKey,
      contentType: file.contentType, expiresIn: runtime.presignPutExpiresSeconds, now })
    return { success: true, fileId: id, uploadUrl: upload.url, method: upload.method,
      headers: upload.headers, expiresIn: upload.expiresIn, contentType: file.contentType }
  })
}

export async function readOwnedStorageFile(tx: StorageTx, id: string, ownerId: number) {
  const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, storageFileId(id))).limit(1).for('update')
  if (!file || file.ownerId !== ownerId || file.purpose !== 'song-audio' || file.legacy) throw fileError()
  return file
}

export async function getStorageUpload(event: H3Event, id: string) {
  return withPermissionTransaction(event, async tx => {
    const file = await readOwnedStorageFile(tx, id, event.context.user.id)
    return { success: true, fileId: file.id, status: file.status, size: file.size, contentType: file.contentType }
  })
}

export async function cancelStorageUpload(event: H3Event, id: string) {
  return withPermissionTransaction(event, async tx => {
    await lockStorage(tx)
    const file = await readOwnedStorageFile(tx, id, event.context.user.id)
    const [reference] = await tx.select().from(storageFileReferences).where(eq(storageFileReferences.fileId, file.id)).limit(1)
    if (reference) throw fileError('STORAGE_FILE_CONFLICT', 409)
    if (['deleted', 'deleting', 'delete-pending'].includes(file.status)) return { success: true }
    await tx.update(storageFiles).set({ status: 'delete-pending', verifyToken: null, verifyUntil: null, updatedAt: getServerDate() }).where(eq(storageFiles.id, file.id))
    if (file.objectKey) await queueStorageCleanup(tx, file.id, file.targetHash, file.objectKey, 'final')
    return { success: true }
  })
}

// 调用方在业务写事务中先取存储锁，再锁歌曲行；云端删除由独立任务完成。
export async function releaseSongStorageFile(tx: StorageTx, songId: number) {
  await lockStorage(tx)
  const references = await tx.delete(storageFileReferences).where(eq(storageFileReferences.songId, songId)).returning()
  for (const ref of references) {
    const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, ref.fileId)).limit(1).for('update')
    if (!file || file.legacy) continue
    const [other] = await tx.select().from(storageFileReferences).where(eq(storageFileReferences.fileId, file.id)).limit(1)
    if (other) continue
    await tx.update(storageFiles).set({ status: 'delete-pending', updatedAt: getServerDate() }).where(eq(storageFiles.id, file.id))
    if (file.objectKey) await queueStorageCleanup(tx, file.id, file.targetHash, file.objectKey, 'final')
  }
}

export async function bindSongStorageFile(tx: StorageTx, songId: number, value: unknown, ownerId: number): Promise<string | null> {
  await lockStorage(tx)
  if (value === null || value === '') {
    await releaseSongStorageFile(tx, songId)
    return null
  }
  const id = storageFileId(value)
  const [current] = await tx.select().from(storageFileReferences).where(eq(storageFileReferences.songId, songId)).limit(1)
  if (current?.fileId === id) {
    const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, id)).limit(1)
    if (!file || !['ready', 'retained'].includes(file.status)) throw fileError()
    return file.objectKey
  }
  const file = await readOwnedStorageFile(tx, id, ownerId)
  const runtime = await loadSongStorageRuntimeConfig(tx)
  if (!runtime || file.targetHash !== storageTargetHash(runtime.config) || file.status !== 'ready' ||
    !file.objectKey || file.expiresAt <= getServerDate()) throw fileError()
  const [other] = await tx.select().from(storageFileReferences).where(eq(storageFileReferences.fileId, id)).limit(1)
  if (other) throw fileError('STORAGE_FILE_CONFLICT', 409)
  await releaseSongStorageFile(tx, songId)
  await tx.insert(storageFileReferences).values({ id: randomUUID(), fileId: id, songId })
  return file.objectKey
}

export async function assertStorageTargetUnused(tx: StorageTx, oldConfig: StorageConfig, nextConfig: StorageConfig) {
  try {
    if (storageTargetHash(oldConfig) === storageTargetHash(nextConfig)) return
  } catch {
    // 首次配置可能尚无完整端点；有存量对象时仍禁止改变目标。
  }
  const [file] = await tx.select({ id: storageFiles.id }).from(storageFiles).where(ne(storageFiles.status, 'deleted')).limit(1)
  const [job] = await tx.select({ id: storageCleanupJobs.id }).from(storageCleanupJobs).where(ne(storageCleanupJobs.status, 'done')).limit(1)
  const [legacy] = await tx.select({ id: songs.id }).from(songs).where(isNotNull(songs.storageKey)).limit(1)
  if (file || job || legacy) throw fileError('STORAGE_TARGET_IN_USE', 409)
}

export async function backfillLegacyStorage(event: H3Event) {
  return withPermissionTransaction(event, async tx => {
    await lockStorage(tx)
    const runtime = await loadSongStorageRuntimeConfig(tx, true)
    if (!runtime || validateStorageConfig(runtime.config).length) throw fileError('SONG_STORAGE_NOT_CONFIGURED')
    const list = await tx.select().from(songs).where(and(isNotNull(songs.storageKey),
      sql`NOT EXISTS (SELECT 1 FROM ${storageFileReferences} r WHERE r."songId" = ${songs.id})`)).limit(100).for('update')
    const targetHash = storageTargetHash(runtime.config)
    let imported = 0
    for (const song of list) {
      if (!isStorageKeyInPrefix(runtime.config, song.storageKey)) continue
      const [existing] = await tx.select().from(storageFiles).where(and(eq(storageFiles.targetHash, targetHash), eq(storageFiles.objectKey, song.storageKey!))).limit(1)
      // 已登记的新文件不能通过历史回填变成共享资源。
      if (existing && !existing.legacy) continue
      const id = existing?.id || randomUUID()
      if (!existing) await tx.insert(storageFiles).values({ id, purpose: 'song-audio', targetHash,
        objectKey: song.storageKey, fileName: song.title, extension: song.storageKey!.split('.').pop() || '',
        contentType: 'application/octet-stream', expectedSize: 0, legacy: true, status: 'retained',
        uploadExpiresAt: getServerDate(), expiresAt: getServerDate() })
      await tx.insert(storageFileReferences).values({ id: randomUUID(), fileId: id, songId: song.id, exclusive: false })
      imported++
    }
    return { success: true, imported, hasMore: list.length === 100 }
  })
}
