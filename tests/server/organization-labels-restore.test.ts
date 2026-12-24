import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import * as permissions from '../../app/utils/admin-permissions.ts'
import * as organizationLabels from '../../app/utils/organization-labels.ts'
import { SERVER_ERROR_CODES } from '../../server/config/constants.ts'
import { createApiError } from '../../server/utils/apiError.ts'
import { omitMaskedSystemSettingsSecrets } from '../../server/api/admin/system-settings/secretMask.ts'
import { requireAdminRouteAccess } from '../../server/utils/admin-route-access.ts'
import { getRequestPathname } from '../../server/utils/request-path.ts'
import { isSafeBackupFilename } from '../../server/utils/backup-filename.ts'
import {
  assertCanRestoreRoleTemplates,
  assertCanRestoreUserRecord
} from '../../server/utils/backup-restore-policy.ts'

type RestoreKind = 'restore' | 'restore-chunk'

function restoreRuntime(kind: RestoreKind, codes: string[], record: Record<string, unknown>, mode: 'merge' | 'replace' = 'merge') {
  const settings: Record<string, any> = {
    id: 1,
    siteTitle: '当前站点',
    organizationLabelZh: '学院',
    organizationLabelEn: 'Department'
  }
  const patches: Record<string, any>[] = []
  const select = () => ({ from: () => ({ limit: async () => [{ ...settings }] }) })
  const update = () => ({ set: (patch: Record<string, any>) => ({ where: async () => {
    patches.push(patch)
    Object.assign(settings, patch)
  } }) })
  const tx = {
    select,
    update,
    query: { systemSettings: { findFirst: async () => ({ ...settings }) } }
  }
  const db = {
    select,
    update,
    transaction: async (work: (transaction: typeof tx) => Promise<unknown>) => work(tx)
  }
  const source = readFileSync(new URL(`../../server/api/admin/backup/${kind}.post.ts`, import.meta.url), 'utf8')
  const body = kind === 'restore'
    ? {}
    : { tableName: 'systemSettings', records: [record], mode }
  const event = {
    path: `/api/admin/backup/${kind}`,
    method: 'POST',
    body,
    node: { req: { headers: { 'content-type': 'multipart/form-data' } } },
    context: { user: { perms: permissions.resolveEffectivePermissions({ role: 'ADMIN', permissions: codes }) } }
  }
  const dependencies: Record<string, unknown> = {
    console: { log() {}, warn() {}, error() {} },
    ...permissions,
    ...organizationLabels,
    db,
    systemSettings: { id: 'id' },
    eq: () => null,
    createApiError,
    SERVER_ERROR_CODES,
    requireAdminRouteAccess,
    getRequestPathname,
    isSafeBackupFilename,
    assertCanRestoreRoleTemplates,
    assertCanRestoreUserRecord,
    normalizeScheduleVisibilitySettings: (value: Record<string, unknown>) => value,
    omitMaskedSystemSettingsSecrets,
    defineEventHandler: (fn: any) => fn,
    readBody: async () => body,
    readMultipartFormData: async () => [{
      name: 'file',
      data: Buffer.from(JSON.stringify({
        metadata: { version: '1', timestamp: '2026-01-01', creator: 'test', totalRecords: 1 },
        data: { systemSettings: [{ id: 1, ...record }] }
      }))
    }],
    SmtpService: { getInstance: () => ({ initializeSmtpConfig: async () => true }) },
    smtpStub: { getInstance: () => ({ initializeSmtpConfig: async () => true }) },
    syncAllSequences: async () => {},
    recordAdminAudit: async () => {},
    quarantineStorageForRestore: async () => {},
    restoreStorageRecord: async () => {},
    storageClearOrder: []
  }
  const executable = stripTypeScriptTypes(source)
    .replace(/^import[\s\S]*?from\s*['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace('export default defineEventHandler', 'return defineEventHandler')
    .replace("await import('~~/server/services/smtpService')", '({ SmtpService: smtpStub })')
  const route = new Function(...Object.keys(dependencies), executable)(...Object.values(dependencies))
  return { route, event, settings, patches }
}

for (const kind of ['restore', 'restore-chunk'] as const) {
  test(`${kind} 仅超级管理员可恢复组织显示名称并校验备份值`, async () => {
    const allowed = restoreRuntime(kind, ['*'], {
      siteTitle: '恢复的站点',
      organizationLabelZh: '  部门  ',
      organizationLabelEn: ' Student Class '
    })
    const response = await allowed.route(allowed.event)
    assert.equal(response.success, true)
    assert.deepEqual(response.details ? response.details.errors : response.stats.errors, response.details ? [] : 0)
    assert.equal(allowed.settings.organizationLabelZh, '部门')
    assert.equal(allowed.settings.organizationLabelEn, 'Student Class')
    assert.equal(allowed.settings.siteTitle, '恢复的站点')

    const denied = restoreRuntime(kind, ['backup:restore'], {
      organizationLabelZh: '班级',
      organizationLabelEn: 'Class'
    })
    const deniedResponse = await denied.route(denied.event)
    assert.equal(deniedResponse.success, true)
    assert.deepEqual(deniedResponse.details ? deniedResponse.details.errors : deniedResponse.stats.errors, deniedResponse.details ? [] : 0)
    assert.equal(denied.settings.organizationLabelZh, '学院')
    assert.equal(denied.settings.organizationLabelEn, 'Department')
    assert.equal(Object.hasOwn(denied.patches[0]!, 'organizationLabelZh'), false)
    assert.equal(Object.hasOwn(denied.patches[0]!, 'organizationLabelEn'), false)
  })

  test(`${kind} 跳过非法组织名称，旧备份缺字段时保留当前值`, async () => {
    const invalid = restoreRuntime(kind, ['*'], {
      organizationLabelZh: '<script>',
      organizationLabelEn: 'Student Class'
    })
    const invalidResponse = await invalid.route(invalid.event)
    assert.equal(invalidResponse.success, true)
    assert.deepEqual(invalidResponse.details ? invalidResponse.details.errors : invalidResponse.stats.errors, invalidResponse.details ? [] : 0)
    assert.equal(invalid.settings.organizationLabelZh, '学院')
    assert.equal(invalid.settings.organizationLabelEn, 'Student Class')

    for (const mode of ['merge', 'replace'] as const) {
      const legacy = restoreRuntime(kind, ['*'], { siteTitle: '旧备份' }, mode)
      const legacyResponse = await legacy.route(legacy.event)
      assert.equal(legacyResponse.success, true)
      assert.deepEqual(legacyResponse.details ? legacyResponse.details.errors : legacyResponse.stats.errors, legacyResponse.details ? [] : 0)
      assert.equal(legacy.settings.organizationLabelZh, '学院')
      assert.equal(legacy.settings.organizationLabelEn, 'Department')
      assert.equal(legacy.settings.siteTitle, '旧备份')
    }
  })
}
