import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import { ORGANIZATION_LABEL_FIELDS } from '../../app/utils/organization-labels.ts'
import { parseEsaCaptchaScenes } from '../../app/utils/esaCaptcha.ts'
import { getAggregateOAuthLoginTypesOrDefault } from '../../server/utils/oauth-providers.ts'
import * as orm from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import * as schema from '../../app/drizzle/schema.ts'
import * as constants from '../../server/config/constants.ts'
import * as songStorage from '../../server/utils/storage/song-storage.ts'
import * as filePolicy from '../../server/utils/storage/file-policy.ts'
import { collectStorageConfigErrors } from '../../server/utils/storage/provider.ts'
import * as covers from '../../app/utils/storage-cover.ts'
import { hasAdminPermission } from '../../app/utils/admin-permissions.ts'
import { findSuperAdminOnlySettingFields } from '../../app/utils/settingsPermissions.ts'
import {
  classifyCleanupError,
  cleanupHoldReason,
  cleanupHttpError,
  cleanupJobMustHold,
  cleanupRetryDelayMs,
  heldJobRequeueable,
  shouldCheckCoverReference,
  storageCoverReleasable
} from '../../server/utils/storage/cleanup-policy.ts'

const base = { safe: true, legacyReference: false, coverReference: false, siteImageReference: false, reference: false, currentObject: false, fileStatus: 'ready' }

test('历史临时对象不受成品引用影响，绑定封面后仍可清理', () => {
  // 封面完成后 objectKey 变为成品 key，临时对象的清理任务不应被封面引用永久保留
  assert.equal(shouldCheckCoverReference(false, 'file-id'), false)
  assert.equal(shouldCheckCoverReference(true, 'file-id'), true)
  assert.equal(shouldCheckCoverReference(true, null), false)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: false, coverReference: false, reference: true }), false)
})

test('当前成品对象被封面或业务引用时必须保留', () => {
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, coverReference: true }), true)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, reference: true }), true)
  assert.equal(cleanupHoldReason({ ...base, currentObject: true, siteImageReference: true, fileStatus: 'delete-pending' }), 'held_reference')
  // 未进入删除流程的成品对象不能被清理
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, fileStatus: 'ready' }), true)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, fileStatus: 'delete-pending' }), false)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, fileStatus: 'deleting' }), false)
})

test('目标不安全或历史 storageKey 仍被引用时保留，不因是否成品 key 变化', () => {
  assert.equal(cleanupJobMustHold({ ...base, safe: false }), true)
  assert.equal(cleanupJobMustHold({ ...base, legacyReference: true }), true)
  assert.equal(cleanupJobMustHold({ ...base, legacyReference: true, currentObject: true, fileStatus: 'delete-pending' }), true)
  assert.equal(cleanupHoldReason({ ...base, safe: false }), 'held_target')
  assert.equal(cleanupHoldReason({ ...base, legacyReference: true }), 'held_reference')
  assert.equal(cleanupHoldReason({ ...base, currentObject: true, fileStatus: 'delete-pending' }), null)
})

test('删除失败按原因分类，404 视为已删除', () => {
  assert.equal(cleanupHttpError(204), null)
  assert.equal(cleanupHttpError(404), null)
  assert.equal(cleanupHttpError(403), 'http_403')
  assert.equal(cleanupHttpError(500), 'http_500')
  assert.equal(classifyCleanupError(new DOMException('timeout', 'TimeoutError')), 'timeout')
  assert.equal(classifyCleanupError(Object.assign(new Error('aborted'), { name: 'AbortError', cause: new DOMException('t', 'TimeoutError') })), 'timeout')
  assert.equal(classifyCleanupError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })), 'network')
  assert.equal(classifyCleanupError(Object.assign(new Error('redirect'), { code: 'OUTBOUND_REDIRECT' })), 'redirect')
  assert.equal(classifyCleanupError(Object.assign(new Error('blocked'), { statusCode: 400 })), 'blocked')
  assert.equal(classifyCleanupError(new Error('other')), 'unknown')
})

test('重试间隔倍增并封顶 1 小时', () => {
  assert.equal(cleanupRetryDelayMs(0), 30_000)
  assert.equal(cleanupRetryDelayMs(3), 240_000)
  assert.equal(cleanupRetryDelayMs(20), 3600_000)
})

