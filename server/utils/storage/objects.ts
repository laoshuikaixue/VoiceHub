import { fetchSafeOutbound } from '~~/server/utils/outbound-url'
import { getServerDate } from '~~/server/utils/serverTime'
import { presignStorageUrl } from './s3-presign.ts'
import type { StorageConfig } from './types.ts'

// 服务端删除存储对象：best-effort，失败只记录日志不阻断业务
export async function deleteStoredSongObject(
  config: StorageConfig,
  storageKey: string | null | undefined
): Promise<boolean> {
  const key = String(storageKey || '').trim()
  if (!key) return false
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
