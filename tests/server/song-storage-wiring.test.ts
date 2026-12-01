import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  ADMIN_PAGE_CAPABILITIES,
  ADMIN_PERMISSION_CODES,
  PERMISSION_READ_DEPENDENCIES
} from '../../app/utils/admin-permissions.ts'
import { resolveAdminRouteGuard } from '../../server/utils/admin-permission-routes.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

const READ_ENDPOINTS = [
  '../../server/api/songs/index.get.ts',
  '../../server/api/songs/public.get.ts',
  '../../server/api/open/songs.get.ts',
  '../../server/api/admin/replay-requests/index.get.ts',
  '../../server/api/admin/schedule/full.get.ts'
]

test('存储端点只对对应业务权限开放，presign 用 songs:write、自检用 storage:write', () => {
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/presign', 'POST'), {
    all: ['priv:admin-console'],
    any: ['songs:write'],
    deny: false,
    fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/test', 'POST'), {
    all: ['priv:admin-console'],
    any: ['storage:write'],
    deny: false,
    fallback: false
  })
  assert.equal(resolveAdminRouteGuard('/api/admin/storage/presign', 'GET')?.fallback, true)
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/config', 'GET'), {
    all: ['priv:admin-console'],
    any: ['songs:write'],
    deny: false,
    fallback: false
  })
})

test('权限码、读取依赖与后台页面登记完整', () => {
  assert.ok(ADMIN_PERMISSION_CODES.includes('storage:read'))
  assert.ok(ADMIN_PERMISSION_CODES.includes('storage:write'))
  // 写权限隐含读权限（映射为 读取码 → 隐含该读取的操作码）
  assert.ok(PERMISSION_READ_DEPENDENCIES['storage:read'].includes('storage:write'))
  assert.ok(ADMIN_PAGE_CAPABILITIES.storage.includes('storage:read'))
})

test('五个读接口都按存储配置动态生成播放地址', () => {
  for (const path of READ_ENDPOINTS) {
    const source = read(path)
    assert.match(source, /resolveSongPlayUrl\(/, path)
    assert.match(source, /storageKey/, path)
  }
})

test('写接口保存 storageKey，删除歌曲时清理存储对象', () => {
  const add = read('../../server/api/songs/add.post.ts')
  const update = read('../../server/api/songs/[id]/update.put.ts')
  const importSource = read('../../server/api/songs/import.post.ts')
  const remove = read('../../server/api/admin/songs/delete.post.ts')
  assert.match(add, /isValidStorageKey/)
  assert.match(add, /storageKey: nextStorageKey \|\| null/)
  assert.match(update, /isValidStorageKey/)
  assert.match(update, /updateData\.storageKey = nextStorageKey \|\| null/)
  // 外部导入不信任 storageKey（对象不受本部署控制），统一置空
  assert.match(importSource, /storageKey: null/)
  assert.match(remove, /deleteSongStorageObjectIfUnreferenced/)
  // 管理端重播申请响应不得回传存储对象 key
  const replay = read('../../server/api/admin/replay-requests/index.get.ts')
  assert.match(replay, /storageKey: undefined/)
})

test('系统设置保存时校验存储配置，密钥只返回掩码', () => {
  const settingsPost = read('../../server/api/admin/system-settings/index.post.ts')
  const secretMask = read('../../server/api/admin/system-settings/secretMask.ts')
  assert.match(settingsPost, /validateStorageConfig/)
  assert.match(settingsPost, /songStorageSecretKey !== SECRET_FIELD_MASK/)
  assert.match(settingsPost, /assertSafeOutboundUrl/)
  assert.match(secretMask, /songStorageSecretKey/)
})

test('备份恢复白名单包含存储配置与歌曲 storageKey', () => {
  for (const path of [
    '../../server/api/admin/backup/restore.post.ts',
    '../../server/api/admin/backup/restore-chunk.post.ts'
  ]) {
    const source = read(path)
    assert.match(source, /songStorageSecretKey/, path)
    assert.match(source, /'storageKey'/, path)
  }
})

test('迁移文件与存储端点接线存在', () => {
  // 迁移由 drizzle-kit 自动生成，时间戳随生成时刻变化，按文件名后缀查找
  const migrationDir = new URL('../../app/drizzle/migrations/', import.meta.url)
  const migrationName = readdirSync(migrationDir).find((name) => name.includes('song_storage') && name.endsWith('.sql'))
  assert.ok(migrationName, '缺少 song_storage 迁移文件')
  const migration = readFileSync(new URL(migrationName as string, migrationDir), 'utf8')
  assert.match(migration, /storageKey/)
  assert.match(migration, /songStoragePresignPutExpiresSeconds/)
  const presign = read('../../server/api/admin/storage/presign.post.ts')
  assert.match(presign, /buildPresignUploadPayload/)
  assert.match(presign, /StorageConfigError/)
  const testEndpoint = read('../../server/api/admin/storage/test.post.ts')
  assert.match(testEndpoint, /runStorageSelfCheck/)
  assert.match(testEndpoint, /assertSafeOutboundUrl/)
})
