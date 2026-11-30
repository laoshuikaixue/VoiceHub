import { randomUUID } from 'node:crypto'
import { presignStorageUrl } from './s3-presign.ts'
import { resolveStorageTarget } from './provider.ts'
import type { StorageConfig } from './types.ts'

// 歌曲存储配置默认值与取值范围（与 SystemSettings 默认值保持一致）
export const SONG_STORAGE_PROVIDER_DEFAULT = 'custom-s3'
export const SONG_STORAGE_ACCESS_MODE_DEFAULT = 'public'
export const SONG_STORAGE_PATH_PREFIX_DEFAULT = 'songs'
export const SONG_STORAGE_ALLOWED_EXTENSIONS_DEFAULT = 'mp3,m4a,flac,wav,ogg,aac'
export const SONG_STORAGE_MAX_FILE_SIZE_MB_DEFAULT = 100
export const SONG_STORAGE_PUT_EXPIRES_DEFAULT = 900
export const SONG_STORAGE_SIGNED_TTL_DEFAULT = 43200
export const SONG_STORAGE_PUT_EXPIRES_MIN = 300
export const SONG_STORAGE_PUT_EXPIRES_MAX = 3600
export const SONG_STORAGE_SIGNED_TTL_MIN = 300
export const SONG_STORAGE_SIGNED_TTL_MAX = 604800
export const SONG_STORAGE_KEY_MAX_LENGTH = 512

const STORAGE_KEY_PATTERN = /^[A-Za-z0-9._\-/]+$/
const EXTENSION_PATTERN = /^[a-z0-9]{1,10}$/

export interface SongStorageSettingsLike {
  songStorageEnabled?: boolean | null
  songStorageProvider?: string | null
  songStorageAccessMode?: string | null
  songStorageAccountId?: string | null
  songStorageEndpoint?: string | null
  songStorageRegion?: string | null
  songStorageBucket?: string | null
  songStorageAccessKey?: string | null
  songStorageSecretKey?: string | null
  songStoragePublicBaseUrl?: string | null
  songStoragePathPrefix?: string | null
  songStorageMaxFileSizeMb?: number | null
  songStorageAllowedExtensions?: string | null
  songStoragePresignPutExpiresSeconds?: number | null
  songStorageSignedUrlTtlSeconds?: number | null
  songStorageSignedContentType?: boolean | null
}

export interface SongStorageRuntimeConfig {
  config: StorageConfig
  maxFileSizeMb: number
  allowedExtensions: string[]
  presignPutExpiresSeconds: number
  signedUrlTtlSeconds: number
  signedContentType: boolean
}

function trimText(value: unknown): string {
  return String(value ?? '').trim()
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Math.floor(Number(value))
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, min), max)
}

export function normalizeStoragePathPrefix(value: unknown): string {
  const prefix = trimText(value).replace(/^\/+/, '').replace(/\/+$/, '')
  const normalized = prefix || SONG_STORAGE_PATH_PREFIX_DEFAULT
  if (!STORAGE_KEY_PATTERN.test(normalized) || normalized.split('/').some((segment) => segment === '.' || segment === '..')) {
    throw new Error('存储路径前缀不合法')
  }
  return normalized
}

export function normalizeStorageExtension(value: unknown): string | null {
  const extension = trimText(value).replace(/^\./, '').toLowerCase()
  if (!EXTENSION_PATTERN.test(extension)) return null
  return extension
}

export function parseAllowedExtensions(value: unknown): string[] {
  const source = trimText(value) || SONG_STORAGE_ALLOWED_EXTENSIONS_DEFAULT
  const extensions = source
    .split(',')
    .map((item) => normalizeStorageExtension(item))
    .filter((item): item is string => Boolean(item))
  return extensions.length ? Array.from(new Set(extensions)) : SONG_STORAGE_ALLOWED_EXTENSIONS_DEFAULT.split(',')
}

export function isAllowedStorageExtension(extension: string | null | undefined, allowedExtensions: string[]): boolean {
  const normalized = normalizeStorageExtension(extension)
  return Boolean(normalized && allowedExtensions.includes(normalized))
}

