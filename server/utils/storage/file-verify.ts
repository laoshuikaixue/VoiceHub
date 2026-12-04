import { SERVER_ERROR_CODES, STORAGE_UPLOAD_LIMITS } from '../../config/constants.ts'
import { StorageConfigError, resolveStorageTarget } from './provider.ts'
import { encodeStorageKeyPath } from './s3-presign.ts'
import { assertVerifiedObject, matchesStorageFileHeader } from './file-policy.ts'
import type { StorageConfig, StorageHttpMethod } from './types.ts'

export type StorageRequestFn = (
  config: StorageConfig, key: string, method: StorageHttpMethod,
  headers?: Record<string, string>, signal?: AbortSignal, maxBytes?: number
) => Promise<Response>

const fail = (code: keyof typeof SERVER_ERROR_CODES) => new StorageConfigError(SERVER_ERROR_CODES[code], '文件校验失败')

export async function verifyAndPromoteStorageFile(config: StorageConfig,
  file: { temporaryKey: string | null; extension: string; expectedSize: number; contentType: string },
  destination: string, request: StorageRequestFn) {
  if (!file.temporaryKey) throw fail('STORAGE_FILE_INVALID')
  const signal = AbortSignal.timeout(30_000)
  const head = await request(config, file.temporaryKey, 'HEAD', {}, signal)
  if (!head.ok) throw fail('STORAGE_FILE_VERIFY_FAILED')
  const source = assertVerifiedObject(head.headers, file)
  const probe = await request(config, file.temporaryKey, 'GET', {
    Range: `bytes=0-${Math.min(STORAGE_UPLOAD_LIMITS.HEADER_BYTES, source.size) - 1}`, 'If-Match': source.etag
  }, signal, STORAGE_UPLOAD_LIMITS.HEADER_BYTES)
  if (probe.status !== 206 || !matchesStorageFileHeader(file.extension, new Uint8Array(await probe.arrayBuffer()))) {
    throw fail('STORAGE_FILE_VERIFY_FAILED')
  }
  const target = resolveStorageTarget(config)
  const copy = await request(config, destination, 'PUT', {
    'x-amz-copy-source': `/${encodeURIComponent(target.bucket)}/${encodeStorageKeyPath(file.temporaryKey)}`,
    'x-amz-copy-source-if-match': source.etag,
    'x-amz-metadata-directive': 'REPLACE',
    'Content-Type': file.contentType
  }, signal)
  const result = await copy.text()
  if (!copy.ok || /<(?:\w+:)?Error(?:\s|>)/.test(result) || !/<(?:\w+:)?CopyObjectResult(?:\s|>)/.test(result)) {
    throw fail('STORAGE_OPERATION_FAILED')
  }
  const final = await request(config, destination, 'HEAD', {}, signal)
  if (!final.ok) throw fail('STORAGE_FILE_VERIFY_FAILED')
  return assertVerifiedObject(final.headers, file)
}
