// 存储厂商展示副本：结构与 server/utils/storage/presets.ts 由契约测试锁定
export type StorageAddressingStyle = 'path' | 'virtual'

export type StorageRequiredField =
  | 'accountId'
  | 'endpoint'
  | 'region'
  | 'bucket'
  | 'accessKey'
  | 'secretKey'
  | 'publicBaseUrl'

export interface StorageProviderDisplay {
  key: string
  addressing: StorageAddressingStyle
  regions: { id: string; label: string }[] | null
  endpointTemplate: string
  publicUrlTemplate: string | null
  signingRegionRule: 'auto' | 'region'
  requiredFields: StorageRequiredField[]
  docsUrl: string
}

export const STORAGE_PROVIDER_DISPLAY: StorageProviderDisplay[] = [
  {
    key: 'custom-s3',
    addressing: 'path',
    regions: null,
    endpointTemplate: '',
    publicUrlTemplate: null,
    signingRegionRule: 'region',
    requiredFields: ['endpoint', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingBucket.html'
  },
  {
    key: 'minio',
    addressing: 'path',
    regions: null,
    endpointTemplate: '',
    publicUrlTemplate: null,
    signingRegionRule: 'region',
    requiredFields: ['endpoint', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://min.io/docs/minio/linux/integrations/presigned-put-upload-via-browser.html'
  },
  {
    key: 'r2',
    addressing: 'path',
    regions: null,
    endpointTemplate: 'https://{accountId}.r2.cloudflarestorage.com',
    publicUrlTemplate: null,
    signingRegionRule: 'auto',
    requiredFields: ['accountId', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://developers.cloudflare.com/r2/api/s3/presigned-urls/'
  },
  {
    key: 'aws-s3',
    addressing: 'virtual',
    regions: null,
    endpointTemplate: 'https://s3.{region}.amazonaws.com',
    publicUrlTemplate: 'https://{bucket}.s3.{region}.amazonaws.com',
    signingRegionRule: 'region',
    requiredFields: ['region', 'bucket', 'accessKey', 'secretKey'],
    docsUrl: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/PresignedUrlUploadObject.html'
  }
]

export function getStorageProviderDisplay(key: string | null | undefined): StorageProviderDisplay | undefined {
  const normalized = String(key || '').trim()
  if (!normalized) return undefined
  return STORAGE_PROVIDER_DISPLAY.find((provider) => provider.key === normalized)
}

// 按模板生成端点预览：仅用于表单提示，真实解析以服务端为准
export function previewStorageEndpoint(providerKey: string, values: { region?: string; accountId?: string }): string {
  const provider = getStorageProviderDisplay(providerKey)
  if (!provider || !provider.endpointTemplate) return ''
  return provider.endpointTemplate
    .replace('{region}', String(values.region || '').trim())
    .replace('{accountId}', String(values.accountId || '').trim())
}

// 按模板生成公网地址预览：仅用于表单提示
export function previewStoragePublicBaseUrl(providerKey: string, values: { region?: string; bucket?: string }): string {
  const provider = getStorageProviderDisplay(providerKey)
  if (!provider?.publicUrlTemplate) return ''
  return provider.publicUrlTemplate
    .replace('{region}', String(values.region || '').trim())
    .replace('{bucket}', String(values.bucket || '').trim())
}