export function isValidStorageKey(value: unknown): boolean {
  const key = trimText(value)
  if (!key || key.length > SONG_STORAGE_KEY_MAX_LENGTH) return false
  if (!STORAGE_KEY_PATTERN.test(key)) return false
  if (key.startsWith('/') || key.endsWith('/')) return false
  const segments = key.split('/')
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

export function buildSongStorageKey(options: {
  config: StorageConfig
  extension: string
  now: Date
  id?: string
}): string {
  const extension = normalizeStorageExtension(options.extension)
  if (!extension) throw new Error('文件扩展名不合法')
  const prefix = normalizeStoragePathPrefix(options.config.pathPrefix)
  const dateStamp = options.now.toISOString().slice(0, 10).replace(/-/g, '')
  const id = trimText(options.id) || randomUUID()
  const key = `${prefix}/${dateStamp}/${id}.${extension}`
  if (!isValidStorageKey(key)) throw new Error('存储对象 key 不合法')
  return key
}

/** 公有模式对象直链；未配置公网访问地址时返回 null */
export function buildSongPublicUrl(config: StorageConfig, key: string): string | null {
  const storageKey = trimText(key)
  if (!storageKey || !isValidStorageKey(storageKey)) return null
  const target = resolveStorageTarget(config)
  if (!target.publicBaseUrl) return null
  const encodedKey = storageKey.split('/').map((segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/')
  return `${target.publicBaseUrl}/${encodedKey}`
}

/** 读取接口动态生成播放地址：优先歌曲自带直链，其次按存储配置生成直链或签名地址 */
export function resolveSongPlayUrl(
  song: { playUrl?: string | null; storageKey?: string | null } | null | undefined,
  config: StorageConfig | null | undefined,
  options: { now: Date; ttlSeconds?: number }
): string | null {
  const directUrl = trimText(song?.playUrl)
  if (directUrl) return directUrl

  const storageKey = trimText(song?.storageKey)
  if (!storageKey || !config) return null

  try {
    if (config.accessMode === 'public') return buildSongPublicUrl(config, storageKey)
    const ttl = clampInteger(options.ttlSeconds, SONG_STORAGE_SIGNED_TTL_DEFAULT, SONG_STORAGE_SIGNED_TTL_MIN, SONG_STORAGE_SIGNED_TTL_MAX)
    return presignStorageUrl({ method: 'GET', config, key: storageKey, expiresIn: ttl, now: options.now }).url
  } catch (error) {
    console.warn('[SongStorage] 生成播放地址失败:', (error as Error)?.message || error)
    return null
  }
}

/** SystemSettings 行映射为运行时配置（缺失/非法值回退默认值） */
export function mapSongStorageSettings(settings: SongStorageSettingsLike | null | undefined): SongStorageRuntimeConfig {
  const row = settings || {}
  const accessMode = trimText(row.songStorageAccessMode) === 'private' ? 'private' : SONG_STORAGE_ACCESS_MODE_DEFAULT
  const config: StorageConfig = {
    provider: trimText(row.songStorageProvider) || SONG_STORAGE_PROVIDER_DEFAULT,
    accessMode,
    accountId: trimText(row.songStorageAccountId) || null,
    endpoint: trimText(row.songStorageEndpoint) || null,
    region: trimText(row.songStorageRegion) || null,
    bucket: trimText(row.songStorageBucket) || null,
    accessKey: trimText(row.songStorageAccessKey) || null,
    secretKey: trimText(row.songStorageSecretKey) || null,
    publicBaseUrl: trimText(row.songStoragePublicBaseUrl) || null,
    pathPrefix: trimText(row.songStoragePathPrefix) || SONG_STORAGE_PATH_PREFIX_DEFAULT
  }
  return {
    config,
    maxFileSizeMb: clampInteger(row.songStorageMaxFileSizeMb, SONG_STORAGE_MAX_FILE_SIZE_MB_DEFAULT, 1, 5120),
    allowedExtensions: parseAllowedExtensions(row.songStorageAllowedExtensions),
    presignPutExpiresSeconds: clampInteger(row.songStoragePresignPutExpiresSeconds, SONG_STORAGE_PUT_EXPIRES_DEFAULT, SONG_STORAGE_PUT_EXPIRES_MIN, SONG_STORAGE_PUT_EXPIRES_MAX),
    signedUrlTtlSeconds: clampInteger(row.songStorageSignedUrlTtlSeconds, SONG_STORAGE_SIGNED_TTL_DEFAULT, SONG_STORAGE_SIGNED_TTL_MIN, SONG_STORAGE_SIGNED_TTL_MAX),
    signedContentType: row.songStorageSignedContentType !== false
  }
}
