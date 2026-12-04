import { db } from '~/drizzle/db'
import { systemSettings } from '~/drizzle/schema'
import { mapSongStorageSettings, type SongStorageRuntimeConfig } from './song-storage.ts'
import type { StorageConfig } from './types.ts'

// 读取歌曲存储配置：未启用返回 null，读取失败向上抛出由端点统一处理
export async function loadSongStorageRuntimeConfig(source: Pick<typeof db, 'select'> = db, includeDisabled = false): Promise<SongStorageRuntimeConfig | null> {
  const rows = await source
    .select({
      storageEnabled: systemSettings.storageEnabled,
      storageProvider: systemSettings.storageProvider,
      storageAccessMode: systemSettings.storageAccessMode,
      storageAccountId: systemSettings.storageAccountId,
      storageEndpoint: systemSettings.storageEndpoint,
      storageRegion: systemSettings.storageRegion,
      storageBucket: systemSettings.storageBucket,
      storageAccessKey: systemSettings.storageAccessKey,
      storageSecretKey: systemSettings.storageSecretKey,
      storagePublicBaseUrl: systemSettings.storagePublicBaseUrl,
      storagePathPrefix: systemSettings.storagePathPrefix,
      storageMaxFileSizeMb: systemSettings.storageMaxFileSizeMb,
      storageAllowedExtensions: systemSettings.storageAllowedExtensions,
      storagePresignPutExpiresSeconds: systemSettings.storagePresignPutExpiresSeconds,
      storageSignedUrlTtlSeconds: systemSettings.storageSignedUrlTtlSeconds,
      storageSignedContentType: systemSettings.storageSignedContentType
    })
    .from(systemSettings)
    .limit(1)

  const row = rows[0]
  if (!row || (!includeDisabled && !row.storageEnabled)) return null
  return mapSongStorageSettings(row)
}

// 读接口用：未启用或无法解析时返回 null，歌曲播放地址降级为空
export async function loadSongStorageConfig(source: Pick<typeof db, 'select'> = db): Promise<StorageConfig | null> {
  try {
    const runtime = await loadSongStorageRuntimeConfig(source)
    return runtime?.config || null
  } catch (error) {
    console.warn('[SongStorage] 读取存储配置失败:', (error as Error)?.message || error)
    return null
  }
}
