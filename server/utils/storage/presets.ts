import type { StorageProviderPreset } from './types.ts'

export const DEFAULT_STORAGE_PROVIDER = 'custom-s3'

// 厂商目录为服务端唯一权威，前端展示副本见 app/utils/storageProviders.ts
export const STORAGE_PROVIDERS: StorageProviderPreset[] = [
  {
    key: 'custom-s3',
    label: '自定义 S3',
    protocol: 's3',
    addressing: 'path',
    regions: null,
    endpointTemplate: '',
    publicUrlTemplate: null,
    signingRegionRule: 'region',
    defaultSigningRegion: 'us-east-1',
    requiredFields: ['endpoint', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingBucket.html',
    notes: ['适用于 Backblaze B2、自建 S3 网关等兼容实现']
  },
  {
    key: 'minio',
    label: 'MinIO',
    protocol: 's3',
    addressing: 'path',
    regions: null,
    endpointTemplate: '',
    publicUrlTemplate: null,
    signingRegionRule: 'region',
    defaultSigningRegion: 'us-east-1',
    requiredFields: ['endpoint', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://min.io/docs/minio/linux/integrations/presigned-put-upload-via-browser.html',
    notes: ['端点填 MinIO 服务地址，例如 http://10.0.0.5:9000']
  },
  {
    key: 'r2',
    label: 'Cloudflare R2',
    protocol: 's3',
    addressing: 'path',
    regions: null,
    endpointTemplate: 'https://{accountId}.r2.cloudflarestorage.com',
    publicUrlTemplate: null,
    signingRegionRule: 'auto',
    defaultSigningRegion: 'auto',
    requiredFields: ['accountId', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://developers.cloudflare.com/r2/api/s3/presigned-urls/',
    notes: ['公有桶请填写自定义域名或 r2.dev 公开地址到公网访问地址']
  },
  {
    key: 'aws-s3',
    label: 'AWS S3',
    protocol: 's3',
    addressing: 'virtual',
    regions: null,
    endpointTemplate: 'https://s3.{region}.amazonaws.com',
    publicUrlTemplate: 'https://{bucket}.s3.{region}.amazonaws.com',
    signingRegionRule: 'region',
    defaultSigningRegion: 'us-east-1',
    requiredFields: ['region', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/PresignedUrlUploadObject.html',
    notes: ['中国大陆区域请使用对应区域端点']
  }
]

export function getStorageProviderPreset(key: string | null | undefined): StorageProviderPreset | undefined {
  const normalized = String(key || '').trim()
  if (!normalized) return undefined
  return STORAGE_PROVIDERS.find((preset) => preset.key === normalized)
}

export function isStorageProviderKey(key: string | null | undefined): boolean {
  return Boolean(getStorageProviderPreset(key))
}
