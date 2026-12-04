import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SONG_STORAGE_ALLOWED_EXTENSIONS_DEFAULT,
  assertStorageKeyInPrefix,
  buildPresignUploadPayload,
  getStorageAudioContentType,
  isStorageKeyInPrefix,
  mapSongStorageSettings,
  resolveSongPlayUrl,
  sanitizeRestoredStorageKey
} from '../../server/utils/storage/song-storage.ts'
import { StorageConfigError } from '../../server/utils/storage/provider.ts'
import { STORAGE_TEST_TARGET_FIELDS, resolveStorageTestConfig } from '../../server/utils/storage/test-config.ts'
import { AUDIO_UPLOAD_MIME_TYPES, AUDIO_UPLOAD_ALLOWED_EXTENSIONS_DEFAULT } from '../../app/utils/audio-upload.ts'
import { SERVER_ERROR_CODES } from '../../server/config/constants.ts'
import { serverErrors as zhServerErrors } from '../../app/utils/locale/zh-CN.ts'
import { serverErrors as enServerErrors } from '../../app/utils/locale/en-US.ts'
import type { StorageConfig } from '../../server/utils/storage/types.ts'

const now = new Date('2026-12-01T04:00:00Z')
const SECRET_MASK = '••••••••••••••••'

function config(overrides: Partial<StorageConfig> = {}): StorageConfig {
  return {
    provider: 'custom-s3',
    accessMode: 'private',
    accountId: null,
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'voicehub',
    accessKey: 'ak',
    secretKey: 'sk',
    publicBaseUrl: null,
    pathPrefix: 'songs',
    ...overrides
  }
}

const runtime = mapSongStorageSettings({
  storageProvider: 'custom-s3',
  storageBucket: 'voicehub',
  storageEndpoint: 'https://s3.example.com',
  storageRegion: 'us-east-1',
  storageAccessKey: 'ak',
  storageSecretKey: 'sk'
})

test('storageKey 必须落在当前路径前缀下', () => {
  assert.equal(isStorageKeyInPrefix(config(), 'songs/20261201/a.mp3'), true)
  assert.equal(isStorageKeyInPrefix(config(), 'songs/a.mp3'), true)
  assert.equal(isStorageKeyInPrefix(config(), 'other/20261201/a.mp3'), false)
  assert.equal(isStorageKeyInPrefix(config(), 'songs/../secret.mp3'), false)
  assert.equal(isStorageKeyInPrefix(config(), '/songs/a.mp3'), false)
  assert.equal(isStorageKeyInPrefix(config({ pathPrefix: 'media' }), 'media/a.mp3'), true)
})

test('越权 key 被拒绝并带业务错误码', () => {
  assert.throws(
    () => assertStorageKeyInPrefix(config(), 'other/a.mp3'),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'COMMON_INVALID_PARAMS'
  )
  assert.equal(assertStorageKeyInPrefix(config(), 'songs/a.mp3'), 'songs/a.mp3')
})

test('恢复的 storageKey 只接受合法 key，非法值置空', () => {
  assert.equal(sanitizeRestoredStorageKey('songs/20261201/a.mp3'), 'songs/20261201/a.mp3')
  assert.equal(sanitizeRestoredStorageKey('songs/../etc/passwd'), null)
  assert.equal(sanitizeRestoredStorageKey('/abs/path.mp3'), null)
  assert.equal(sanitizeRestoredStorageKey(''), null)
  assert.equal(sanitizeRestoredStorageKey(null), null)
})

test('非法或越出当前前缀的 storageKey 不生成播放地址', () => {
  const publicConfig = config({ accessMode: 'public', publicBaseUrl: 'https://cdn.example.com' })
  assert.equal(resolveSongPlayUrl({ storageKey: 'songs/../secret.mp3' }, publicConfig, { now }), null)
  assert.equal(resolveSongPlayUrl({ storageKey: '@bad/key.mp3' }, config(), { now }), null)
  // 格式合法但不在当前 pathPrefix 下的 key 也不签名/直链，避免同桶其它对象被匿名访问
  assert.equal(resolveSongPlayUrl({ storageKey: 'other/a.mp3' }, publicConfig, { now }), null)
  assert.equal(resolveSongPlayUrl({ storageKey: 'media/a.mp3' }, config({ pathPrefix: 'songs' }), { now }), null)
})

test('上传内容类型由扩展名固定，服务端与前端 MIME 表一致', () => {
  for (const extension of SONG_STORAGE_ALLOWED_EXTENSIONS_DEFAULT.split(',')) {
    assert.equal(getStorageAudioContentType(extension), AUDIO_UPLOAD_MIME_TYPES[extension], extension)
  }
  assert.deepEqual([...AUDIO_UPLOAD_ALLOWED_EXTENSIONS_DEFAULT].sort(), SONG_STORAGE_ALLOWED_EXTENSIONS_DEFAULT.split(',').sort())
  assert.equal(getStorageAudioContentType('exe'), null)
})

