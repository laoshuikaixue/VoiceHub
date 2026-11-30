import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampPresignExpires, encodeStorageKeyPath, presignStorageUrl } from '../../server/utils/storage/s3-presign.ts'
import type { StorageConfig } from '../../server/utils/storage/types.ts'

const now = new Date('2013-05-24T00:00:00Z')
const AWS_ACCESS_KEY = 'AKIAIOSFODNN7EXAMPLE'
const AWS_SECRET_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'

function awsConfig(overrides: Partial<StorageConfig> = {}): StorageConfig {
  return {
    provider: 'aws-s3',
    accessMode: 'public',
    accountId: null,
    endpoint: 'https://s3.amazonaws.com',
    region: 'us-east-1',
    bucket: 'examplebucket',
    accessKey: AWS_ACCESS_KEY,
    secretKey: AWS_SECRET_KEY,
    publicBaseUrl: null,
    pathPrefix: 'songs',
    ...overrides
  }
}

test('SigV4 预签名与 AWS 官方示例一致（virtual 寻址）', () => {
  const result = presignStorageUrl({ method: 'GET', config: awsConfig(), key: 'test.txt', expiresIn: 86400, now })
  assert.equal(
    result.url,
    'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
      '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
      '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
      '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404'
  )
})

test('path 寻址把桶名放进路径，自定义端点与端口原样保留', () => {
  const config: StorageConfig = {
    provider: 'custom-s3',
    accessMode: 'private',
    accountId: null,
    endpoint: 'http://10.0.0.5:9000',
    region: 'us-east-1',
    bucket: 'my-bucket',
    accessKey: 'minio-access',
    secretKey: 'minio-secret',
    publicBaseUrl: null,
    pathPrefix: 'songs'
  }
  const result = presignStorageUrl({ method: 'PUT', config, key: 'songs/a b/曲 目.mp3', expiresIn: 900, contentType: 'audio/mpeg', now })
  assert.ok(result.url.startsWith('http://10.0.0.5:9000/my-bucket/songs/a%20b/%E6%9B%B2%20%E7%9B%AE.mp3?'))
  assert.ok(result.url.includes('X-Amz-Credential=minio-access%2F20130524%2Fus-east-1%2Fs3%2Faws4_request'))
  assert.ok(result.url.includes('X-Amz-SignedHeaders=content-type%3Bhost'))
  assert.deepEqual(result.headers, { 'Content-Type': 'audio/mpeg' })
})

test('R2 使用账号端点且签名区域固定为 auto', () => {
  const config: StorageConfig = {
    provider: 'r2',
    accessMode: 'private',
    accountId: 'abc123',
    endpoint: null,
    region: null,
    bucket: 'voicehub',
    accessKey: 'r2-access',
    secretKey: 'r2-secret',
    publicBaseUrl: null,
    pathPrefix: 'songs'
  }
  const result = presignStorageUrl({ method: 'GET', config, key: 'songs/x.mp3', expiresIn: 600, now })
  assert.ok(result.url.startsWith('https://abc123.r2.cloudflarestorage.com/voicehub/songs/x.mp3?'))
  assert.ok(result.url.includes('%2Fauto%2Fs3%2Faws4_request'))
})

test('GET 不签 Content-Type，PUT 在指定时签名 Content-Type', () => {
  const get = presignStorageUrl({ method: 'GET', config: awsConfig(), key: 'a.mp3', expiresIn: 600, contentType: 'audio/mpeg', now })
  assert.ok(get.url.includes('X-Amz-SignedHeaders=host'))
  assert.deepEqual(get.headers, {})

  const put = presignStorageUrl({ method: 'PUT', config: awsConfig(), key: 'a.mp3', expiresIn: 600, contentType: 'audio/mpeg', now })
  const signedHeaders = new URL(put.url).searchParams.get('X-Amz-SignedHeaders')
  assert.equal(signedHeaders, 'content-type;host')
})

test('有效期按 S3 上下限夹取', () => {
  assert.equal(clampPresignExpires(0), 60)
  assert.equal(clampPresignExpires(10), 60)
  assert.equal(clampPresignExpires(900), 900)
  assert.equal(clampPresignExpires(10_000_000), 604800)
  assert.equal(clampPresignExpires(Number.NaN), 60)
})

test('对象 key 逐段编码，保留路径分隔符', () => {
  assert.equal(encodeStorageKeyPath('songs/2026/a b+c.mp3'), 'songs/2026/a%20b%2Bc.mp3')
  assert.equal(encodeStorageKeyPath('a/b/c'), 'a/b/c')
})
