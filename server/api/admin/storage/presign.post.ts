import { defineEventHandler, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerDate } from '~~/server/utils/serverTime'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { loadSongStorageRuntimeConfig } from '~~/server/utils/storage/settings'
import { validateStorageConfig } from '~~/server/utils/storage/provider'
import { buildSongPublicUrl, buildSongStorageKey, isAllowedStorageExtension } from '~~/server/utils/storage/song-storage'
import { presignStorageUrl } from '~~/server/utils/storage/s3-presign'

// 浏览器直传预签名：服务端只签发上传地址，文件不经过函数
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const fileName = String(body?.fileName || '').trim()
  const fileSize = Number(body?.fileSize)
  const contentType = String(body?.contentType || '').trim() || 'application/octet-stream'

  if (!fileName) {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '缺少文件名')
  }
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '文件大小无效')
  }

  const runtime = await loadSongStorageRuntimeConfig()
  if (!runtime) {
    throw createApiError(400, SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, '歌曲存储未启用或未配置')
  }
  const configErrors = validateStorageConfig(runtime.config)
  if (configErrors.length) {
    throw createApiError(400, SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, configErrors[0])
  }

  const extension = fileName.split('.').pop() || ''
  if (!isAllowedStorageExtension(extension, runtime.allowedExtensions)) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.SONG_STORAGE_TYPE_NOT_ALLOWED,
      `不支持的文件类型：${extension || '未知'}`,
      { params: [runtime.allowedExtensions.join('/')] }
    )
  }

  const maxBytes = runtime.maxFileSizeMb * 1024 * 1024
  if (fileSize > maxBytes) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.SONG_STORAGE_FILE_TOO_LARGE,
      `文件超过大小上限 ${runtime.maxFileSizeMb}MB`,
      { params: [runtime.maxFileSizeMb] }
    )
  }

  const now = getServerDate()
  const key = buildSongStorageKey({ config: runtime.config, extension, now })
  const presigned = presignStorageUrl({
    method: 'PUT',
    config: runtime.config,
    key,
    expiresIn: runtime.presignPutExpiresSeconds,
    contentType: runtime.signedContentType ? contentType : null,
    now
  })

  await recordAdminAudit(event, 'storage.presign', {
    targetType: 'storage',
    summary: { key, fileName, fileSize }
  })

  return {
    success: true,
    uploadUrl: presigned.url,
    method: presigned.method,
    headers: presigned.headers,
    key,
    expiresIn: presigned.expiresIn,
    publicUrl: buildSongPublicUrl(runtime.config, key)
  }
})
