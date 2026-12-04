// 歌曲文件元数据解析：优先读文件标签，缺失时回退文件名。
const COVER_MIME_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif'
}

export function parseFileNameMetadata(fileName) {
  const base = String(fileName || '').replace(/\.[^.]+$/, '').trim()
  if (!base) return { title: '', artist: '' }
  const matched = /^(.+?)\s+[-–—]\s+(.+)$/.exec(base)
  if (!matched) return { title: base, artist: '' }
  return { title: matched[2].trim(), artist: matched[1].trim() }
}

export function normalizeAudioMetadata(common, fileName) {
  const fallback = parseFileNameMetadata(fileName)
  const picture = Array.isArray(common?.picture) ? common.picture.find((item) => item?.data && item?.format) : null
  return {
    title: String(common?.title || '').trim() || fallback.title,
    artist: String(common?.artist || '').trim() || fallback.artist,
    picture: picture ? { data: picture.data, mimeType: String(picture.format).toLowerCase() } : null
  }
}

export function toCoverUploadFile(picture, baseName) {
  const extension = picture ? COVER_MIME_EXTENSIONS[picture.mimeType] : null
  if (!extension || !picture.data?.length) return null
  const blob = new Blob([picture.data], { type: picture.mimeType })
  return new File([blob], `${String(baseName || 'cover').slice(0, 120)}.${extension}`, { type: picture.mimeType })
}

export async function readAudioFileMetadata(file) {
  try {
    const { parseBlob, selectCover } = await import('music-metadata')
    const metadata = await parseBlob(file, { duration: false })
    const cover = selectCover(metadata?.common?.picture)
    return normalizeAudioMetadata({ ...metadata?.common, picture: cover ? [cover] : [] }, file?.name)
  } catch (error) {
    console.warn('[audio-metadata] 读取文件标签失败，回退文件名:', error?.message || error)
    return normalizeAudioMetadata(null, file?.name)
  }
}
