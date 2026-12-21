import { randomUUID } from 'node:crypto'
import { and, eq, inArray, isNotNull, ne, notInArray, sql, type SQLWrapper } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { songs, storageFiles, storageFileReferences, storageCleanupJobs, systemSettings } from '~/drizzle/schema'
import { createApiError } from '../apiError'
import { SERVER_ERROR_CODES as codes, STORAGE_UPLOAD_LIMITS as limits } from '../../config/constants'
import { getServerDate } from '../serverTime'
import { withPermissionTransaction, type PermissionTransaction } from '../permission-admin'
import { loadSongStorageRuntimeConfig } from './settings'
import { storageTargetHash, validateStorageUpload, getStoragePolicyLimits } from './file-policy'
import { normalizeStoragePathPrefix, isStorageKeyInPrefix, mapSongStorageSettings, type SongStorageSettingsLike } from './song-storage'
import { isStorageCoverUrl, parseStorageCoverUrl, storageCoverUrl, STORAGE_COVER_URL_PREFIX, STORAGE_COVER_URL_SUFFIX } from '../../../app/utils/storage-cover.ts'
import { storageCoverReleasable } from './cleanup-policy'
import { presignStorageUrl } from './s3-presign'
import { collectStorageConfigErrors } from './provider'
import type { StorageConfig } from './types'

export type StorageTx = PermissionTransaction
export const fileError = (code: keyof typeof codes = 'STORAGE_FILE_INVALID', status = 400) => createApiError(status, codes[code], '文件存储操作不可用')
export const SITE_IMAGE_SETTING_FIELDS = ['siteLogoUrl', 'schoolLogoHomeUrl', 'schoolLogoPrintUrl'] as const
type SiteImageSettings = Partial<Record<typeof SITE_IMAGE_SETTING_FIELDS[number], unknown>>

export function siteImageFileIds(settings: SiteImageSettings | null | undefined): Set<string> {
  const ids = new Set<string>()
  for (const field of SITE_IMAGE_SETTING_FIELDS) {
    const value = settings?.[field]
    const urls = typeof value === 'string' ? field === 'schoolLogoHomeUrl' ? value.split('||', 2) : [value] : []
    for (const url of urls) {
      const id = parseStorageCoverUrl(url)
      if (id) ids.add(id.toLowerCase())
    }
  }
  return ids
}

// 校徽字段可保存深浅色两个地址，须分别精确匹配。
export function siteImageReferenceExists(fileId: string | SQLWrapper) {
  const url = sql`${STORAGE_COVER_URL_PREFIX} || lower(${fileId}::text) || ${STORAGE_COVER_URL_SUFFIX}`
  return sql`EXISTS (SELECT 1 FROM ${systemSettings} s WHERE lower(btrim(s."siteLogoUrl")) = ${url}
    OR lower(btrim(split_part(s."schoolLogoHomeUrl", '||', 1))) = ${url}
    OR lower(btrim(split_part(s."schoolLogoHomeUrl", '||', 2))) = ${url}
    OR lower(btrim(s."schoolLogoPrintUrl")) = ${url})`
}

// 调用方先取存储锁并锁配置行；已有引用可保留，新增引用仅允许绑定自己的有效上传。
export async function assertSiteImageFiles(tx: StorageTx, before: SiteImageSettings | null,
  next: SiteImageSettings & SongStorageSettingsLike, ownerId: number) {
  const previous = siteImageFileIds(before)
  for (const id of siteImageFileIds(next)) {
    const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, id)).limit(1).for('update')
    if (!file || !['site-image', 'song-cover'].includes(file.purpose) ||
      !['ready', 'retained'].includes(file.status) || !file.objectKey) throw fileError()
    if (previous.has(id)) continue
    if (file.purpose !== 'site-image' || file.legacy || file.status !== 'ready' ||
      file.ownerId !== ownerId || file.expiresAt <= getServerDate()) throw fileError()
    const runtime = mapSongStorageSettings(next)
    if (!next.storageEnabled || collectStorageConfigErrors(runtime.config).length) throw fileError('SONG_STORAGE_NOT_CONFIGURED')
    if (file.targetHash !== storageTargetHash(runtime.config) || !isStorageKeyInPrefix(runtime.config, file.objectKey)) throw fileError()
  }
}

