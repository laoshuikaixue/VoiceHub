import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import * as h3 from 'h3'
import { z } from 'zod'
import * as constants from '../../server/config/constants.ts'
import { createApiError } from '../../server/utils/apiError.ts'
import { isSafeBackupFilename } from '../../server/utils/backup-filename.ts'
import { requireAdminRouteAccess } from '../../server/utils/admin-route-access.ts'
import {
  assertCanRestoreRoleTemplates,
  assertCanRestoreUserRecord,
  sanitizeUploadedBackupFilename
} from '../../server/utils/backup-restore-policy.ts'

test('非超级管理员通过备份恢复不得创建/修改超管或授出未持有权限', () => {
  const backupAdmin = {
    role: 'ADMIN',
    perms: ['priv:admin-console', 'backup:restore', 'songs:read']
  }

  // 禁止插入新 SUPER_ADMIN 账号
  assert.throws(
    () => assertCanRestoreUserRecord(backupAdmin, { role: 'SUPER_ADMIN' }),
    (err: any) => err.statusCode === 403
  )

  // 禁止更新现有 SUPER_ADMIN 账号
  assert.throws(
    () =>
      assertCanRestoreUserRecord(
        backupAdmin,
        { role: 'ADMIN' },
        { existingTargetRole: 'SUPER_ADMIN' }
      ),
    (err: any) => err.statusCode === 403
  )

  // 禁止通过备份 permissions 字段授出通配符或自身未持有的权限码
  for (const escalated of [['*'], ['priv:grant'], ['database:reset'], ['users:*']]) {
    assert.throws(
      () => assertCanRestoreUserRecord(backupAdmin, { role: 'USER', permissions: escalated }),
      (err: any) => err.statusCode === 403,
      JSON.stringify(escalated)
    )
  }

  // 恢复普通用户或操作者已持有的权限正常放行
  assert.doesNotThrow(() => assertCanRestoreUserRecord(backupAdmin, { role: 'USER', permissions: null }))
  assert.doesNotThrow(() =>
    assertCanRestoreUserRecord(backupAdmin, { role: 'USER', permissions: ['songs:read'] })
  )

  // 超级管理员保留完整恢复能力
  const superAdmin = { role: 'SUPER_ADMIN', perms: ['*'] }
  assert.doesNotThrow(() =>
    assertCanRestoreUserRecord(superAdmin, { role: 'SUPER_ADMIN', permissions: ['*'] }, { existingTargetRole: 'SUPER_ADMIN' })
  )
})

test('非超级管理员恢复角色权限模板受模板权限与授权上界双重约束', () => {
  const backupOnly = { role: 'ADMIN', perms: ['priv:admin-console', 'backup:restore'] }
  assert.throws(
    () => assertCanRestoreRoleTemplates(backupOnly, { USER: ['*'] }),
    (err: any) => err.statusCode === 403
  )

  const limitedTemplateAdmin = {
    role: 'ADMIN',
    perms: ['priv:admin-console', 'backup:restore', 'priv:role-template', 'songs:read']
  }
  assert.throws(
    () => assertCanRestoreRoleTemplates(limitedTemplateAdmin, { USER: ['*'] }),
    (err: any) => err.statusCode === 403
  )
  assert.throws(
    () => assertCanRestoreRoleTemplates(limitedTemplateAdmin, { ADMIN: ['database:reset'] }),
    (err: any) => err.statusCode === 403
  )
  assert.doesNotThrow(() =>
    assertCanRestoreRoleTemplates(limitedTemplateAdmin, { USER: ['songs:read'] })
  )

  const superAdmin = { role: 'SUPER_ADMIN', perms: ['*'] }
  assert.doesNotThrow(() =>
    assertCanRestoreRoleTemplates(superAdmin, { SUPER_ADMIN: ['*'], ADMIN: ['users:write'] })
  )
})

