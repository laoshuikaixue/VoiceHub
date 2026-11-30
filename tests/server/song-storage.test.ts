import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SONG_STORAGE_PUT_EXPIRES_DEFAULT,
  SONG_STORAGE_SIGNED_TTL_DEFAULT,
  buildSongPublicUrl,
  buildSongStorageKey,
  isAllowedStorageExtension,
  isValidStorageKey,
  mapSongStorageSettings,
  normalizeStorageExtension,
  normalizeStoragePathPrefix,
  parseAllowedExtensions,
  resolveSongPlayUrl
} from '../../server/utils/storage/song-storage.ts'
import type { StorageConfig } from '../../server/utils/storage/types.ts'

const now = new Date('2026-11-30T10:20:30Z')

function config(overrides: Partial<StorageConfig> = {}): StorageConfig {
  return {
    provider: 'custom-s3',
    accessMode: 'public',
    accountId: null,
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'voicehub',
    accessKey: 'ak',
    secretKey: 'sk',
    publicBaseUrl: 'https://cdn.example.com/music',
    pathPrefix: 'songs',
    ...overrides
  }
}

test('路径前缀与扩展名归一化，非法值回退或拒绝', () => {
  assert.equal(normalizeStoragePathPrefix(''), 'songs')
  assert.equal(normalizeStoragePathPrefix('/media/songs/'), 'media/songs')
  assert.throws(() => normalizeStoragePathPrefix('../etc'), /不合法/)
  assert.equal(normalizeStorageExtension('MP3'), 'mp3')
  assert.equal(normalizeStorageExtension('.m4a'), 'm4a')
  assert.equal(normalizeStorageExtension('tar.gz'), null)
  assert.equal(isAllowedStorageExtension('FLAC', parseAllowedExtensions('mp3,flac')), true)
  assert.equal(isAllowedStorageExtension('exe', parseAllowedExtensions('mp3,flac')), false)
  assert.deepEqual(parseAllowedExtensions('MP3, mp3, m4a'), ['mp3', 'm4a'])
  assert.ok(parseAllowedExtensions('').includes('mp3'))
})

test('存储对象 key 逐段校验，拒绝越权路径', () => {
  assert.equal(isValidStorageKey('songs/20261130/abc.mp3'), true)
  assert.equal(isValidStorageKey('songs/../secret.mp3'), false)
  assert.equal(isValidStorageKey('/songs/a.mp3'), false)
  assert.equal(isValidStorageKey('songs//a.mp3'), false)
  assert.equal(isValidStorageKey('songs/中文.mp3'), false)
  assert.equal(isValidStorageKey(''), false)
  assert.equal(isValidStorageKey(null), false)
})

test('按前缀与日期生成 key，注入 ID 时结果稳定', () => {
  const key = buildSongStorageKey({ config: config(), extension: 'mp3', now, id: 'song-1' })
  assert.equal(key, 'songs/20261130/song-1.mp3')
  const generated = buildSongStorageKey({ config: config({ pathPrefix: 'media' }), extension: '.flac', now })
  assert.match(generated, /^media\/20261130\/[0-9a-f-]{36}\.flac$/)
})

test('SystemSettings 行映射默认值与取值范围', () => {
  const runtime = mapSongStorageSettings(null)
  assert.equal(runtime.config.provider, 'custom-s3')
  assert.equal(runtime.config.accessMode, 'public')
  assert.equal(runtime.config.pathPrefix, 'songs')
  assert.equal(runtime.maxFileSizeMb, 100)
  assert.deepEqual(runtime.allowedExtensions.slice(0, 3), ['mp3', 'm4a', 'flac'])
  assert.equal(runtime.presignPutExpiresSeconds, SONG_STORAGE_PUT_EXPIRES_DEFAULT)
  assert.equal(runtime.signedUrlTtlSeconds, SONG_STORAGE_SIGNED_TTL_DEFAULT)
  assert.equal(runtime.signedContentType, true)

  const clamped = mapSongStorageSettings({
    songStorageAccessMode: 'private',
    songStorageMaxFileSizeMb: 999999,
    songStoragePresignPutExpiresSeconds: 60,
    songStorageSignedUrlTtlSeconds: 99999999,
    songStorageSignedContentType: false,
    songStorageAllowedExtensions: 'mp3'
  })
  assert.equal(clamped.config.accessMode, 'private')
  assert.equal(clamped.maxFileSizeMb, 5120)
  assert.equal(clamped.presignPutExpiresSeconds, 300)
  assert.equal(clamped.signedUrlTtlSeconds, 604800)
  assert.equal(clamped.signedContentType, false)
  assert.deepEqual(clamped.allowedExtensions, ['mp3'])
})

test('公有模式生成直链，私有模式生成签名地址，直链优先', () => {
  const publicUrl = resolveSongPlayUrl({ storageKey: 'songs/20261130/a.mp3' }, config(), { now })
  assert.equal(publicUrl, 'https://cdn.example.com/music/songs/20261130/a.mp3')

  const signedUrl = resolveSongPlayUrl({ storageKey: 'songs/20261130/a.mp3' }, config({ accessMode: 'private' }), { now })
  assert.ok(signedUrl?.startsWith('https://s3.example.com/voicehub/songs/20261130/a.mp3?'))
  assert.ok(signedUrl?.includes('X-Amz-Signature='))
  assert.ok(signedUrl?.includes('X-Amz-Expires=43200'))

  const custom = resolveSongPlayUrl({ playUrl: ' https://legacy.example.com/a.mp3 ', storageKey: 'songs/a.mp3' }, config(), { now })
  assert.equal(custom, 'https://legacy.example.com/a.mp3')
})

test('未配置存储或 key 非法时返回 null，不抛异常', () => {
  assert.equal(resolveSongPlayUrl({ storageKey: 'songs/a.mp3' }, null, { now }), null)
  assert.equal(resolveSongPlayUrl({ storageKey: '../a.mp3' }, config(), { now }), null)
  assert.equal(resolveSongPlayUrl({}, config(), { now }), null)
  assert.equal(buildSongPublicUrl(config(), '../a.mp3'), null)
  assert.equal(buildSongPublicUrl(config({ publicBaseUrl: null, provider: 'custom-s3' }), 'songs/a.mp3'), null)
})
