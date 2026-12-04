import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STORAGE_PROVIDERS, getStorageProviderPreset } from '../../server/utils/storage/presets.ts'
import {
  STORAGE_PROVIDER_DISPLAY,
  getStorageProviderDisplay,
  previewStorageEndpoint,
  previewStoragePublicBaseUrl
} from '../../app/utils/storageProviders.ts'

test('前端展示副本与服务端厂商目录一一对应', () => {
  const serverKeys = STORAGE_PROVIDERS.map((preset) => preset.key).sort()
  const displayKeys = STORAGE_PROVIDER_DISPLAY.map((preset) => preset.key).sort()
  assert.deepEqual(displayKeys, serverKeys)

  for (const display of STORAGE_PROVIDER_DISPLAY) {
    const server = getStorageProviderPreset(display.key)
    assert.ok(server, display.key)
    assert.equal(display.addressing, server.addressing, display.key)
    assert.equal(display.endpointTemplate, server.endpointTemplate, display.key)
    assert.equal(display.publicUrlTemplate, server.publicUrlTemplate, display.key)
    assert.equal(display.signingRegionRule, server.signingRegionRule, display.key)
    assert.deepEqual(display.requiredFields, server.requiredFields, display.key)
    assert.equal(display.docsUrl, server.docsUrl, display.key)
  }
})

test('按厂商 key 查询展示副本', () => {
  assert.equal(getStorageProviderDisplay(' r2 ')?.key, 'r2')
  assert.equal(getStorageProviderDisplay('unknown'), undefined)
  assert.equal(getStorageProviderDisplay(null), undefined)
})

test('端点与公网地址预览按模板替换变量，不做真实校验', () => {
  assert.equal(previewStorageEndpoint('r2', { accountId: 'abc123' }), 'https://abc123.r2.cloudflarestorage.com')
  assert.equal(previewStorageEndpoint('aws-s3', { region: 'us-east-1' }), 'https://s3.us-east-1.amazonaws.com')
  assert.equal(previewStorageEndpoint('custom-s3', { region: 'us-east-1' }), '')
  assert.equal(previewStoragePublicBaseUrl('aws-s3', { region: 'us-east-1', bucket: 'music' }), 'https://music.s3.us-east-1.amazonaws.com')
  assert.equal(previewStoragePublicBaseUrl('r2', { bucket: 'music' }), '')
})
