import path from 'node:path'
import {
  hasAdminPermission,
  normalizePermissionTokens,
  PRIV_ROLE_TEMPLATE,
  SUPER_ADMIN_ROLE
} from '../../app/utils/admin-permissions.ts'
import { SERVER_ERROR_CODES } from '../config/constants.ts'
import { createApiError } from './apiError.ts'
import { isSafeBackupFilename } from './backup-filename.ts'
import {
  findGrantsBeyondOperator,
  findRoleTemplateChangesBeyondOperator
} from './permission-policy.ts'

export interface RestoreOperator {
  role?: string
  perms?: readonly string[]
}

// 非超级管理员通过备份恢复用户数据时，不得创建/改写超级管理员或授出自身未持有的权限。
export function assertCanRestoreUserRecord(
  operator: RestoreOperator,
  record: { role?: unknown; permissions?: unknown },
  options: { existingTargetRole?: string | null } = {}
): void {
  if (operator.role === SUPER_ADMIN_ROLE) return

  if (options.existingTargetRole === SUPER_ADMIN_ROLE) {
    throw createApiError(
      403,
      SERVER_ERROR_CODES.COMMON_INSUFFICIENT_PERMISSION,
      '仅超级管理员可以修改超级管理员账号数据'
    )
  }

  if (record?.role === SUPER_ADMIN_ROLE) {
    throw createApiError(
      403,
      SERVER_ERROR_CODES.PERMISSION_SUPER_ADMIN_OPERATOR_REQUIRED,
      '超级管理员身份只能由现有超级管理员变更'
    )
  }

  if (Array.isArray(record?.permissions) && record.permissions.length > 0) {
    const tokens = normalizePermissionTokens(record.permissions)
    const beyond = findGrantsBeyondOperator(tokens, operator.perms ?? [])
    if (beyond.length > 0) {
      throw createApiError(
        403,
        SERVER_ERROR_CODES.PERMISSION_GRANT_EXCEEDS_SELF,
        '备份中包含超出当前操作者权限的用户授权',
        { params: [beyond.join(', ')] }
      )
    }
  }
}

// 非超级管理员恢复角色权限模板时，必须具备模板管理权限且模板不得包含未持有权限码。
export function assertCanRestoreRoleTemplates(
  operator: RestoreOperator,
  templates: Record<string, string[]> | null | undefined
): void {
  if (!templates || operator.role === SUPER_ADMIN_ROLE) return

  if (!hasAdminPermission(operator, PRIV_ROLE_TEMPLATE)) {
    throw createApiError(
      403,
      SERVER_ERROR_CODES.COMMON_INSUFFICIENT_PERMISSION,
      '恢复角色权限模板需要权限管理权限'
    )
  }

  const beyond = findRoleTemplateChangesBeyondOperator(null, templates, operator.perms ?? [])
  if (beyond.length > 0) {
    throw createApiError(
      403,
      SERVER_ERROR_CODES.PERMISSION_GRANT_EXCEEDS_SELF,
      '备份中的角色权限模板包含当前操作者未持有的权限',
      { params: [beyond.join(', ')] }
    )
  }
}

// 严格要求 .json 后缀并清洗基础名，保证落盘文件名始终符合备份下载/删除白名单。
export function sanitizeUploadedBackupFilename(
  originalFilename: unknown,
  timestamp: string
): string | null {
  if (typeof originalFilename !== 'string') return null
  const trimmed = originalFilename.trim()
  if (!trimmed || !trimmed.toLowerCase().endsWith('.json')) return null

  const baseRaw = path.basename(trimmed).slice(0, -5)
  const cleanedBase = baseRaw
    .replace(/\.\.+/g, '-')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)

  const safeBase = cleanedBase || 'backup'
  const safeTimestamp = timestamp.replace(/[^a-zA-Z0-9_-]/g, '-')
  const candidate = `uploaded-${safeBase}-${safeTimestamp}.json`
  return isSafeBackupFilename(candidate) ? candidate : null
}