// 配置写入后释放旧图片；跨字段、歌曲或业务引用仍存在时保留。
export async function releaseSiteImageFiles(tx: StorageTx, before: SiteImageSettings, after: SiteImageSettings) {
  const current = siteImageFileIds(after)
  for (const id of siteImageFileIds(before)) {
    if (current.has(id)) continue
    const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, id)).limit(1).for('update')
    if (!file || file.legacy || !['site-image', 'song-cover'].includes(file.purpose) || file.status !== 'ready') continue
    const [site] = await tx.select({ id: systemSettings.id }).from(systemSettings).where(siteImageReferenceExists(id)).limit(1)
    const [song] = await tx.select({ id: songs.id }).from(songs).where(eq(songs.cover, storageCoverUrl(id))).limit(1)
    const [reference] = await tx.select().from(storageFileReferences).where(eq(storageFileReferences.fileId, id)).limit(1)
    if (site || song || reference) continue
    await tx.update(storageFiles).set({ status: 'delete-pending', verifyToken: null, verifyUntil: null, updatedAt: getServerDate() }).where(eq(storageFiles.id, id))
    if (file.objectKey) await queueStorageCleanup(tx, id, file.targetHash, file.objectKey, 'final')
  }
}
export async function lockStorage(tx: Pick<StorageTx, 'execute'>) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(19831, 1)`)
}
export function storageFileId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw fileError()
  return value
}
export async function queueStorageCleanup(tx: StorageTx, fileId: string, targetHash: string, objectKey: string,
  kind: 'temporary' | 'candidate' | 'final', availableAt = getServerDate()) {
  // 同一对象已有完成或保留的记录时重新排队，避免原地登记的成品无法再被清理。
  await tx.insert(storageCleanupJobs).values({ id: randomUUID(), fileId, targetHash, objectKey, kind, availableAt })
    .onConflictDoUpdate({
      target: [storageCleanupJobs.targetHash, storageCleanupJobs.objectKey],
      set: { fileId, kind, availableAt, status: 'pending', attempts: 0, lastError: null, leaseToken: null, leaseUntil: null },
      setWhere: sql`${storageCleanupJobs.status} IN ('done', 'held')`
    })
}

export async function createStorageUpload(event: H3Event, purpose: string, body: { fileName?: unknown; fileSize?: unknown }) {
  return withPermissionTransaction(event, async tx => {
    await lockStorage(tx)
    const runtime = await loadSongStorageRuntimeConfig(tx)
    const configErrors = runtime ? collectStorageConfigErrors(runtime.config) : []
    if (!runtime || configErrors.length) throw fileError((configErrors[0]?.code || 'SONG_STORAGE_NOT_CONFIGURED') as keyof typeof codes)
    const active = await tx.select({ id: storageFiles.id }).from(storageFiles).where(and(
      eq(storageFiles.ownerId, event.context.user.id), inArray(storageFiles.status, ['uploading', 'verifying', 'ready']),
      sql`NOT EXISTS (SELECT 1 FROM ${storageFileReferences} r WHERE r."fileId" = ${storageFiles.id})`,
      sql`NOT EXISTS (SELECT 1 FROM ${songs} s WHERE s.cover = ${STORAGE_COVER_URL_PREFIX} || ${storageFiles.id}::text || ${STORAGE_COVER_URL_SUFFIX})`,
      sql`NOT ${siteImageReferenceExists(storageFiles.id)}`
    )).limit(limits.MAX_PENDING_PER_USER)
    if (active.length >= limits.MAX_PENDING_PER_USER) throw fileError('STORAGE_UPLOAD_LIMIT', 429)
    const file = validateStorageUpload(purpose, body.fileName, body.fileSize, getStoragePolicyLimits(purpose) || runtime)
    const id = randomUUID()
    const now = getServerDate()
    const targetHash = storageTargetHash(runtime.config)
    const temporaryKey = `${normalizeStoragePathPrefix(runtime.config.pathPrefix)}/_uploads/${id}.${file.extension}`
    const uploadExpiresAt = new Date(now.getTime() + runtime.presignPutExpiresSeconds * 1000)
    const expiresAt = new Date(now.getTime() + limits.ORPHAN_TTL_MS)
    await tx.insert(storageFiles).values({ id, ownerId: event.context.user.id, purpose, targetHash,
      temporaryKey, ...file, uploadExpiresAt, expiresAt })
    await queueStorageCleanup(tx, id, targetHash, temporaryKey, 'temporary',
      new Date(uploadExpiresAt.getTime() + limits.UPLOAD_CLEANUP_GRACE_MS))
    const upload = presignStorageUrl({ method: 'PUT', config: runtime.config, key: temporaryKey,
      contentType: file.contentType, expiresIn: runtime.presignPutExpiresSeconds, now })
    return { success: true, fileId: id, uploadUrl: upload.url, method: upload.method,
      headers: upload.headers, expiresIn: upload.expiresIn, contentType: file.contentType }
  })
}

export async function readOwnedStorageFile(tx: StorageTx, id: string, ownerId: number, purpose: string) {
  const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, storageFileId(id))).limit(1).for('update')
  if (!file || file.ownerId !== ownerId || file.purpose !== purpose || file.legacy) throw fileError()
  return file
}

export async function getStorageUpload(event: H3Event, id: string, purpose: string) {
  return withPermissionTransaction(event, async tx => {
    const file = await readOwnedStorageFile(tx, id, event.context.user.id, purpose)
    return { success: true, fileId: file.id, status: file.status, size: file.size, contentType: file.contentType }
  })
}

export async function cancelStorageUpload(event: H3Event, id: string, purpose: string) {
  return withPermissionTransaction(event, async tx => {
    await lockStorage(tx)
    const file = await readOwnedStorageFile(tx, id, event.context.user.id, purpose)
    const [reference] = await tx.select().from(storageFileReferences).where(eq(storageFileReferences.fileId, file.id)).limit(1)
    const [cover] = await tx.select({ id: songs.id }).from(songs).where(eq(songs.cover, storageCoverUrl(file.id))).limit(1)
    const [siteImage] = await tx.select({ id: systemSettings.id }).from(systemSettings).where(siteImageReferenceExists(file.id)).limit(1)
    if (reference || cover || siteImage) throw fileError('STORAGE_FILE_CONFLICT', 409)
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

// 站内封面不再被其它歌曲引用时立即入队清理；excludeSongIds 为本次删除或换封面的歌曲。
export async function releaseStorageCover(tx: StorageTx, cover: unknown, excludeSongIds: number[]) {
  const id = parseStorageCoverUrl(cover)
  if (!id) return
  await lockStorage(tx)
  const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, id)).limit(1).for('update')
  const [other] = await tx.select({ id: songs.id }).from(songs).where(and(eq(songs.cover, storageCoverUrl(id)),
    excludeSongIds.length ? notInArray(songs.id, excludeSongIds) : undefined)).limit(1)
  if (!file || !storageCoverReleasable(file, Boolean(other))) return
  const [site] = await tx.select({ id: systemSettings.id }).from(systemSettings).where(siteImageReferenceExists(id)).limit(1)
  if (site) return
  await tx.update(storageFiles).set({ status: 'delete-pending', verifyToken: null, verifyUntil: null, updatedAt: getServerDate() }).where(eq(storageFiles.id, id))
  if (file.objectKey) await queueStorageCleanup(tx, file.id, file.targetHash, file.objectKey, 'final')
}

// 删除歌曲前调用：释放音频引用与不再使用的站内封面。
export async function releaseDeletedSongStorage(tx: StorageTx, songIds: number[]) {
  if (!songIds.length) return
  await lockStorage(tx)
  const rows = await tx.select({ id: songs.id, cover: songs.cover }).from(songs).where(inArray(songs.id, songIds))
  for (const row of rows) await releaseSongStorageFile(tx, row.id)
  const covers = new Set(rows.map(row => row.cover).filter(isStorageCoverUrl))
  for (const cover of covers) await releaseStorageCover(tx, cover, songIds)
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
  const file = await readOwnedStorageFile(tx, id, ownerId, 'song-audio')
  const runtime = await loadSongStorageRuntimeConfig(tx)
  if (!runtime || file.targetHash !== storageTargetHash(runtime.config) || file.status !== 'ready' ||
    !file.objectKey || file.expiresAt <= getServerDate()) throw fileError()
  const [other] = await tx.select().from(storageFileReferences).where(eq(storageFileReferences.fileId, id)).limit(1)
  if (other) throw fileError('STORAGE_FILE_CONFLICT', 409)
  await releaseSongStorageFile(tx, songId)
  await tx.insert(storageFileReferences).values({ id: randomUUID(), fileId: id, songId })
  return file.objectKey
}

// 封面地址只接受本站已校验完成的图片文件，且只有上传者本人能绑定；同一封面可被多首歌共用。
export async function assertStorageCoverFile(tx: StorageTx, cover: unknown, ownerId: number) {
  const id = parseStorageCoverUrl(cover)
  if (!id) return
  const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, id)).limit(1).for('update')
  if (!file || file.purpose !== 'song-cover' || file.legacy || file.status !== 'ready' || file.ownerId !== ownerId) throw fileError()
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
    const configErrors = runtime ? collectStorageConfigErrors(runtime.config) : []
    if (!runtime || configErrors.length) throw fileError((configErrors[0]?.code || 'SONG_STORAGE_NOT_CONFIGURED') as keyof typeof codes)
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
