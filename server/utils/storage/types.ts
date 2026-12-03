// 歌曲存储（S3 兼容对象存储）类型定义

export type StorageAccessMode = 'public' | 'private'

export type StorageAddressingStyle = 'path' | 'virtual'

// 签名区域来源：auto=R2 固定 auto，region=按配置 region
export type StorageSigningRegionRule = 'auto' | 'region'

export type StorageRequiredField =
  | 'accountId'
  | 'endpoint'
  | 'region'
  | 'bucket'
  | 'accessKey'
  | 'secretKey'
  | 'publicBaseUrl'

export interface StoragePresetRegion {
  id: string
  label: string
}

// 厂商预设：endpoint/publicUrl 模板支持 {bucket} {region} {accountId}
export interface StorageProviderPreset {
  key: string
  label: string
  protocol: 's3'
  addressing: StorageAddressingStyle
  regions: StoragePresetRegion[] | null
  endpointTemplate: string
  publicUrlTemplate: string | null
  signingRegionRule: StorageSigningRegionRule
  defaultSigningRegion: string | null
  requiredFields: StorageRequiredField[]
  docsUrl: string
  notes?: string[]
}

// 歌曲存储配置，字段与 SystemSettings 的 songStorage* 列一一对应
export interface StorageConfig {
  provider: string
  accessMode: StorageAccessMode
  accountId: string | null
  endpoint: string | null
  region: string | null
  bucket: string | null
  accessKey: string | null
  secretKey: string | null
  publicBaseUrl: string | null
  pathPrefix: string | null
  signedUrlTtlSeconds?: number
}

export interface StorageTarget {
  provider: StorageProviderPreset
  addressing: StorageAddressingStyle
  protocol: 'https:' | 'http:'
  host: string
  signingRegion: string
  bucket: string
  basePath: string
  publicBaseUrl: string | null
}

export type StorageHttpMethod = 'PUT' | 'GET' | 'DELETE' | 'HEAD'

export interface PresignOptions {
  method: StorageHttpMethod
  config: StorageConfig
  key: string
  expiresIn: number
  contentType?: string | null
  headers?: Record<string, string>
  now: Date
}

export interface PresignedStorageUrl {
  url: string
  method: StorageHttpMethod
  headers: Record<string, string>
  key: string
  expiresIn: number
}
