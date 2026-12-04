import { defineEventHandler, getRequestHeader, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerDate } from '~~/server/utils/serverTime'
import { assertSafeOutboundUrl } from '~~/server/utils/outbound-url'
import { ADMIN_AUDIT_RESULT, recordAdminAudit } from '~~/server/utils/admin-audit'
import { loadSongStorageRuntimeConfig } from '~~/server/utils/storage/settings'
import { StorageConfigError, resolveStorageEndpointUrl, resolveStorageTarget } from '~~/server/utils/storage/provider'
import { SECRET_FIELD_MASK } from '../system-settings/secretMask'
import { pickStorageTestOverrides, resolveStorageTestConfig } from '~~/server/utils/storage/test-config'
import { runStorageSelfCheck } from '~~/server/utils/storage/self-check'
import type { StorageConfig } from '~~/server/utils/storage/types'

// 自检对象固定在独立前缀下，避免与歌曲对象混淆或被公网误访问
const SELF_CHECK_KEY_PREFIX = '_selfcheck'

// 一键自检：允许未保存先测；复用已保存密钥时目标必须与已保存配置一致
export default defineEventHandler(async (event) => {
  const body = (await readBody(event)) || {}
  const savedRuntime = await loadSongStorageRuntimeConfig(undefined, true)
  const saved = savedRuntime?.config || null

  let merged: StorageConfig
  try {
    merged = resolveStorageTestConfig(
      saved,
      pickStorageTestOverrides(body as Record<string, unknown>),
      (body as Record<string, unknown>).secretKey,
      SECRET_FIELD_MASK
    )
  } catch (error) {
    if (error instanceof StorageConfigError) {
      throw createApiError(400, error.code, error.message, error.params ? { params: error.params } : undefined)
    }
    throw error
  }

  // 防 SSRF：请求实际连接的端点与 virtual 寻址主机都要复核（含公网访问地址）
  try {
    await assertSafeOutboundUrl(resolveStorageEndpointUrl(merged), '存储端点')
    const target = resolveStorageTarget(merged)
    await assertSafeOutboundUrl(`${target.protocol}//${target.host}/${target.bucket}`, '存储访问地址')
    if (target.publicBaseUrl) {
      await assertSafeOutboundUrl(target.publicBaseUrl, '公网访问地址')
    }
  } catch (error) {
    if (error instanceof StorageConfigError) {
      throw createApiError(400, error.code, error.message)
    }
    throw error
  }

  const origin = getRequestHeader(event, 'origin') || null
  let result
  try {
    result = await runStorageSelfCheck(merged, {
      now: getServerDate(),
      origin,
      keyPrefix: SELF_CHECK_KEY_PREFIX,
      signedContentType: typeof body.signedContentType === 'boolean' ? body.signedContentType : savedRuntime?.signedContentType !== false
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

  return { success: result.ok, degraded: result.degraded, steps: result.steps }
})
