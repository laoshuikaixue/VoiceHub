import { getServerTimestamp } from './serverTime.ts'

export interface MiguSongMeta {
  isVip: boolean
  copyrightId: string
  ringToneId: string
}

const SONG_DETAIL_URL = 'https://app.c.nf.migu.cn/resource/song/by-contentids/v2.0'
const CONTENT_ID_PATTERN = /^\d{6,32}$/
const META_TIMEOUT_MS = 2000
const META_CACHE_TTL_MS = 60 * 60 * 1000
const META_FAILURE_TTL_MS = 60 * 1000
const META_CACHE_MAX = 500

interface MetaCacheEntry {
  expireAt: number
  meta: MiguSongMeta | null
}

const metaCache = new Map<string, MetaCacheEntry>()
const metaInflight = new Map<string, Promise<MiguSongMeta | null>>()

/** 判断歌曲是否为 VIP（与咪咕 showTags 口径一致） */
export function isVipSong(song: any): boolean {
  if (typeof song?.isVip === 'boolean') return song.isVip
  if (Array.isArray(song?.showTags) && song.showTags.includes('vip')) return true
  return (
    Array.isArray(song?.audioFormats) &&
    song.audioFormats.some(
      (format: any) => Array.isArray(format?.showTags) && format.showTags.includes('vip')
    )
  )
}

function trimMetaCache() {
  while (metaCache.size > META_CACHE_MAX) {
    const oldestKey = metaCache.keys().next().value
    if (oldestKey === undefined) break
    metaCache.delete(oldestKey)
  }
}

function parseMiguSongMeta(response: any): MiguSongMeta | null {
  const list = Array.isArray(response?.data)
    ? response.data
    : response?.data && typeof response.data === 'object'
      ? [response.data]
      : []
  const song = list.find((item: any) => item && typeof item === 'object' && item.contentId)
  if (!song) return null
  return {
    isVip: isVipSong(song),
    copyrightId: typeof song.copyrightId === 'string' ? song.copyrightId.trim() : '',
    ringToneId: typeof song.ringToneId === 'string' ? song.ringToneId.trim() : ''
  }
}

/** 查询咪咕歌曲详情元数据，带内存缓存与并发合并；查询失败返回 null 不阻断播放 */
export async function getMiguSongMeta(contentId: string): Promise<MiguSongMeta | null> {
  const id = String(contentId ?? '').trim()
  if (!CONTENT_ID_PATTERN.test(id)) return null
  const now = getServerTimestamp()
  const cached = metaCache.get(id)
  if (cached && cached.expireAt > now) return cached.meta
  const inflight = metaInflight.get(id)
  if (inflight) return inflight

  const task = (async (): Promise<MiguSongMeta | null> => {
    let meta: MiguSongMeta | null = null
    try {
      const response: any = await $fetch(SONG_DETAIL_URL, {
        params: { contentId: id },
        timeout: META_TIMEOUT_MS
      })
      meta = parseMiguSongMeta(response)
    } catch (error) {
      console.warn('[migu-song-meta] 获取咪咕歌曲元数据失败:', error)
    }
    metaCache.set(id, {
      meta,
      expireAt: getServerTimestamp() + (meta ? META_CACHE_TTL_MS : META_FAILURE_TTL_MS)
    })
    trimMetaCache()
    return meta
  })()

  metaInflight.set(id, task)
  try {
    return await task
  } finally {
    metaInflight.delete(id)
  }
}

function splitMiguUrl(rawUrl: string): { path: string; query: string } {
  const value = String(rawUrl || '').trim()
  const queryIndex = value.indexOf('?')
  const rawPath = queryIndex >= 0 ? value.slice(0, queryIndex) : value
  const query = queryIndex >= 0 ? value.slice(queryIndex + 1) : ''
  let path = rawPath
  try {
    path = decodeURIComponent(rawPath)
  } catch {
    // 路径编码损坏时保留原值
  }
  return { path, query }
}

function joinMiguUrl(parts: { path: string; query: string }): string {
  const joined = parts.query ? `${parts.path}?${parts.query}` : parts.path
  return joined.replace(/^http:\/\//, 'https://')
}

/** 解码咪咕 CDN 路径并统一为 https，保留查询参数 */
export function normalizeMiguCdnUrl(rawUrl: string): string {
  return joinMiguUrl(splitMiguUrl(rawUrl))
}

/** 将咪咕彩铃/振铃跳转地址转换为对应普通音质歌曲路径 */
export function convertMiguRingtoneUrlToSongUrl(rawUrl: string): string {
  const parts = splitMiguUrl(rawUrl)
  const path = parts.path
    .replace('彩铃/6_mp3-128kbps', '标清高清/MP3_128_16_Stero')
    .replace('振铃/3_mp3-128kbps', '标清高清/MP3_128_16_Stero')
  return joinMiguUrl({ path, query: parts.query })
}
