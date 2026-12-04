import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { SERVER_ERROR_CODES, STORAGE_UPLOAD_LIMITS } from '../../config/constants.ts'
import { StorageConfigError, resolveStorageTarget } from './provider.ts'
import { encodeStorageKeyPath } from './s3-presign.ts'
import { matchesStorageFileHeader } from './file-policy.ts'
import type { StorageConfig, StorageHttpMethod } from './types.ts'

export type StorageRequestOptions = {
  maxBytes?: number
  truncate?: boolean
  headersOnly?: boolean
  body?: Uint8Array | Readable
  onChunk?: (chunk: Uint8Array) => Promise<void> | void
}
export type StorageRequestFn = (
  config: StorageConfig, key: string, method: StorageHttpMethod,
  headers?: Record<string, string>, signal?: AbortSignal, options?: StorageRequestOptions
) => Promise<Response>

export type VerifiedStorageObject = {
  size: number
  etag: string | null
  contentType: string
}
export type PromotedStorageObject = VerifiedStorageObject & { objectKey: string; copied: boolean }

const fail = (code: keyof typeof SERVER_ERROR_CODES, detail?: string) => {
  if (detail) console.warn('[StorageVerify] 校验失败:', code, detail)
  return new StorageConfigError(SERVER_ERROR_CODES[code], '文件校验失败')
}
const GENERIC_CONTENT_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream'])
const totalSize = (headers: Headers) => {
  const range = /^bytes\s+\d+-\d+\/(\d+)$/i.exec(headers.get('content-range') || '')
  if (range) return Number(range[1])
  return Number(headers.get('content-length'))
}

