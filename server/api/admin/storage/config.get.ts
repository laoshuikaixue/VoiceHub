import { defineEventHandler } from 'h3'
import { loadSongStorageRuntimeConfig } from '~~/server/utils/storage/settings'
import { validateStorageConfig } from '~~/server/utils/storage/provider'

// 上传组件读取的存储公开配置：不含任何凭据或签名信息
export default defineEventHandler(async () => {
  const runtime = await loadSongStorageRuntimeConfig()
  if (!runtime) {
    return { success: true, data: { enabled: false } }
  }

  const errors = validateStorageConfig(runtime.config)
  return {
    success: true,
    data: {
      enabled: errors.length === 0,
      configError: errors[0] || null,
      provider: runtime.config.provider,
      accessMode: runtime.config.accessMode,
      maxFileSizeMb: runtime.maxFileSizeMb,
      allowedExtensions: runtime.allowedExtensions,
      presignPutExpiresSeconds: runtime.presignPutExpiresSeconds,
      signedContentType: runtime.signedContentType
    }
  }
})
