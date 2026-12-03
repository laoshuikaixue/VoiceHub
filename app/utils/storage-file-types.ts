// 文件类型元数据由前后端共用；业务是否允许上传由服务端策略决定。
export const STORAGE_FILE_TYPES = {
  mp3: { category: 'audio', mime: 'audio/mpeg' },
  m4a: { category: 'audio', mime: 'audio/mp4' },
  aac: { category: 'audio', mime: 'audio/aac' },
  flac: { category: 'audio', mime: 'audio/flac' },
  wav: { category: 'audio', mime: 'audio/wav' },
  ogg: { category: 'audio', mime: 'audio/ogg' },
  jpg: { category: 'image', mime: 'image/jpeg' },
  jpeg: { category: 'image', mime: 'image/jpeg' },
  png: { category: 'image', mime: 'image/png' },
  webp: { category: 'image', mime: 'image/webp' },
  gif: { category: 'image', mime: 'image/gif' }
} as const

export type StorageExtension = keyof typeof STORAGE_FILE_TYPES
export function getStorageFileType(extension: string) {
  return Object.hasOwn(STORAGE_FILE_TYPES, extension) ? STORAGE_FILE_TYPES[extension as StorageExtension] : null
}