function objectMetadata(headers: Headers, file: { expectedSize: number; contentType: string }): VerifiedStorageObject {
  const size = totalSize(headers)
  const contentType = (headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() || ''
  if (!Number.isSafeInteger(size) || size <= 0 || size !== file.expectedSize) {
    throw fail('STORAGE_FILE_VERIFY_FAILED', `大小不符 期望 ${file.expectedSize} 实际 ${size}`)
  }
  if (contentType !== file.contentType && !GENERIC_CONTENT_TYPES.has(contentType)) {
    throw fail('STORAGE_FILE_VERIFY_FAILED', `类型不符 期望 ${file.contentType} 实际 ${contentType}`)
  }
  return { size, etag: headers.get('etag') || null, contentType }
}

// 缺少 ETag 的对象只能走完整内容校验与服务端转存，不得原地登记。
export async function probeStorageObject(config: StorageConfig, key: string,
  file: { expectedSize: number; contentType: string }, request: StorageRequestFn, signal?: AbortSignal): Promise<VerifiedStorageObject> {
  let response = await request(config, key, 'HEAD', {}, signal)
  if (response.status !== 404 && (!response.ok || !response.headers.has('content-length'))) {
    response = await request(config, key, 'GET', { Range: 'bytes=0-0' }, signal, { headersOnly: true })
  }
  if (!response.ok) throw fail('STORAGE_FILE_VERIFY_FAILED', `探测失败 ${response.status}`)
  return objectMetadata(response.headers, file)
}

export async function verifyStorageObjectHeader(config: StorageConfig, key: string, extension: string,
  etag: string | null, request: StorageRequestFn, signal?: AbortSignal) {
  const options = { maxBytes: STORAGE_UPLOAD_LIMITS.HEADER_BYTES, truncate: true }
  const range = `bytes=0-${STORAGE_UPLOAD_LIMITS.HEADER_BYTES - 1}`
  const response = await request(config, key, 'GET', { Range: range, ...(etag ? { 'If-Match': etag } : {}) }, signal, options)
  if (!response.ok) throw fail('STORAGE_FILE_VERIFY_FAILED', `读取文件头失败 ${response.status}`)
  const responseEtag = response.headers.get('etag')
  if (etag && responseEtag && etag !== responseEtag) throw fail('STORAGE_FILE_VERIFY_FAILED', '读取期间对象被改写')
  if (!matchesStorageFileHeader(extension, new Uint8Array(await response.arrayBuffer()))) {
    throw fail('STORAGE_FILE_VERIFY_FAILED', '文件头与扩展名不符')
  }
}

export function storageCopySucceeded(response: Response, body: string): boolean {
  return response.ok && /<(?:\w+:)?CopyObjectResult(?:\s|\/?>)/.test(body) && !/<(?:\w+:)?Error(?:\s|\/?>)/.test(body)
}
export function storageCopyUnavailable(response: Response, body: string): boolean {
  // 鉴权失败与源版本冲突必须显式失败，不能当作能力缺失降级。
  if (response.status === 401 || response.status === 403 || response.status === 412 ||
    /<(?:\w+:)?Code>\s*(?:PreconditionFailed|AccessDenied)\s*<\//.test(body)) return false
  // 源对象已在复制前探测并读过文件头；此时 404 或未实现说明该实现不支持预签名复制
  // （R2 的预签名只放行 GET/HEAD/PUT/DELETE），转存路径会重新完整校验源对象。
  return [404, 405, 501].includes(response.status) ||
    /<(?:\w+:)?Code>\s*(?:NotImplemented|NotSupported|UnsupportedOperation|NoSuchKey|NoSuchBucket)\s*<\//.test(body) ||
    response.ok && !/<(?:\w+:)?Error(?:\s|\/?>)/.test(body) && !storageCopySucceeded(response, body)
}

type UploadObject = { temporaryKey: string | null; extension: string; expectedSize: number; contentType: string }
let activeRelays = 0

/** 使用临时文件限流转存，下载与读回都核对完整长度和 SHA-256。 */
async function relayStorageObject(config: StorageConfig, file: UploadObject, destination: string,
  etag: string | null, request: StorageRequestFn, signal: AbortSignal): Promise<VerifiedStorageObject> {
  if (activeRelays >= STORAGE_UPLOAD_LIMITS.RELAY_CONCURRENCY) throw fail('STORAGE_UPLOAD_LIMIT')
  activeRelays++
  let directory: string | undefined
  try {
    directory = await mkdtemp(join(tmpdir(), 'voicehub-storage-'))
    const path = join(directory, 'payload')
    const handle = await open(path, 'wx')
    let bytes = 0
    let prefix = Buffer.alloc(0)
    const sourceHash = createHash('sha256')
    let source: Response
    try {
      source = await request(config, file.temporaryKey!, 'GET', etag ? { 'If-Match': etag } : {}, signal, {
        maxBytes: file.expectedSize,
        onChunk: async chunk => {
          bytes += chunk.length
          if (bytes > file.expectedSize) throw fail('STORAGE_FILE_VERIFY_FAILED', '下载正文超过声明大小')
          sourceHash.update(chunk)
          if (prefix.length < STORAGE_UPLOAD_LIMITS.HEADER_BYTES) {
            prefix = Buffer.concat([prefix, Buffer.from(chunk.subarray(0, STORAGE_UPLOAD_LIMITS.HEADER_BYTES - prefix.length))])
          }
          await handle.writeFile(chunk)
        }
      })
    } finally { await handle.close() }
    if (source.status !== 200 || bytes !== file.expectedSize || !matchesStorageFileHeader(file.extension, prefix)) {
      throw fail('STORAGE_FILE_VERIFY_FAILED', '完整下载的大小、状态或文件头不符')
    }
    objectMetadata(source.headers, file)
    if (etag && source.headers.get('etag') && source.headers.get('etag') !== etag) {
      throw fail('STORAGE_FILE_VERIFY_FAILED', '完整下载期间对象被改写')
    }
    const checksum = sourceHash.digest('hex')
    const body = createReadStream(path)
    let uploaded: Response
    try {
      uploaded = await request(config, destination, 'PUT', {
        'Content-Type': file.contentType, 'Content-Length': String(bytes)
      }, signal, { body })
    } finally { body.destroy() }
    const result = await uploaded.text()
    if (!uploaded.ok || /<(?:\w+:)?Error(?:\s|\/?>)/.test(result)) {
      throw fail('STORAGE_OPERATION_FAILED', `成品转存失败 ${uploaded.status}`)
    }
    const finalHash = createHash('sha256')
    let finalBytes = 0
    const final = await request(config, destination, 'GET', {}, signal, {
      maxBytes: file.expectedSize,
      onChunk: chunk => {
        finalBytes += chunk.length
        if (finalBytes > file.expectedSize) throw fail('STORAGE_FILE_VERIFY_FAILED', '成品正文超过声明大小')
        finalHash.update(chunk)
      }
    })
    if (final.status !== 200 || finalBytes !== bytes || finalHash.digest('hex') !== checksum) {
      throw fail('STORAGE_FILE_VERIFY_FAILED', '成品读回的完整校验值不符')
    }
    return objectMetadata(final.headers, file)
  } finally {
    try { if (directory) await rm(directory, { recursive: true, force: true }) }
    finally { activeRelays-- }
  }
}

/** 成品 key 不向浏览器签发 PUT；无 ETag 或无复制能力时完整校验并转存。 */
export async function verifyAndPromoteStorageFile(config: StorageConfig, file: UploadObject,
  destination: string, request: StorageRequestFn): Promise<PromotedStorageObject> {
  if (!file.temporaryKey || destination === file.temporaryKey || !Number.isSafeInteger(file.expectedSize) || file.expectedSize <= 0) {
    throw fail('STORAGE_FILE_INVALID')
  }
  const signal = AbortSignal.timeout(STORAGE_UPLOAD_LIMITS.VERIFY_TIMEOUT_MS)
  const source = await probeStorageObject(config, file.temporaryKey, file, request, signal)
  if (source.etag) {
    await verifyStorageObjectHeader(config, file.temporaryKey, file.extension, source.etag, request, signal)
    const target = resolveStorageTarget(config)
    const copy = await request(config, destination, 'PUT', {
      'x-amz-copy-source': `/${encodeURIComponent(target.bucket)}/${encodeStorageKeyPath(file.temporaryKey)}`,
      'x-amz-copy-source-if-match': source.etag,
      'x-amz-metadata-directive': 'REPLACE',
      'Content-Type': file.contentType
    }, signal)
    const body = await copy.text()
    if (storageCopySucceeded(copy, body)) {
      const final = await probeStorageObject(config, destination, file, request, signal)
      return { ...final, objectKey: destination, copied: true }
    }
    if (!storageCopyUnavailable(copy, body)) throw fail('STORAGE_OPERATION_FAILED', `条件复制失败 ${copy.status}`)
  }
  console.info('[StorageVerify] 使用完整校验与服务端转存:', source.etag ? '不支持条件复制' : '缺少 ETag')
  const final = await relayStorageObject(config, file, destination, source.etag, request, signal)
  return { ...final, objectKey: destination, copied: true }
}