test('删除或更换封面后，仅未共用且已完成的站内封面立即释放', () => {
  const cover = { purpose: 'song-cover', legacy: false, status: 'ready' }
  assert.equal(storageCoverReleasable(cover, false), true)
  assert.equal(storageCoverReleasable(cover, true), false)
  assert.equal(storageCoverReleasable({ ...cover, legacy: true }, false), false)
  assert.equal(storageCoverReleasable({ ...cover, purpose: 'song-audio' }, false), false)
  assert.equal(storageCoverReleasable({ ...cover, status: 'delete-pending' }, false), false)
  assert.equal(storageCoverReleasable(null, false), false)
})

test('重新排队只接受未被标记为历史保留的文件', () => {
  assert.equal(heldJobRequeueable({ legacy: false }), true)
  assert.equal(heldJobRequeueable({ legacy: true }), false)
  assert.equal(heldJobRequeueable(null), false)
  assert.equal(heldJobRequeueable(undefined), false)
})

const dialect = new PgDialect()
const now = new Date('2026-12-21T00:00:00Z')
const imageId = '12345678-1234-4234-8234-123456789abc'
const otherId = '12345678-1234-4234-8234-123456789def'
const imageUrl = covers.storageCoverUrl(imageId)
const otherUrl = covers.storageCoverUrl(otherId)
const storageSettings = { storageEnabled: true, storageProvider: 'custom-s3', storageAccessMode: 'private',
  storageEndpoint: 'https://s3.example.com', storageBucket: 'voicehub', storageAccessKey: 'test', storageSecretKey: 'test' }
const uploadedImage = { id: imageId, ownerId: 7, purpose: 'site-image', legacy: false, status: 'ready',
  objectKey: `songs/site-image/${imageId}/final.png`, expiresAt: new Date(now.getTime() + 1000),
  targetHash: filePolicy.storageTargetHash(songStorage.mapSongStorageSettings(storageSettings).config) }
const readSource = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const executable = (source: string) => stripTypeScriptTypes(source.replace(/^import[\s\S]*?from ['"][^'"]+['"]\r?$/gm, ''))
  .replace(/^export default /gm, 'return ').replace(/^export /gm, '')
const apiError = (statusCode: number, code: string, message: string) => Object.assign(new Error(message), { statusCode, data: { code } })
const storeDeps = { ...orm, ...schema, ...songStorage, ...filePolicy, ...covers, collectStorageConfigErrors,
  randomUUID, codes: constants.SERVER_ERROR_CODES, limits: constants.STORAGE_UPLOAD_LIMITS,
  createApiError: apiError, getServerDate: () => now, storageCoverReleasable }
const store = new Function(...Object.keys(storeDeps), `${executable(readSource('server/utils/storage/file-store.ts'))}\nreturn {
  SITE_IMAGE_SETTING_FIELDS, siteImageFileIds, siteImageReferenceExists, assertSiteImageFiles, releaseSiteImageFiles, lockStorage
}`)(...Object.values(storeDeps))

function mockTx(results: any[][]) {
  const selections = [...results]
  const writes: any[] = []
  const nextSelection = () => {
    assert.ok(selections.length, '数据库替身收到未预期的查询')
    return selections.shift()!
  }
  const tx = {
    select: () => {
      const query: any = { from: () => query, where: () => query,
        limit: () => ({ for: () => Promise.resolve(nextSelection()), then: (resolve: any) => resolve(nextSelection()) }) }
      return query
    },
    update: (table: any) => ({ set: (value: any) => ({ where: async () => writes.push({ table, value }) }) }),
    insert: (table: any) => ({ values: (value: any) => ({ onConflictDoUpdate: async () => writes.push({ table, value }) }) })
  }
  return { tx, writes, selections }
}

test('站点图片提取深浅两段并去重，外部 URL、Base64 和空值不成为存储引用', () => {
  assert.deepEqual([...store.siteImageFileIds({ siteLogoUrl: imageUrl, schoolLogoHomeUrl: ` ${imageUrl} || ${otherUrl} `,
    schoolLogoPrintUrl: imageUrl.toUpperCase() })], [imageId, otherId])
  assert.deepEqual([...store.siteImageFileIds({ siteLogoUrl: 'https://example.com/logo.png',
    schoolLogoHomeUrl: 'data:image/png;base64,AAA', schoolLogoPrintUrl: null })], [])
  assert.deepEqual([...store.siteImageFileIds({ schoolLogoHomeUrl: imageUrl })], [imageId])
})