test('上传备份文件名严格要求 .json 后缀并生成符合删除白名单的安全文件名', () => {
  const ts = '2026-12-25T10-00-00-000Z'
  for (const rejected of ['', null, undefined, 'payload.js', 'backup.json.exe', 'shell.sh', 'noext']) {
    assert.equal(sanitizeUploadedBackupFilename(rejected, ts), null, String(rejected))
  }

  for (const input of [
    'database-backup.json',
    '../../evil..name (1).json',
    '中文备份 2026.JSON',
    'a'.repeat(300) + '.json'
  ]) {
    const safe = sanitizeUploadedBackupFilename(input, ts)
    assert.ok(safe, input)
    assert.equal(isSafeBackupFilename(safe), true, `${input} -> ${safe}`)
    assert.ok(safe.startsWith('uploaded-'))
    assert.ok(safe.endsWith('.json'))
  }
})

test('新增纵深防御的高危后台处理器在未登录或无权时阻止一切副作用', async () => {
  let sideEffects = 0
  const forbidden = () => {
    sideEffects++
    throw new Error('不得执行副作用')
  }
  const db = new Proxy({}, { get: () => forbidden })
  const load = (file: string) => {
    const source = stripTypeScriptTypes(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))
      .replace(/^import[\s\S]*?from\s*['"][^'"]+['"]\s*;?\r?$/gm, '')
      .replace('export default defineEventHandler', 'const handler = defineEventHandler')
    const bindings = {
      ...h3,
      ...constants,
      createApiError,
      requireAdminRouteAccess,
      db,
      fs: new Proxy({}, { get: () => forbidden }),
      cleanupOldHistory: forbidden,
      databaseManager: new Proxy({}, { get: () => forbidden }),
      formidable: forbidden,
      quarantineStorageForRestore: forbidden,
      z,
      apiPermissionSchema: z.string(),
      GIT_API_MODES: ['github', 'gitea'],
      console: { log() {}, warn() {}, error() {} }
    }
    return new Function(...Object.keys(bindings), `${source}; return handler`)(
      ...Object.values(bindings)
    )
  }

  const cases = [
    ['server/api/admin/backup/restore.post.ts', '/api/admin/backup/restore', 'POST'],
    ['server/api/admin/backup/restore-chunk.post.ts', '/api/admin/backup/restore-chunk', 'POST'],
    ['server/api/admin/backup/export.post.ts', '/api/admin/backup/export', 'POST'],
    ['server/api/admin/backup/upload.post.ts', '/api/admin/backup/upload', 'POST'],
    ['server/api/admin/backup/delete/[filename].delete.ts', '/api/admin/backup/delete/auto-backup-1.json', 'DELETE'],
    ['server/api/admin/backup/auto-config.put.ts', '/api/admin/backup/auto-config', 'PUT'],
    ['server/api/admin/backup/history-clear.post.ts', '/api/admin/backup/history-clear', 'POST'],
    ['server/api/admin/users/export.get.ts', '/api/admin/users/export', 'GET'],
    ['server/api/admin/database/cleanup.post.ts', '/api/admin/database/cleanup', 'POST'],
    ['server/api/admin/api-keys/index.post.ts', '/api/admin/api-keys', 'POST'],
    ['server/api/admin/api-keys/[id].put.ts', '/api/admin/api-keys/1', 'PUT'],
    ['server/api/admin/api-keys/[id].delete.ts', '/api/admin/api-keys/1', 'DELETE']
  ] as const

  for (const [file, path, method] of cases) {
    const handler = load(file)
    for (const [user, status] of [
      [undefined, 401],
      [{ perms: [] }, 403],
      [{ perms: ['priv:admin-console'] }, 403]
    ] as const) {
      await assert.rejects(
        handler({ path, method, context: { user } }),
        (err: any) => err.statusCode === status,
        `${file} (${status})`
      )
    }
  }
  assert.equal(sideEffects, 0)
})
