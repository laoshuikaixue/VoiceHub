import { createHash } from 'node:crypto'
import { STORAGE_UPLOAD_POLICIES, SERVER_ERROR_CODES } from '../../config/constants.ts'
import { getStorageFileType } from '../../../app/utils/storage-file-types.ts'
import { StorageConfigError, resolveStorageTarget } from './provider.ts'
import { normalizeStoragePathPrefix } from './song-storage.ts'
import type { StorageConfig } from './types.ts'

export function getStoragePolicy(purpose: string) {
  if (!Object.hasOwn(STORAGE_UPLOAD_POLICIES, purpose)) {
    throw new StorageConfigError(SERVER_ERROR_CODES.STORAGE_FILE_INVALID, '未开放此类文件上传')
  }
  return STORAGE_UPLOAD_POLICIES[purpose as keyof typeof STORAGE_UPLOAD_POLICIES]
}

// 策略自带限制时优先使用；null 表示沿用存储配置里的歌曲音频限制。
export function getStoragePolicyLimits(purpose: string) {
  const policy = getStoragePolicy(purpose)
  return policy.maxFileSizeMb && policy.extensions
    ? { maxFileSizeMb: policy.maxFileSizeMb, allowedExtensions: [...policy.extensions] }
    : null
}

export function storageTargetHash(config: StorageConfig): string {
  const target = resolveStorageTarget(config)
  return createHash('sha256').update(JSON.stringify([
    target.protocol, target.host.toLowerCase(), target.basePath,
    target.signingRegion, normalizeStoragePathPrefix(config.pathPrefix)
  ])).digest('hex')
}

export function validateStorageUpload(purpose: string, fileName: unknown, size: unknown,
  limits: { maxFileSizeMb: number; allowedExtensions: string[] }) {
  const policy = getStoragePolicy(purpose)
  const name = String(fileName || '').split(/[\\/]/).pop()?.trim().slice(0, 255) || ''
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  const type = getStorageFileType(extension)
  if (!type || type.category !== policy.category || !limits.allowedExtensions.includes(extension)) {
    throw new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_TYPE_NOT_ALLOWED, '文件类型不允许', [limits.allowedExtensions.join('/')])
  }
  const bytes = Number(size)
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > limits.maxFileSizeMb * 1024 * 1024) {
    throw new StorageConfigError(SERVER_ERROR_CODES.SONG_STORAGE_FILE_TOO_LARGE, '文件大小不允许', [limits.maxFileSizeMb])
  }
  return { fileName: name, extension, contentType: type.mime, expectedSize: bytes }
}

// 文件头仅用于排除明显伪装，不替代解码或恶意内容扫描。
export function matchesStorageFileHeader(extension: string, bytes: Uint8Array): boolean {
  const text = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length))
  if (bytes.length < 12) return false
  switch (extension) {
    case 'mp3': return text(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0 && (bytes[1]! & 6) !== 0)
    case 'aac': return text(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0)
    case 'm4a': return text(4, 4) === 'ftyp'
    case 'flac': return text(0, 4) === 'fLaC'
    case 'wav': return text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE'
    case 'ogg': return text(0, 4) === 'OggS'
    case 'jpg': case 'jpeg': return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'png': return bytes[0] === 0x89 && text(1, 7) === 'PNG\r\n\x1a\n'
    case 'webp': return text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP'
    case 'gif': return ['GIF87a', 'GIF89a'].includes(text(0, 6))
    default: return false
  }
}

export function assertVerifiedObject(headers: Headers, file: { expectedSize: number; contentType: string }) {
  const size = Number(headers.get('content-length'))
  const contentType = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  const etag = headers.get('etag')
  if (!Number.isSafeInteger(size) || size <= 0 || size !== file.expectedSize || contentType !== file.contentType || !etag) {
    throw new StorageConfigError(SERVER_ERROR_CODES.STORAGE_FILE_VERIFY_FAILED, '对象元信息与上传声明不一致')
  }
  return { size, etag }
}
