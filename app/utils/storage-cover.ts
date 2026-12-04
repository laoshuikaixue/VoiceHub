// 封面图通过站内固定地址读取，避免把会过期的签名地址写进数据库。
export const STORAGE_COVER_URL_PREFIX = '/api/storage/files/'
export const STORAGE_COVER_URL_SUFFIX = '/content'

export function storageCoverUrl(fileId: string): string {
  return `${STORAGE_COVER_URL_PREFIX}${fileId}${STORAGE_COVER_URL_SUFFIX}`
}

export function parseStorageCoverUrl(value: unknown): string | null {
  const url = typeof value === 'string' ? value.trim() : ''
  const matched = /^\/api\/storage\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/content$/i.exec(url)
  return matched?.[1] || null
}

export function isStorageCoverUrl(value: unknown): boolean {
  return parseStorageCoverUrl(value) !== null
}
