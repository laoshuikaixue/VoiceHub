// 自定义音频上传校验：扩展名、MIME 与大小口径的唯一权威实现
export const AUDIO_UPLOAD_ALLOWED_EXTENSIONS_DEFAULT = ['mp3', 'm4a', 'flac', 'wav', 'ogg', 'aac'] as const
export const AUDIO_UPLOAD_MAX_FILE_SIZE_MB_DEFAULT = 100

export const AUDIO_UPLOAD_MIME_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wav: 'audio/wav',
  ogg: 'audio/ogg'
}

export interface AudioUploadLimits {
  maxFileSizeMb: number
  allowedExtensions: string[]
}

export const AUDIO_UPLOAD_DEFAULT_LIMITS: AudioUploadLimits = {
  maxFileSizeMb: AUDIO_UPLOAD_MAX_FILE_SIZE_MB_DEFAULT,
  allowedExtensions: [...AUDIO_UPLOAD_ALLOWED_EXTENSIONS_DEFAULT]
}

export type AudioFileValidationCode = 'empty' | 'type' | 'size'

export interface AudioFileValidation {
  ok: boolean
  code?: AudioFileValidationCode
  extension: string | null
  contentType: string
}

export function getAudioFileExtension(fileName: unknown): string | null {
  const name = String(fileName || '').trim().toLowerCase()
  if (!name.includes('.')) return null
  const extension = name.split('.').pop() || ''
  return /^[a-z0-9]{1,10}$/.test(extension) ? extension : null
}

export function getAudioContentType(extension: string | null): string {
  return (extension && AUDIO_UPLOAD_MIME_TYPES[extension]) || 'application/octet-stream'
}

export function validateAudioFile(
  file: { name?: string; size?: number } | null | undefined,
  limits: AudioUploadLimits = AUDIO_UPLOAD_DEFAULT_LIMITS
): AudioFileValidation {
  const extension = getAudioFileExtension(file?.name)
  const contentType = getAudioContentType(extension)
  const allowed = (limits.allowedExtensions.length ? limits.allowedExtensions : AUDIO_UPLOAD_DEFAULT_LIMITS.allowedExtensions)
    .map((item) => String(item).trim().toLowerCase())
    .filter(Boolean)

  if (!extension || !allowed.includes(extension)) {
    return { ok: false, code: 'type', extension, contentType }
  }

  const size = Number(file?.size)
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, code: 'empty', extension, contentType }
  }

  if (size > limits.maxFileSizeMb * 1024 * 1024) {
    return { ok: false, code: 'size', extension, contentType }
  }

  return { ok: true, extension, contentType }
}

export function formatFileSize(bytes: number): string {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}