test('站点引用 SQL 分别精确比较深浅两段，接受真实 Drizzle 列并参数化文件 ID', () => {
  const columnQuery = dialect.sqlToQuery(store.siteImageReferenceExists(schema.storageFiles.id))
  assert.match(columnQuery.sql, /split_part\(s\."schoolLogoHomeUrl", '\|\|', 1\)/)
  assert.match(columnQuery.sql, /split_part\(s\."schoolLogoHomeUrl", '\|\|', 2\)/)
  assert.match(columnQuery.sql, /"StorageFile"\."id"/)
  assert.doesNotMatch(columnQuery.sql, /LIKE|strpos/i)
  const idQuery = dialect.sqlToQuery(store.siteImageReferenceExists(imageId))
  assert.ok(!idQuery.sql.includes(imageId))
  assert.equal(idQuery.params.filter((value: any) => value === imageId).length, 4)
})

test('有效上传可绑定，正在清理、过期、他人、音频、历史或目标不符的文件拒绝绑定', async () => {
  const next = { ...storageSettings, siteLogoUrl: imageUrl }
  await store.assertSiteImageFiles(mockTx([[uploadedImage]]).tx, null, next, 7)
  for (const patch of [{ status: 'delete-pending' }, { status: 'deleting' }, { status: 'deleted' },
    { status: 'uploading' }, { expiresAt: now }, { ownerId: 8 }, { purpose: 'song-audio' }, { legacy: true },
    { objectKey: null }, { targetHash: 'wrong' }]) {
    await assert.rejects(store.assertSiteImageFiles(mockTx([[{ ...uploadedImage, ...patch }]]).tx, null, next, 7),
      (error: any) => error.data.code === 'STORAGE_FILE_INVALID')
  }
})

test('禁用或缺失存储可保存外部地址，已绑定图片可由其他管理员保留但不能引用已删除文件', async () => {
  await store.assertSiteImageFiles(mockTx([]).tx, null, { siteLogoUrl: 'https://example.com/logo.png' }, 7)
  await assert.rejects(store.assertSiteImageFiles(mockTx([[uploadedImage]]).tx, null, { siteLogoUrl: imageUrl }, 7),
    (error: any) => error.data.code === 'SONG_STORAGE_NOT_CONFIGURED')
  const before = { schoolLogoHomeUrl: `${imageUrl}||${otherUrl}` }
  await store.assertSiteImageFiles(mockTx([[{ ...uploadedImage, legacy: true, status: 'retained' }]]).tx,
    before, { siteLogoUrl: imageUrl, storageEnabled: false }, 8)
  await assert.rejects(store.assertSiteImageFiles(mockTx([[{ ...uploadedImage, status: 'deleting' }]]).tx,
    { siteLogoUrl: imageUrl }, { siteLogoUrl: imageUrl }, 7))
})

test('替换或清空旧图片只释放无引用的新文件，共用图片和恢复保留对象不清理', async () => {
  const mock = mockTx([[uploadedImage], [], [], []])
  await store.releaseSiteImageFiles(mock.tx, { schoolLogoHomeUrl: `${imageUrl}||${otherUrl}` }, { schoolLogoHomeUrl: otherUrl })
  assert.equal(mock.writes.length, 2)
  assert.equal(mock.writes[0].value.status, 'delete-pending')
  assert.equal(mock.writes[1].value.objectKey, uploadedImage.objectKey)
  assert.equal(mock.writes[1].value.kind, 'final')
  for (const rows of [[[uploadedImage], [{ id: 1 }], [], []], [[uploadedImage], [], [{ id: 1 }], []],
    [[uploadedImage], [], [], [{ id: 1 }]], [[{ ...uploadedImage, legacy: true, status: 'retained' }]]]) {
    const shared = mockTx(rows)
    await store.releaseSiteImageFiles(shared.tx, { siteLogoUrl: imageUrl }, { siteLogoUrl: '' })
    assert.equal(shared.writes.length, 0)
  }
  const moved = mockTx([])
  await store.releaseSiteImageFiles(moved.tx, { schoolLogoHomeUrl: `${imageUrl}||${otherUrl}` },
    { siteLogoUrl: imageUrl, schoolLogoPrintUrl: otherUrl })
  assert.equal(moved.writes.length, 0)
})

