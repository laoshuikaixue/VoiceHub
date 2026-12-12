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

test('存储端点按实际方法与业务权限开放，签发用 songs:write、维护用 storage:*', () => {
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/song-audio/uploads', 'POST'), {
    all: ['priv:admin-console'], any: ['songs:write'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/song-audio/uploads/42', 'GET'), {
    all: ['priv:admin-console'], any: ['songs:write'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/song-audio/uploads/42/complete', 'POST'), {
    all: ['priv:admin-console'], any: ['songs:write'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/song-cover/uploads', 'POST'), {
    all: ['priv:admin-console'], any: ['songs:write'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/song-cover/uploads/42/complete', 'POST'), {
    all: ['priv:admin-console'], any: ['songs:write'], deny: false, fallback: false
  })
  assert.equal(resolveAdminRouteGuard('/api/admin/storage/song-cover/uploads', 'PUT')?.fallback, true)
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/site-image/uploads', 'POST'), {
    all: ['priv:admin-console'], any: ['system-settings:write'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/site-image/uploads/42', 'DELETE'), {
    all: ['priv:admin-console'], any: ['system-settings:write'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/site-image/uploads/42/complete', 'POST'), {
    all: ['priv:admin-console'], any: ['system-settings:write'], deny: false, fallback: false
  })
  assert.equal(resolveAdminRouteGuard('/api/admin/storage/site-image/uploads', 'PUT')?.fallback, true)
  assert.equal(resolveAdminRouteGuard('/api/admin/storage/song-audio/uploads', 'PUT')?.fallback, true)
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/cleanup', 'GET'), {
    all: ['priv:admin-console'], any: ['storage:read'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/cleanup/drain', 'POST'), {
    all: ['priv:admin-console'], any: ['storage:write'], deny: false, fallback: false
  })
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/cleanup/requeue', 'POST'), {
    all: ['priv:admin-console'], any: ['storage:write'], deny: false, fallback: false
  })
  assert.equal(resolveAdminRouteGuard('/api/admin/storage/cleanup/requeue', 'GET')?.fallback, true)
  assert.equal(resolveAdminRouteGuard('/api/admin/storage/presign', 'DELETE')?.fallback, true)
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/storage/test', 'POST'), {
    all: ['priv:admin-console'], any: ['storage:write'], deny: false, fallback: false
  })
})

test('权限码、读取依赖与后台页面登记完整', () => {
  assert.ok(ADMIN_PERMISSION_CODES.includes('storage:read'))
  assert.ok(ADMIN_PERMISSION_CODES.includes('storage:write'))
  // 写权限隐含读权限（映射为 读取码 → 隐含该读取的操作码）
  assert.ok(PERMISSION_READ_DEPENDENCIES['storage:read'].includes('storage:write'))
  assert.ok(ADMIN_PAGE_CAPABILITIES.storage.includes('storage:read'))
})

