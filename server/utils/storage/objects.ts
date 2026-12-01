import { eq } from 'drizzle-orm'
import { db } from '~/drizzle/db'
import { songs } from '~/drizzle/schema'
import { fetchSafeOutbound } from '~~/server/utils/outbound-url'
import { getServerDate } from '~~/server/utils/serverTime'
import { presignStorageUrl } from './s3-presign.ts'
import { isStorageKeyInPrefix, isValidStorageKey } from './song-storage.ts'
import type { StorageConfig } from './types.ts'

// 服务端删除存储对象：best-effort，失败只记录日志不阻断业务
// 只允许删除当前路径前缀下的合法 key，避免用 storageKey 删除桶内其它对象
export async function deleteStoredSongObject(
  config: StorageConfig,
  storageKey: string | null | undefined
): Promise<boolean> {
  const key = String(storageKey || '').trim()
  if (!key) return false
  if (!isValidStorageKey(key) || !isStorageKeyInPrefix(config, key)) {
    console.warn('[SongStorage] 拒绝删除前缀不符或非法的对象:', key)
    return false
  }
  try {
    const presigned = presignStorageUrl({ method: 'DELETE', config, key, expiresIn: 300, now: getServerDate() })
    const response = await fetchSafeOutbound(presigned.url, {
      method: 'DELETE',
      signal: AbortSignal.timeout(30_000)
    })
    if (!response.ok && response.status !== 404) {
      console.warn(`[SongStorage] 删除对象失败 ${response.status}: ${key}`)
      return false
    }
    return true
  } catch (error) {
    console.warn('[SongStorage] 删除对象异常:', (error as Error)?.message || error)
    return false
  }
}

// 删除歌曲对象前检查是否仍被其它歌曲引用（导入/恢复可能产生共享 key）
export async function deleteSongStorageObjectIfUnreferenced(
  config: StorageConfig,
  storageKey: string | null | undefined
): Promise<boolean> {
  const key = String(storageKey || '').trim()
  if (!key) return false
  try {
    const references = await db
      .select({ id: songs.id })
      .from(songs)
      .where(eq(songs.storageKey, key))
      .limit(1)
    if (references.length > 0) {
      console.warn('[SongStorage] 对象仍被其它歌曲引用，跳过删除:', key)
      return false
    }
  } catch (error) {
    console.warn('[SongStorage] 检查对象引用失败，跳过删除:', (error as Error)?.message || error)
    return false
  }
  return deleteStoredSongObject(config, key)
}
