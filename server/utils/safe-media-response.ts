// 代理图片严格限定为无脚本执行风险的位图格式，禁止 SVG/XML/HTML。
const SAFE_PROXY_IMAGE_MIME_SET = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon'
])

const SAFE_MEDIA_EXTRA_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/mp2t',
  'application/octet-stream',
  'binary/octet-stream',
  'application/ogg',
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl'
])

export const API_DEFAULT_CSP = "default-src 'none'; frame-ancestors 'none'"
export const SANDBOX_CSP = "sandbox; default-src 'none'; frame-ancestors 'none'"

function extractMimeType(headerValue: unknown): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue
  if (typeof raw !== 'string') return ''
  return (raw.split(';')[0] || '').trim().toLowerCase()
}

export function normalizeSafeImageMime(headerValue: unknown): string | null {
  const mime = extractMimeType(headerValue)
  if (!mime) return null
  const normalized = mime === 'image/jpg' ? 'image/jpeg' : mime
  return SAFE_PROXY_IMAGE_MIME_SET.has(normalized) ? normalized : null
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return ''
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function isAvifHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || asciiAt(bytes, 4, 4) !== 'ftyp') return false
  const boxSize = Math.min(
    bytes.length,
    ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0 || bytes.length
  )
  const majorBrand = asciiAt(bytes, 8, 4)
  if (majorBrand === 'avif' || majorBrand === 'avis') return true
  const limit = Math.min(boxSize, 64)
  for (let offset = 16; offset + 4 <= limit; offset += 4) {
    const brand = asciiAt(bytes, offset, 4)
    if (brand === 'avif' || brand === 'avis') return true
  }
  return false
}

// 通过文件头魔数确认字节为受支持的安全位图，排除伪装为位图的 SVG/HTML/XML。
export function detectSafeImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 6) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && asciiAt(bytes, 1, 7) === 'PNG\r\n\x1a\n') {
    return 'image/png'
  }
  const gif = asciiAt(bytes, 0, 6)
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'
  if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') {
    return 'image/webp'
  }
  if (isAvifHeader(bytes)) return 'image/avif'
  if (bytes.length >= 14 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp'
  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    (bytes[2] === 0x01 || bytes[2] === 0x02) &&
    bytes[3] === 0x00
  ) {
    return 'image/x-icon'
  }
  return null
}

// 以魔数识别出的规范位图类型输出，兼容 CDN 声明 JPEG 实际返回 WebP 的常见情况。
export function resolveSafeProxyImageContentType(
  headerValue: unknown,
  bytes: Uint8Array
): string | null {
  if (!normalizeSafeImageMime(headerValue)) return null
  return detectSafeImageMime(bytes)
}

// 音频流代理仅放行音频或常见容器/二进制流，拒绝 SVG、HTML、XML、JSON、脚本等文档类型。
export function normalizeSafeMediaMime(headerValue: unknown): string | null {
  const mime = extractMimeType(headerValue)
  if (!mime) return 'application/octet-stream'
  if (SAFE_MEDIA_EXTRA_MIMES.has(mime)) return mime
  if (/^audio\/[a-z0-9.+-]+$/.test(mime) && !/(?:svg|xml|html)/.test(mime)) return mime
  return null
}
