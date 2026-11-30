import { defineEventHandler, getRequestHeader, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerDate } from '~~/server/utils/serverTime'
import { assertSafeOutboundUrl } from '~~/server/utils/outbound-url'
import { ADMIN_AUDIT_RESULT, recordAdminAudit } from '~~/server/utils/admin-audit'
import { loadSongStorageRuntimeConfig } from '~~/server/utils/storage/settings'
import { resolveStorageEndpointUrl, validateStorageConfig } from '~~/server/utils/storage/provider'
import { runStorageSelfCheck } from '~~/server/utils/storage/self-check'
import type { StorageConfig } from '~~/server/utils/storage/types'

const TARGET_FIELDS = ['provider', 'accessMode', 'accountId', 'endpoint', 'region', 'bucket'] as const
const CONFIG_FIELDS = [...TARGET_FIELDS, 'accessKey', 'publicBaseUrl', 'pathPrefix'] as const

function pickOverrides(body: Record<string, unknown>): Partial<StorageConfig> {
  const overrides: Record<string, string | null> = {}
  for (const field of CONFIG_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue
    const value = body[field]
    overrides[field] = value === null || value === undefined ? null : String(value).trim() || null
  }
  return overrides as Partial<StorageConfig>
}

function sameTarget(left: StorageConfig, right: StorageConfig): boolean {
  return TARGET_FIELDS.every((field) => String(left[field] || '') === String(right[field] || ''))
}

// 一键自检：允许未保存先测；复用已保存密钥时目标必须与已保存配置一致
export default defineEventHandler(async (event) => {
  const body = (await readBody(event)) || {}
  const savedRuntime = await loadSongStorageRuntimeConfig()
  const saved = savedRuntime?.config || null
  const overrides = pickOverrides(body as Record<string, unknown>)

  const merged: StorageConfig = {
    provider: 'custom-s3',
    accessMode: 'public',
    accountId: null,
    endpoint: null,
    region: null,
    bucket: null,
    accessKey: null,
    secretKey: null,
    publicBaseUrl: null,
    pathPrefix: 'songs',
    ...(saved || {}),
    ...overrides
  }

  const submittedSecret = String(body.secretKey || '').trim()
  if (submittedSecret) {
    merged.secretKey = submittedSecret
  } else if (saved?.secretKey) {
    // 复用已保存密钥时不允许把凭据指向别的目标，避免拿签名探测任意主机
    if (!sameTarget(merged, saved)) {
      throw createApiError(
        400,
        SERVER_ERROR_CODES.COMMON_INVALID_PARAMS,
        '复用已保存密钥测试时，厂商、访问模式、端点、区域与存储桶须与已保存配置一致'
      )
    }
  } else {
    throw createApiError(400, SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, '缺少存储配置：SecretKey')
  }

  const configErrors = validateStorageConfig(merged)
  if (configErrors.length) {
    throw createApiError(400, SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, configErrors[0])
  }

  // 防 SSRF：拒绝指向云元数据/内部管理地址的端点（含域名解析后的地址）
  await assertSafeOutboundUrl(resolveStorageEndpointUrl(merged), '存储端点')

  const origin = getRequestHeader(event, 'origin') || null
  let result
  try {
    result = await runStorageSelfCheck(merged, {
      now: getServerDate(),
      origin,
      signedContentType: savedRuntime?.signedContentType !== false && body?.signedContentType !== false
    })
  } catch (error: any) {
    await recordAdminAudit(event, 'storage.test', {
      targetType: 'storage',
      summary: { endpoint: merged.endpoint, bucket: merged.bucket, error: error?.message || '存储自检失败' },
      result: ADMIN_AUDIT_RESULT.FAILURE
    })
    throw createApiError(400, SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, error?.message || '存储自检失败')
  }

  await recordAdminAudit(event, 'storage.test', {
    targetType: 'storage',
    summary: { endpoint: merged.endpoint, bucket: merged.bucket, provider: merged.provider },
    result: result.ok ? ADMIN_AUDIT_RESULT.SUCCESS : ADMIN_AUDIT_RESULT.FAILURE
  })

  return { success: result.ok, steps: result.steps }
})