test('预签名载荷拒绝非音频扩展名与超限文件', () => {
  assert.throws(
    () => buildPresignUploadPayload(runtime, { fileName: 'a.exe', fileSize: 1024, now }),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'SONG_STORAGE_TYPE_NOT_ALLOWED'
  )
  assert.throws(
    () => buildPresignUploadPayload(runtime, { fileName: 'a.mp3', fileSize: 101 * 1024 * 1024, now }),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'SONG_STORAGE_FILE_TOO_LARGE'
  )
  assert.throws(
    () => buildPresignUploadPayload(runtime, { fileName: 'a.mp3', fileSize: 0, now }),
    (error: unknown) => error instanceof StorageConfigError
  )
})

test('预签名载荷生成前缀内 key 与固定 Content-Type', () => {
  const payload = buildPresignUploadPayload(runtime, { fileName: 'Song.MP3', fileSize: 1024 * 1024, now })
  assert.match(payload.key, /^songs\/20261201\/[0-9a-f-]{36}\.mp3$/)
  assert.equal(payload.method, 'PUT')
  assert.equal(payload.contentType, 'audio/mpeg')
  assert.equal(payload.expiresIn, 900)
  assert.equal(payload.headers['Content-Type'], 'audio/mpeg')
  assert.ok(payload.url.includes('X-Amz-Signature='))
  assert.ok(payload.url.includes('content-type'))
})

test('自检复用已保存密钥时目标字段必须一致', () => {
  const saved = config({ publicBaseUrl: 'https://cdn.example.com' })
  const overrides = {
    provider: 'custom-s3' as const,
    accessMode: 'private' as const,
    accountId: null,
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'voicehub',
    accessKey: 'ak',
    publicBaseUrl: 'https://cdn.example.com',
    pathPrefix: 'songs'
  }
  assert.deepEqual(resolveStorageTestConfig(saved, overrides, '', SECRET_MASK), saved)
  // 提交掩码同样视为复用已保存密钥
  assert.equal(resolveStorageTestConfig(saved, overrides, SECRET_MASK, SECRET_MASK).secretKey, 'sk')
  assert.throws(
    () => resolveStorageTestConfig(saved, { ...overrides, endpoint: 'https://evil.example.com' }, '', SECRET_MASK),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'STORAGE_TEST_TARGET_MISMATCH'
  )
  assert.throws(
    () => resolveStorageTestConfig(saved, { ...overrides, accessKey: 'other-ak' }, '', SECRET_MASK),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'STORAGE_TEST_TARGET_MISMATCH'
  )
})

test('未保存配置时提交新密钥可直接自检', () => {
  const merged = resolveStorageTestConfig(
    null,
    { provider: 'custom-s3', accessMode: 'private', endpoint: 'https://s3.example.com', bucket: 'voicehub', accessKey: 'new-ak', region: 'us-east-1', pathPrefix: 'songs' },
    'new-sk',
    SECRET_MASK
  )
  assert.equal(merged.secretKey, 'new-sk')
  assert.equal(merged.accessKey, 'new-ak')
  assert.throws(
    () => resolveStorageTestConfig(null, { provider: 'custom-s3' }, '', SECRET_MASK),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'SONG_STORAGE_NOT_CONFIGURED'
  )
  // 具体原因必须保留错误码，客户端才能展示具体文案
  assert.throws(
    () => resolveStorageTestConfig(null, { provider: 'custom-s3', accessMode: 'private', endpoint: 'https://s3.example.com',
      bucket: 'VoiceHub', accessKey: 'ak', region: 'us-east-1', pathPrefix: 'songs' }, 'sk', SECRET_MASK),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'STORAGE_BUCKET_INVALID'
  )
})

test('新增错误码在常量与中英词典三处同步', () => {
  const codes = [
    'SONG_STORAGE_NOT_CONFIGURED',
    'SONG_STORAGE_FILE_TOO_LARGE',
    'SONG_STORAGE_TYPE_NOT_ALLOWED',
    'SONG_STORAGE_PROVIDER_UNSUPPORTED',
    'STORAGE_PLAYBACK_UNAVAILABLE',
    'STORAGE_PLAYBACK_CHANGED',
    'STORAGE_PROVIDER_MISSING',
    'STORAGE_ACCESS_MODE_INVALID',
    'STORAGE_BUCKET_INVALID',
    'STORAGE_ENDPOINT_INVALID',
    'STORAGE_ENDPOINT_CREDENTIALS',
    'STORAGE_TEST_TARGET_MISMATCH'
  ] as const
  for (const code of codes) {
    assert.equal(SERVER_ERROR_CODES[code], code)
    assert.ok((zhServerErrors as Record<string, unknown>)[code], `zh-CN 缺少 ${code}`)
    assert.ok((enServerErrors as Record<string, unknown>)[code], `en-US 缺少 ${code}`)
  }
})

test('目标字段清单覆盖凭据归属相关字段', () => {
  for (const field of ['provider', 'accessMode', 'accountId', 'endpoint', 'region', 'bucket', 'accessKey', 'publicBaseUrl']) {
    assert.ok((STORAGE_TEST_TARGET_FIELDS as readonly string[]).includes(field), field)
  }
})