// 执行完整设置处理器，只隔离数据库、鉴权事务和不相关服务。
function settingsHandler(options: { file?: any; before?: any; revoke?: boolean } = {}) {
  let saved = options.before === null ? null : { id: 1, ...storageSettings, siteLogoUrl: '', ...options.before }
  const events: string[] = []
  let committed = false
  const tx: any = {
    execute: async () => { events.push('storage-lock') },
    select: () => {
      let table: any
      const query: any = {
        from: (value: any) => { table = value; return query }, where: () => query, limit: () => query,
        for: () => { events.push(table === schema.systemSettings ? 'settings-row-lock' : 'file-row-lock'); return query },
        then: (resolve: any) => resolve(table === schema.systemSettings ? saved ? [saved] : [] :
          table === schema.storageFiles ? [options.file || uploadedImage] : [])
      }
      return query
    },
    update: (table: any) => ({ set: (value: any) => ({ where: () => ({ returning: async () => {
      assert.equal(table, schema.systemSettings)
      events.push('settings-write')
      saved = { ...saved, ...value }
      return [saved]
    } }) }) }),
    insert: () => ({ values: (value: any) => ({ returning: async () => {
      events.push('settings-insert')
      saved = { id: 1, ...value }
      return [saved]
    } }) })
  }
  const deps = { ...orm, ...schema, ...constants, ...songStorage, ...store, hasAdminPermission,
    findSuperAdminOnlySettingFields, ORGANIZATION_LABEL_FIELDS, createError, parseEsaCaptchaScenes,
    getAggregateOAuthLoginTypesOrDefault, isAdminSettingsScope: () => false, isAstrbotBindingConfigChange: () => false,
    SYSTEM_SETTINGS_DEFAULTS: {}, defineEventHandler: (handler: any) => handler,
    readBody: async (event: any) => event.body, db: tx, createApiError: apiError,
    console: { error: () => {}, warn: () => {} },
    recordAdminAudit: async () => {}, maskSystemSettingsSecrets: (value: any) => value,
    stripSuperAdminOnlySettingFields: (value: any) => value,
    withPermissionTransaction: async (event: any, persist: any) => {
      events.push('permission-lock')
      if (options.revoke) event.context.user.perms = []
      const result = await persist(tx)
      committed = true
      return result
    }
  }
  const handler = new Function('deps', `with (deps) { ${executable(readSource('server/api/admin/system-settings/index.post.ts'))} }`)(deps)
  return { handler, events, saved: () => saved, committed: () => committed }
}
const settingsEvent = (body: any) => ({ body, context: { user: { id: 7, perms: ['*'] } } })

test('完整设置处理器在存储锁及配置行锁内绑定图片，未提交 storage 字段也走权限事务', async () => {
  const mock = settingsHandler()
  const result = await mock.handler(settingsEvent({ siteLogoUrl: imageUrl }))
  assert.equal(result.siteLogoUrl, imageUrl)
  assert.equal(mock.committed(), true)
  assert.deepEqual(mock.events, ['permission-lock', 'storage-lock', 'settings-row-lock', 'file-row-lock', 'settings-write'])
})

test('清理先取得文件或等待期间撤销敏感字段权限时，设置处理器拒绝写入', async () => {
  for (const options of [{ file: { ...uploadedImage, status: 'deleting' } }, { revoke: true }]) {
    const mock = settingsHandler(options)
    await assert.rejects(mock.handler(settingsEvent({ siteLogoUrl: imageUrl })),
      (error: any) => ['STORAGE_FILE_INVALID', 'COMMON_INSUFFICIENT_PERMISSION'].includes(error.data.code))
    assert.equal(mock.saved().siteLogoUrl, '')
    assert.equal(mock.committed(), false)
    assert.ok(!mock.events.includes('settings-write'))
  }
})

test('无存储配置时首次建行和已有配置均支持手动 URL 或 Base64，不查询存储文件', async () => {
  for (const before of [null, { storageEnabled: false }]) {
    const mock = settingsHandler({ before })
    const result = await mock.handler(settingsEvent({ siteLogoUrl: 'https://example.com/logo.png',
      schoolLogoHomeUrl: 'https://example.com/dark.png||https://example.com/light.png', schoolLogoPrintUrl: 'data:image/png;base64,AAA' }))
    assert.equal(result.siteLogoUrl, 'https://example.com/logo.png')
    assert.equal(result.schoolLogoPrintUrl, 'data:image/png;base64,AAA')
    assert.equal(mock.committed(), true)
    assert.ok(!mock.events.includes('file-row-lock'))
  }
})
