import type { H3Event } from 'h3'
import { hasAllPermissions, hasAnyPermission } from '../../app/utils/admin-permissions.ts'
import { SERVER_ERROR_CODES } from '../config/constants.ts'
import { createApiError } from './apiError.ts'
import { resolvePermissionRouteGuard } from './admin-permission-routes.ts'
import { getRequestPathname } from './request-path.ts'

// 高危处理器在执行副作用前复核同一权限守卫表。
export function requireAdminRouteAccess(event: H3Event) {
  const user = event.context.user
  if (!user) throw createApiError(401, SERVER_ERROR_CODES.AUTH_UNAUTHORIZED, '请先登录')
  const guard = resolvePermissionRouteGuard(getRequestPathname(event), event.method)
  if (
    user.requirePasswordChange ||
    user.forcePasswordChange ||
    !guard ||
    guard.deny ||
    !hasAllPermissions(user.perms, guard.all) ||
    !hasAnyPermission(user.perms, guard.any)
  ) {
    throw createApiError(403, SERVER_ERROR_CODES.COMMON_INSUFFICIENT_PERMISSION, '权限不足')
  }
  return user
}
