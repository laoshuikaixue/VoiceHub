import { isBilibiliSong } from './bilibiliSource.ts'

export interface PlaybackSourceLike {
  id?: number | string
  musicPlatform?: string | null
  musicId?: string | null
  playUrl?: string | null
  musicUrl?: string | null
  sourceInfo?: Record<string, any> | null
}

// 歌曲自带直链，空白视为未配置；只接受 http/https，避免 javascript:/data: 等地址进入播放链路
export function getDirectPlayUrl(song: PlaybackSourceLike | null | undefined): string | null {
  const url = typeof song?.playUrl === 'string' ? song.playUrl.trim() : ''
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  } catch {
    return null
  }
  return url
}

// 当前播放地址是否为歌曲自带直链：直链来源不保证 CORS 头，音频元素需按普通资源加载
export function isDirectPlayUrlSource(song: PlaybackSourceLike | null | undefined): boolean {
  const directUrl = getDirectPlayUrl(song)
  if (!directUrl) return false
  return String(song?.musicUrl || '').trim() === directUrl
}

// 有自带直链、B 站视频或平台标识即可进入播放链路
export function hasPlayableSource(song: PlaybackSourceLike | null | undefined): boolean {
  if (!song) return false
  return Boolean(getDirectPlayUrl(song) || isBilibiliSong(song) || (song.musicPlatform && song.musicId))
}
