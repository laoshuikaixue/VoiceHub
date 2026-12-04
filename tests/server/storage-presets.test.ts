import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_STORAGE_PROVIDER,
  STORAGE_PROVIDERS,
  getStorageProviderPreset,
  isStorageProviderKey
} from '../../server/utils/storage/presets.ts'
import {
  StorageConfigError,
  resolveStorageTarget,
  validateStorageConfig
} from '../../server/utils/storage/provider.ts'
import type { StorageConfig } from '../../server/utils/storage/types.ts'

function baseConfig(overrides: Partial<StorageConfig> = {}): StorageConfig {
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

test('厂商目录包含 PR2a 支持的四种 S3 兼容存储', () => {
  assert.deepEqual(STORAGE_PROVIDERS.map((preset) => preset.key).sort(), ['aws-s3', 'custom-s3', 'minio', 'r2'])
  assert.equal(DEFAULT_STORAGE_PROVIDER, 'custom-s3')
  assert.equal(isStorageProviderKey('r2'), true)
  assert.equal(isStorageProviderKey('unknown'), false)
  assert.equal(getStorageProviderPreset('  r2 ')?.key, 'r2')
})

test('厂商预设字段完整：必填项、模板变量与文档地址', () => {
  const allowedPlaceholders = new Set(['bucket', 'region', 'accountId'])
  for (const preset of STORAGE_PROVIDERS) {
    assert.ok(preset.label, preset.key)
    assert.ok(preset.requiredFields.length > 0, preset.key)
    assert.ok(preset.docsUrl.startsWith('https://'), preset.key)
    for (const template of [preset.endpointTemplate, preset.publicUrlTemplate]) {
      if (!template) continue
      for (const match of template.matchAll(/\{(\w+)\}/g)) {
        assert.ok(allowedPlaceholders.has(match[1]), `${preset.key} 模板变量 ${match[1]}`)
      }
    }
    if (preset.key !== 'custom-s3' && preset.key !== 'minio') {
      assert.ok(preset.endpointTemplate, preset.key)
    }
  }
})

test('AWS S3 使用 virtual 寻址，公网地址按模板展开', () => {
  const target = resolveStorageTarget(baseConfig({
    provider: 'aws-s3',
    endpoint: null,
    region: 'ap-east-1',
    bucket: 'music-bucket'
  }))
  assert.equal(target.addressing, 'virtual')
  assert.equal(target.host, 'music-bucket.s3.ap-east-1.amazonaws.com')
  assert.equal(target.basePath, '')
  assert.equal(target.signingRegion, 'ap-east-1')
  assert.equal(target.publicBaseUrl, 'https://music-bucket.s3.ap-east-1.amazonaws.com')
})

test('R2 由账号 ID 生成端点，签名区域为 auto 且要求账号 ID', () => {
  const target = resolveStorageTarget(baseConfig({ provider: 'r2', endpoint: null, accountId: 'abc123' }))
  assert.equal(target.host, 'abc123.r2.cloudflarestorage.com')
  assert.equal(target.signingRegion, 'auto')
  assert.equal(target.publicBaseUrl, null)

  assert.throws(
    () => resolveStorageTarget(baseConfig({ provider: 'r2', endpoint: null, accountId: null })),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'SONG_STORAGE_NOT_CONFIGURED'
  )
})

test('自定义 S3 / MinIO 用 path 寻址并保留端点端口与路径', () => {
  const target = resolveStorageTarget(baseConfig({
    endpoint: 'http://10.0.0.5:9000/base/',
    bucket: 'my-bucket'
  }))
  assert.equal(target.addressing, 'path')
  assert.equal(target.host, '10.0.0.5:9000')
  assert.equal(target.protocol, 'http:')
  assert.equal(target.basePath, '/base/my-bucket')
})

test('公网访问地址支持手工覆盖并去掉末尾斜杠', () => {
  const target = resolveStorageTarget(baseConfig({ publicBaseUrl: 'https://cdn.example.com/music/' }))
  assert.equal(target.publicBaseUrl, 'https://cdn.example.com/music')
})

test('非法配置返回可读错误：未知厂商、桶名非法、公有模式缺公网地址', () => {
  assert.throws(
    () => resolveStorageTarget(baseConfig({ provider: 'unknown' })),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'SONG_STORAGE_PROVIDER_UNSUPPORTED'
  )
  assert.throws(
    () => resolveStorageTarget(baseConfig({ bucket: 'VoiceHub' })),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'STORAGE_BUCKET_INVALID'
  )
  assert.throws(
    () => resolveStorageTarget(baseConfig({ endpoint: 'ftp://s3.example.com' })),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'STORAGE_ENDPOINT_INVALID'
  )
  assert.throws(
    () => resolveStorageTarget(baseConfig({ endpoint: 'https://user:pass@s3.example.com' })),
    (error: unknown) => error instanceof StorageConfigError && error.code === 'STORAGE_ENDPOINT_CREDENTIALS'
  )

  const errors = validateStorageConfig(baseConfig({ accessMode: 'public', endpoint: 'https://s3.example.com' }))
  assert.ok(errors.some((message) => message.includes('公网访问地址')), errors.join('|'))
  assert.deepEqual(validateStorageConfig(baseConfig()), [])
})
