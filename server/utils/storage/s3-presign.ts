import { createHash, createHmac } from 'node:crypto'
import { resolveStorageTarget } from './provider.ts'
import type { PresignOptions, StorageHttpMethod, StorageTarget } from './types.ts'

const ALGORITHM = 'AWS4-HMAC-SHA256'
const SERVICE = 's3'
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD'

/** 预签名有效期允许范围（秒）：S3 上限 7 天 */
export const PRESIGN_MIN_EXPIRES_SECONDS = 60
export const PRESIGN_MAX_EXPIRES_SECONDS = 604800

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value).digest()
}

function getSignatureKey(secretKey: string, dateStamp: string, region: string): Buffer {
  const kDate = hmac(`AWS4${secretKey}`, dateStamp)
  const kRegion = hmac(kDate, region)
  const kService = hmac(kRegion, SERVICE)
  return hmac(kService, 'aws4_request')
}

// RFC3986 编码：S3 规范化 URI 与查询串只允许未保留字符
export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
}

// 对象 key 逐段编码，保留路径分隔符
export function encodeStorageKeyPath(key: string): string {
  return key.split('/').map((segment) => encodeRfc3986(segment)).join('/')
}

export function clampPresignExpires(expiresIn: number): number {
  const value = Math.floor(Number(expiresIn))
  if (!Number.isFinite(value) || value <= 0) return PRESIGN_MIN_EXPIRES_SECONDS
  return Math.min(Math.max(value, PRESIGN_MIN_EXPIRES_SECONDS), PRESIGN_MAX_EXPIRES_SECONDS)
}

function formatAmzDate(now: Date): string {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, '')
}

function buildCanonicalQuery(pairs: Array<[string, string]>): string {
  return pairs
    .slice()
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))
    .map(([key, value]) => `${encodeRfc3986(key)}=${encodeRfc3986(value)}`)
    .join('&')
}

function normalizeCanonicalUri(basePath: string, key: string): string {
  const encodedKey = encodeStorageKeyPath(key)
  const raw = `${basePath}/${encodedKey}`.replace(/\/+/g, '/')
  return raw.startsWith('/') ? raw : `/${raw}`
}

/** 生成 S3 兼容预签名 URL（SigV4 query 签名），支持 path/virtual 寻址与自定义端点 */
export function presignStorageUrl(options: PresignOptions): {
  url: string
  method: StorageHttpMethod
  headers: Record<string, string>
  key: string
  expiresIn: number
} {
  const { config, method, key } = options
  const target: StorageTarget = resolveStorageTarget(config)

  const accessKey = String(config.accessKey || '').trim()
  const secretKey = String(config.secretKey || '').trim()
  if (!accessKey || !secretKey) {
    throw new Error('缺少存储凭据')
  }

  const expiresIn = clampPresignExpires(options.expiresIn)
  const contentType = String(options.contentType || '').trim()
  const amzDate = formatAmzDate(options.now)
  const dateStamp = amzDate.slice(0, 8)
  const credentialScope = `${dateStamp}/${target.signingRegion}/${SERVICE}/aws4_request`
  const canonicalUri = normalizeCanonicalUri(target.basePath, key)

  const headers: Record<string, string> = {}
  for (const [rawName, rawValue] of Object.entries(options.headers || {})) {
    const name = rawName.toLowerCase()
    if (!/^[a-z0-9-]+$/.test(name) || ['host', 'authorization', 'cookie'].includes(name) || /[\r\n]/.test(rawValue)) {
      throw new Error('存储签名请求头无效')
    }
    headers[name] = rawValue.trim().replace(/\s+/g, ' ')
  }
  if (method === 'PUT' && contentType) headers['content-type'] = contentType
  const signedHeaderNames = ['host', ...Object.keys(headers)].sort()
  const signedHeaders = signedHeaderNames.join(';')
  const canonicalHeaders = signedHeaderNames.map((name) => `${name}:${name === 'host' ? target.host : headers[name]}\n`).join('')

  const canonicalQuery = buildCanonicalQuery([
    ['X-Amz-Algorithm', ALGORITHM],
    ['X-Amz-Credential', `${accessKey}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresIn)],
    ['X-Amz-SignedHeaders', signedHeaders]
  ])

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    UNSIGNED_PAYLOAD
  ].join('\n')

  const stringToSign = [
    ALGORITHM,
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n')

  const signature = hmac(getSignatureKey(secretKey, dateStamp, target.signingRegion), stringToSign).toString('hex')
  const url = `${target.protocol}//${target.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`

  if (headers['content-type']) {
    headers['Content-Type'] = headers['content-type']
    delete headers['content-type']
  }
  return { url, method, headers, key, expiresIn }
}
