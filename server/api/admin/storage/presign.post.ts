import { defineEventHandler, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerDate } from '~~/server/utils/serverTime'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { loadSongStorageRuntimeConfig } from '~~/server/utils/storage/settings'
import { StorageConfigError, validateStorageConfig } from '~~/server/utils/storage/provider'
import { buildPresignUploadPayload, buildSongPublicUrl } from '~~/server/utils/storage/song-storage'

// 浏览器直传预签名：服务端只签发上传地址，文件不经过函数
// 扩展名白名单、大小上限与 Content-Type 均由服务端判定（Content-Type 由扩展名固定）
export default defineEventHandler(async (event) => {
  const body = await readBody(event)

  const runtime = await loadSongStorageRuntimeConfig()
  if (!runtime) {
    throw createApiError(400, SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, '歌曲存储未启用或未配置')
  }
  const configErrors = validateStorageConfig(runtime.config)
  if (configErrors.length) {
    throw createApiError(400, SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, configErrors[0])
  }

  let payload
  try {
    payload = buildPresignUploadPayload(runtime, {
      fileName: body?.fileName,
      fileSize: body?.fileSize,
      now: getServerDate()
    })
  } catch (error) {
    if (error instanceof StorageConfigError) {
      throw createApiError(400, error.code, error.message, error.params ? { params: error.params } : undefined)
    }
    throw error
  }

  await recordAdminAudit(event, 'storage.presign', {
    targetType: 'storage',
    summary: { key: payload.key, fileName: String(body?.fileName || ''), fileSize: Number(body?.fileSize) || 0 }
  })

  return {
    success: true,
    uploadUrl: payload.url,
    method: payload.method,
    headers: payload.headers,
    key: payload.key,
    expiresIn: payload.expiresIn,
    contentType: payload.contentType,
    // 仅公有模式返回可直接访问的对象地址；私有模式由读接口按需签名
    publicUrl: runtime.config.accessMode === 'public' ? buildSongPublicUrl(runtime.config, payload.key) : null
  }
})
