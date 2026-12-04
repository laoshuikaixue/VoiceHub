import { SERVER_ERROR_CODES } from '../../config/constants.ts'
import { StorageConfigError, validateStorageConfig } from './provider.ts'
import type { StorageConfig } from './types.ts'

// 自检提交的目标字段：复用已保存密钥时这些字段必须与已保存配置一致
export const STORAGE_TEST_TARGET_FIELDS = [
  'provider',
  'accessMode',
  'accountId',
  'endpoint',
  'region',
  'bucket',
  'accessKey',
  'publicBaseUrl'
] as const

export const STORAGE_TEST_CONFIG_FIELDS = [
  ...STORAGE_TEST_TARGET_FIELDS,
  'pathPrefix'
] as const

function readText(value: unknown): string {
  return String(value ?? '').trim()
}

export function sameStorageTestTarget(left: StorageConfig, right: StorageConfig): boolean {
  return STORAGE_TEST_TARGET_FIELDS.every((field) => readText(left[field]) === readText(right[field]))
}

/**
 * 合并自检配置：未提交 SecretKey（或提交掩码）时复用已保存密钥，
 * 此时目标字段必须与已保存配置一致，避免用已存凭据探测任意主机。
 */
export function resolveStorageTestConfig(
  saved: StorageConfig | null,
  overrides: Partial<StorageConfig>,
  submittedSecretKey: unknown,
  secretMask: string
): StorageConfig {
  const secretKey = readText(submittedSecretKey)
  const reusingSavedSecret = !secretKey || (Boolean(secretMask) && secretKey === secretMask)

  const merged: StorageConfig = {
    provider: 'custom-s3',
    accessMode: 'public',
    accountId: null,
    endpoint: null,
    region: null,
    bucket: null,
    accessKey: null,
    secretKey: null,
    publicBaseUrl: null,
    pathPrefix: 'songs',
    ...(saved || {}),
    ...overrides
  }

  if (reusingSavedSecret) {
    if (!saved?.secretKey) {
      throw new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, '缺少存储配置：SecretKey')
    }
    merged.secretKey = saved.secretKey
    if (!sameStorageTestTarget(merged, saved)) {
      throw new StorageConfigError(
        SERVER_ERROR_CODES.COMMON_INVALID_PARAMS,
        '复用已保存密钥测试时，厂商、访问模式、接入端点、区域、存储桶、AccessKey 与公网地址须与已保存配置一致'
      )
    }
  } else {
    merged.secretKey = secretKey
  }

  const errors = validateStorageConfig(merged)
  if (errors.length) {
    throw new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_NOT_CONFIGURED, errors[0])
  }
  return merged
}

// 请求体 → 配置字段（只接受已知字段，密钥单独处理）
export function pickStorageTestOverrides(body: Record<string, unknown> | null | undefined): Partial<StorageConfig> {
  const source = body || {}
  const overrides: Record<string, string | null> = {}
  for (const field of STORAGE_TEST_CONFIG_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(source, field)) continue
    const value = source[field]
    overrides[field] = value === null || value === undefined ? null : readText(value) || null
  }
  return overrides as Partial<StorageConfig>
}
