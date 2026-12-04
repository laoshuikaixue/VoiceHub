import { SERVER_ERROR_CODES } from '../../config/constants.ts'
import { getStorageProviderPreset } from './presets.ts'
import type { StorageConfig, StorageRequiredField, StorageTarget } from './types.ts'

// 存储配置缺失/非法：code 取自 SERVER_ERROR_CODES，端点层转换为 createApiError
export class StorageConfigError extends Error {
  readonly code: string
  // 本地化占位符参数，端点转换为 createApiError 时透传为 data.params
  readonly params?: unknown[]

  constructor(code: string, message: string, params?: unknown[]) {
    super(message)
    this.name = 'StorageConfigError'
    this.code = code
    this.params = params
  }
}

const FIELD_LABELS: Record<StorageRequiredField, string> = {
  accountId: '账号 ID',
  endpoint: '端点地址',
  region: '区域',
  bucket: '存储桶',
  accessKey: 'AccessKey',
  secretKey: 'SecretKey',
  publicBaseUrl: '公网访问地址'
}

// S3 桶名：3–63 位小写字母数字与 .-，首尾为字母数字
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/

function clean(value: unknown): string {
  return String(value ?? '').trim()
}

function failNotConfigured(message: string): never {
  throw new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, message)
}

function requireField(config: StorageConfig, field: StorageRequiredField): string {
  const value = clean(config[field])
  if (!value) failNotConfigured(`缺少存储配置：${FIELD_LABELS[field]}`)
  return value
}

function expandTemplate(template: string, values: Record<string, string>, fieldLabel: string): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name]
    if (!value) failNotConfigured(`缺少存储配置：${fieldLabel}`)
    return value
  })
}

function parseEndpointUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new StorageConfigError(SERVER_ERROR_CODES.STORAGE_ENDPOINT_INVALID, '存储端点地址不是合法的 URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 's3:') {
    throw new StorageConfigError(SERVER_ERROR_CODES.STORAGE_ENDPOINT_INVALID, '存储端点仅允许 http/https')
  }
  if (url.protocol === 's3:') url.protocol = 'https:'
  if (url.username || url.password) {
    throw new StorageConfigError(SERVER_ERROR_CODES.STORAGE_ENDPOINT_CREDENTIALS, '存储端点不得包含用户名或密码')
  }
  return url
}

function normalizeBaseUrl(raw: string): string {
  const value = raw.replace(/\/+$/, '')
  return value
}

/** 解析最终端点 URL：优先手工覆盖，其次按厂商模板展开 */
export function resolveStorageEndpointUrl(config: StorageConfig): string {
  const preset = getStorageProviderPreset(config.provider)
  if (!preset) {
    throw new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_PROVIDER_UNSUPPORTED, `不支持的存储厂商：${clean(config.provider) || '未配置'}`)
  }
  const endpoint = clean(config.endpoint)
  if (endpoint) return endpoint
  if (!preset.endpointTemplate) failNotConfigured('缺少存储配置：端点地址')
  return expandTemplate(
    preset.endpointTemplate,
    { region: clean(config.region), accountId: clean(config.accountId), bucket: clean(config.bucket) },
    preset.endpointTemplate.includes('{accountId}') ? '账号 ID' : '区域'
  )
}

/** 解析存储目标：endpoint、寻址方式、签名区域与公网基址 */
export function resolveStorageTarget(config: StorageConfig): StorageTarget {
  const preset = getStorageProviderPreset(config.provider)
  if (!preset) {
    throw new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_PROVIDER_UNSUPPORTED, `不支持的存储厂商：${clean(config.provider) || '未配置'}`)
  }

  const bucket = requireField(config, 'bucket')
  if (!BUCKET_PATTERN.test(bucket)) {
    throw new StorageConfigError(SERVER_ERROR_CODES.STORAGE_BUCKET_INVALID, '存储桶名称不合法')
  }

  const region = clean(config.region)
  const accountId = clean(config.accountId)
  const endpointUrl = parseEndpointUrl(resolveStorageEndpointUrl(config))

  const signingRegion = preset.signingRegionRule === 'auto'
    ? 'auto'
    : clean(config.region) || preset.defaultSigningRegion || 'us-east-1'

  const endpointPath = endpointUrl.pathname.replace(/\/+$/, '')
  const addressing = preset.addressing
  const host = addressing === 'virtual'
    ? `${bucket}.${endpointUrl.hostname}${endpointUrl.port ? `:${endpointUrl.port}` : ''}`
    : endpointUrl.host
  const basePath = `${endpointPath}${addressing === 'path' ? `/${bucket}` : ''}`

  let publicBaseUrl = clean(config.publicBaseUrl)
  if (!publicBaseUrl && preset.publicUrlTemplate) {
    publicBaseUrl = expandTemplate(preset.publicUrlTemplate, { region, bucket, accountId }, '公网访问地址')
  }
  if (publicBaseUrl) {
    const parsed = parseEndpointUrl(publicBaseUrl)
    publicBaseUrl = normalizeBaseUrl(`${parsed.origin}${parsed.pathname}`)
  }

  return {
    provider: preset,
    addressing,
    protocol: endpointUrl.protocol as 'https:' | 'http:',
    host,
    signingRegion,
    bucket,
    basePath,
    publicBaseUrl: publicBaseUrl || null
  }
}

/** 保存/自检前的配置校验，返回保留错误码的结构化错误（空数组表示通过） */
export function collectStorageConfigErrors(config: StorageConfig, options: { requirePublicBaseUrl?: boolean } = {}): StorageConfigError[] {
  const errors: StorageConfigError[] = []
  const notConfigured = (message: string) => new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, message)
  if (!clean(config.provider)) errors.push(new StorageConfigError(SERVER_ERROR_CODES.STORAGE_PROVIDER_MISSING, '未选择存储厂商'))
  if (config.accessMode !== 'public' && config.accessMode !== 'private') {
    errors.push(new StorageConfigError(SERVER_ERROR_CODES.STORAGE_ACCESS_MODE_INVALID, '访问模式不合法'))
  }

  let target: StorageTarget | null = null
  try {
    target = resolveStorageTarget(config)
  } catch (error) {
    errors.push(error instanceof StorageConfigError ? error : notConfigured((error as Error).message))
  }

  if (!clean(config.accessKey)) errors.push(notConfigured(`缺少存储配置：${FIELD_LABELS.accessKey}`))
  if (!clean(config.secretKey)) errors.push(notConfigured(`缺少存储配置：${FIELD_LABELS.secretKey}`))

  const needPublicBaseUrl = options.requirePublicBaseUrl ?? config.accessMode === 'public'
  if (needPublicBaseUrl && target && !target.publicBaseUrl) {
    errors.push(notConfigured(`缺少存储配置：${FIELD_LABELS.publicBaseUrl}`))
  }

  return errors
}

/** 兼容既有调用：只返回可读文案，错误码由 collectStorageConfigErrors 保留 */
export function validateStorageConfig(config: StorageConfig, options: { requirePublicBaseUrl?: boolean } = {}): string[] {
  return collectStorageConfigErrors(config, options).map((error) => error.message)
}

export function isPublicStorageMode(config: StorageConfig): boolean {
  return config.accessMode === 'public'
}