test('五个读接口都按存储配置生成播放地址与续签信息', () => {
  for (const path of READ_ENDPOINTS) {
    const source = read(path)
    assert.match(source, /songStoragePlayback\(/, path)
    assert.match(source, /storageKey/, path)
  }
})

test('写接口只接受完成校验的文件 ID，删除链路改为登记持久化清理', () => {
  const add = read('../../server/api/songs/add.post.ts')
  const update = read('../../server/api/songs/[id]/update.put.ts')
  const importSource = read('../../server/api/songs/import.post.ts')
  const remove = read('../../server/api/admin/songs/delete.post.ts')
  assert.match(add, /storageFileId/)
  assert.doesNotMatch(add, /assertStorageKeyInPrefix/)
  assert.match(update, /bindSongStorageFile/)
  assert.doesNotMatch(update, /assertStorageKeyInPrefix/)
  assert.match(importSource, /storageKey: null/)
  // 删除歌曲的四条路径同时释放音频与未共用的站内封面
  for (const path of ['../../server/api/admin/songs/delete.post.ts', '../../server/api/admin/songs/reject.post.ts',
    '../../server/api/admin/songs/batch-reject.post.ts', '../../server/api/songs/withdraw.post.ts']) {
    const source = read(path)
    assert.match(source, /releaseDeletedSongStorage\(tx, /, path)
    assert.ok(source.indexOf('releaseDeletedSongStorage(tx') < source.indexOf('tx.delete(songs)'), path)
  }
  assert.match(update, /releaseStorageCover\(tx, lockedSong\.cover, \[songId\]\)/)
  assert.doesNotMatch(remove, /deleteSongStorageObjectIfUnreferenced/)
  // 管理端重播申请响应不得回传存储对象 key
  const replay = read('../../server/api/admin/replay-requests/index.get.ts')
  assert.match(replay, /storageKey: undefined/)
  const presign = read('../../server/api/admin/storage/presign.post.ts')
  assert.match(presign, /createStorageUpload\(event, 'song-audio'/)
  assert.doesNotMatch(presign, /buildPresignUploadPayload/)
  // 内嵌封面只接受本站已校验的图片文件
  assert.match(add, /assertStorageCoverFile/)
  assert.match(update, /assertStorageCoverFile/)
  const content = read('../../server/api/storage/files/[fileId]/content.get.ts')
  assert.match(content, /\['song-cover', 'site-image'\]\.includes\(file\.purpose\)/)
  assert.match(content, /sendRedirect/)
  // 恢复按原用途写回，封面与站点图片记录不能被丢弃
  const backup = read('../../server/utils/storage/file-backup.ts')
  assert.match(backup, /\['song-audio', 'song-cover', 'site-image'\]\.includes\(record\.purpose\)/)
  assert.match(backup, /purpose: record\.purpose/)
  assert.match(backup, /hasRunningCleanupJob/)
  // 封面引用只在任务对象是当前成品 key 时判定，避免临时对象被永久保留
  const cleanup = read('../../server/utils/storage/file-cleanup.ts')
  assert.match(cleanup, /shouldCheckCoverReference\(currentObject, job\.fileId\)/)
  assert.match(cleanup, /requeueHeldStorageCleanup/)
  assert.match(read('../../server/api/admin/storage/cleanup/requeue.post.ts'), /requeueHeldStorageCleanup/)
})

test('系统设置保存时校验存储配置，密钥只返回掩码', () => {
  const settingsPost = read('../../server/api/admin/system-settings/index.post.ts')
  const secretMask = read('../../server/api/admin/system-settings/secretMask.ts')
  assert.match(settingsPost, /collectStorageConfigErrors/)
  assert.match(settingsPost, /storageSecretKey !== SECRET_FIELD_MASK/)
  assert.match(settingsPost, /assertSafeOutboundUrl/)
  assert.match(secretMask, /storageSecretKey/)
})

test('备份恢复白名单包含存储配置与歌曲 storageKey', () => {
  for (const path of [
    '../../server/api/admin/backup/restore.post.ts',
    '../../server/api/admin/backup/restore-chunk.post.ts'
  ]) {
    const source = read(path)
    assert.match(source, /storageSecretKey/, path)
    assert.match(source, /'storageKey'/, path)
  }
})

test('迁移文件与存储端点接线存在', () => {
  // 迁移由 drizzle-kit 自动生成，时间戳随生成时刻变化，按文件名后缀查找
  const migrationDir = new URL('../../app/drizzle/migrations/', import.meta.url)
  const migrations = readdirSync(migrationDir).filter((name) => name.endsWith('.sql'))
  const migrationName = migrations.find((name) => name.includes('generic_file_storage'))
  assert.ok(migrationName, '缺少 generic_file_storage 迁移文件')
  assert.equal(migrations.filter((name) => name.includes('song_storage')).length, 0, '旧迁移文件应已移除')
  const migration = readFileSync(new URL(migrationName as string, migrationDir), 'utf8')
  assert.match(migration, /storageKey/)
  assert.match(migration, /storagePresignPutExpiresSeconds/)
  assert.match(migration, /CREATE TABLE "StorageFile"/)
  assert.match(migration, /CREATE TABLE "StorageFileReference"/)
  assert.match(migration, /CREATE TABLE "StorageCleanupJob"/)
  const upload = read('../../server/api/admin/storage/song-audio/uploads/index.post.ts')
  assert.match(upload, /createStorageUpload/)
  const complete = read('../../server/api/admin/storage/song-audio/uploads/[fileId]/complete.post.ts')
  assert.match(complete, /completeStorageUpload/)
  const testEndpoint = read('../../server/api/admin/storage/test.post.ts')
  assert.match(testEndpoint, /runStorageSelfCheck/)
  assert.match(testEndpoint, /assertSafeOutboundUrl/)
})
