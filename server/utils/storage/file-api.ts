import { getRequestHeader, type H3Event } from 'h3'
import { hasAdminPermission } from '~/utils/admin-permissions'
import { createApiError } from '../apiError'
import { SERVER_ERROR_CODES as codes } from '../../config/constants'
import { StorageConfigError } from './provider'
import { checkDistributedRateLimit } from '../rateLimiter'
import { normalizeOrigin, isTrustedOrigin, getSafeRequestProtocol } from '../request-utils'
import { recordAdminAudit } from '../admin-audit'

export async function storageApi<T>(event: H3Event, permission: string, action: () => Promise<T>) {
  if (!event.context.user) throw createApiError(401, codes.AUTH_UNAUTHORIZED, '请先登录')
  if (!hasAdminPermission(event.context.user, permission)) throw createApiError(403, codes.COMMON_INSUFFICIENT_PERMISSION, '权限不足')
  const writing = !['GET', 'HEAD'].includes(event.method)
  if (writing) {
    const origin = getRequestHeader(event, 'origin')
    if (origin && getRequestHeader(event, 'sec-fetch-site') !== 'same-origin') {
      try {
        const host = ((getRequestHeader(event, 'x-forwarded-host') || getRequestHeader(event, 'host') || '').split(',')[0] || '').trim()
        const protocol = `${getSafeRequestProtocol(event)}:`
        if (!host || !isTrustedOrigin(normalizeOrigin(origin, protocol), normalizeOrigin(host, protocol))) throw new Error('跨源请求')
      } catch { throw createApiError(403, codes.COMMON_INSUFFICIENT_PERMISSION, '请求来源无效') }
    }
    const rate = await checkDistributedRateLimit(`storage:write:${event.context.user.id}`, 60, 60000)
    if (!rate.isAllowed) throw createApiError(429, codes.COMMON_RATE_LIMITED_SECONDS, '请求过于频繁', { params: [60] })
  }
  try {
    const result = await action()
    if (writing) await recordAdminAudit(event, 'storage.file', { targetType: 'storage', summary: { method: event.method, path: event.path.split('?')[0] } })
    return result
  } catch (error: any) {
    if (error instanceof StorageConfigError) throw createApiError(400, error.code, error.message, error.params ? { params: error.params } : undefined)
    if (error?.statusCode) throw error
    console.error('[Storage] 文件操作失败:', error)
    throw createApiError(502, codes.STORAGE_OPERATION_FAILED, '文件存储操作失败')
  }
}
