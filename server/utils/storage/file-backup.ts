import { randomUUID } from 'node:crypto'
import { and, eq, gt, isNotNull, ne } from 'drizzle-orm'
import { db } from '~/drizzle/db'
import { songs, storageFiles, storageFileReferences, storageCleanupJobs } from '~/drizzle/schema'
import { getServerDate } from '../serverTime'
import { fileError, lockStorage, storageFileId, type StorageTx } from './file-store'
import { isValidStorageKey } from './song-storage'

export const storageBackupTables = {
  storageFiles: { query: () => db.select().from(storageFiles).where(isNotNull(storageFiles.objectKey)), description: '存储文件元信息' },
  storageFileReferences: { query: () => db.select().from(storageFileReferences), description: '存储文件引用' },
  storageCleanupJobs: { query: async () => (await db.select().from(storageCleanupJobs)).map(job => ({
    ...job, status: 'held', leaseToken: null, leaseUntil: null
  })), description: '存储清理记录（恢复后暂停）' }
}
export const storageClearOrder = [storageFileReferences, storageCleanupJobs, storageFiles] as const

const hasRunningCleanupJob = async () => {
  const [running] = await db.select({ id: storageCleanupJobs.id }).from(storageCleanupJobs)
    .where(and(eq(storageCleanupJobs.status, 'running'), gt(storageCleanupJobs.leaseUntil, getServerDate()))).limit(1)
  return Boolean(running)
}

// 恢复和清空只影响数据库；所有既有云对象转为保留，不随引用恢复过程自动删除。
export async function quarantineStorageForRestore() {
  // 清理任务通常在数秒内结束；短暂等待可避免恢复被正在执行的任务中断。
  for (let attempt = 0; attempt < 20 && await hasRunningCleanupJob(); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  await db.transaction(async tx => {
    await lockStorage(tx)
    const [running] = await tx.select({ id: storageCleanupJobs.id }).from(storageCleanupJobs)
      .where(and(eq(storageCleanupJobs.status, 'running'), gt(storageCleanupJobs.leaseUntil, getServerDate()))).limit(1)
    if (running) throw fileError('STORAGE_FILE_CONFLICT', 409)
    await tx.update(storageCleanupJobs).set({ status: 'held', leaseToken: null, leaseUntil: null })
      .where(ne(storageCleanupJobs.status, 'done'))
    await tx.update(storageFiles).set({ status: 'retained', legacy: true, verifyToken: null, verifyUntil: null, updatedAt: getServerDate() })
      .where(ne(storageFiles.status, 'deleted'))
  })
}

export async function restoreStorageRecord(tx: StorageTx, tableName: string, record: any, songIds: Map<number, number>) {
  await lockStorage(tx)
  if (tableName === 'storageFiles') {
    const id = storageFileId(record.id)
    // 各用途按原类型恢复；封面与站点图片没有歌曲引用行。
    if (!['song-audio', 'song-cover', 'site-image'].includes(record.purpose) || !isValidStorageKey(record.objectKey) || !/^[a-f0-9]{64}$/.test(record.targetHash)) throw fileError()
    const [existing] = await tx.select().from(storageFiles).where(eq(storageFiles.id, id)).limit(1)
    if (existing) {
      if (existing.targetHash !== record.targetHash || existing.objectKey !== record.objectKey || existing.purpose !== record.purpose) {
        throw fileError('STORAGE_FILE_CONFLICT', 409)
      }
      return
    }
    await tx.insert(storageFiles).values({ id, purpose: record.purpose, targetHash: record.targetHash,
      objectKey: record.objectKey, fileName: String(record.fileName || '').slice(0, 255), extension: String(record.extension || '').slice(0, 10),
      contentType: String(record.contentType || 'application/octet-stream').slice(0, 100),
      expectedSize: Number.isSafeInteger(record.size) && record.size >= 0 ? record.size : 0,
      size: Number.isSafeInteger(record.size) && record.size >= 0 ? record.size : null,
      legacy: true, status: 'retained', uploadExpiresAt: getServerDate(), expiresAt: getServerDate() })
  } else if (tableName === 'storageFileReferences') {
    const fileId = storageFileId(record.fileId)
    const songId = songIds.get(Number(record.songId)) ?? Number(record.songId)
    const [song] = await tx.select().from(songs).where(eq(songs.id, songId)).limit(1)
    const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, fileId)).limit(1)
    if (!song || !file || !file.legacy || song.storageKey !== file.objectKey) throw fileError()
    await tx.insert(storageFileReferences).values({ id: randomUUID(), songId, fileId, exclusive: false }).onConflictDoNothing()
  } else if (tableName === 'storageCleanupJobs') {
    // 备份中的删除指令不重新执行，保留有效关联的记录供管理员核对。
    const fileId = storageFileId(record.fileId)
    const [file] = await tx.select().from(storageFiles).where(eq(storageFiles.id, fileId)).limit(1)
    if (!file || !isValidStorageKey(record.objectKey) || record.targetHash !== file.targetHash || !['temporary', 'candidate', 'final'].includes(record.kind)) return
    await tx.insert(storageCleanupJobs).values({ id: randomUUID(), fileId, targetHash: file.targetHash,
      objectKey: record.objectKey, kind: record.kind, status: 'held', availableAt: getServerDate(), lastError: '备份恢复后保留待核实' }).onConflictDoNothing()
  }
}
