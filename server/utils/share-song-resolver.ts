/**
 * 分享链接导入：解析分享文本，按平台取歌曲详情，输出与投稿页搜索结果同形的条目。
 */
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { enabledCatalog } from '~~/server/utils/music-source-plugins/resolver'
import { wyEapiRequest } from '~~/server/utils/native_wy'
import {
  createTxSongDetailBody,
  normalizeTxMusicId,
  txRequest,
  TX_MUSICU_URL
} from '~~/server/utils/native_tx'
import { biConvertSong, type BilibiliVideoPage } from '~~/server/utils/native_bilibili'
import { isVipSong } from '~~/server/utils/migu-song-meta'
import {
  detectSharePlatform,
  extractBilibiliBvid,
  extractMiguSongId,
  extractNeteaseSongId,
  extractShareUrl,
  extractTencentSongId,
  followShortLink,
  isShortLink,
  type SharePlatform
} from '~~/server/utils/share-link'

/** 投稿页可用的搜索结果条目。 */
export interface ShareSongResult {
  id: string
  musicId: string
  title: string
  artist: string
  cover: string
  album: string
  albumId?: string
  duration: number
  musicPlatform: SharePlatform
  actualMusicPlatform: SharePlatform
  sourceInfo: Record<string, unknown>
  pages?: BilibiliVideoPage[]
  isVip?: boolean
  copyrightId?: string
  ringToneId?: string
}

export interface ResolvedShareSong {
  platform: SharePlatform
  result: ShareSongResult
}

/** 秒数转 biConvertSong 期望的 "mm:ss"。 */
function formatBilibiliDuration(seconds: unknown): string {
  const total = typeof seconds === 'number' && seconds > 0 ? Math.floor(seconds) : 0
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

async function fetchNeteaseSong(songId: string): Promise<ShareSongResult> {
  const response: any = await wyEapiRequest('/api/v3/song/detail', {
    // v3 song/detail 的 c 必须是对象数组 JSON：[{"id":123}]
    c: JSON.stringify([{ id: Number(songId) }]),
    ids: `[${songId}]`
  })
  const song = response?.code === 200 && Array.isArray(response.songs) ? response.songs[0] : null
  if (!song?.id) {
    throw createApiError(502, SERVER_ERROR_CODES.SHARE_LINK_RESOLVE_FAILED, '未获取到歌曲信息')
  }
  const id = String(song.id)
  return {
    id,
    musicId: id,
    title: song.name || '',
    artist: Array.isArray(song.ar) ? song.ar.map((item: any) => item.name).filter(Boolean).join('/') : '',
    cover: song.al?.picUrl || '',
    album: song.al?.name || '',
    albumId: song.al?.id,
    // 网易云详情时长为毫秒，由前端 normalizeDurationToSeconds 按平台换算
    duration: song.dt || 0,
    musicPlatform: 'netease',
    actualMusicPlatform: 'netease',
    sourceInfo: {
      source: 'netease-backup',
      originalId: id
    }
  }
}

async function fetchTencentSong(songId: string): Promise<ShareSongResult> {
  const normalized = normalizeTxMusicId(songId)
  const response: any = await txRequest(TX_MUSICU_URL, createTxSongDetailBody(normalized))
  const track = response?.req?.data?.track_info
  if (!track?.mid) {
    throw createApiError(502, SERVER_ERROR_CODES.SHARE_LINK_RESOLVE_FAILED, '未获取到歌曲信息')
  }
  const id = String(track.mid)
  return {
    id,
    musicId: id,
    title: track.name || track.title || '',
    artist: Array.isArray(track.singer)
      ? track.singer.map((item: any) => item.name).filter(Boolean).join('/')
      : '',
    cover: track.album?.mid
      ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${track.album.mid}.jpg`
      : '',
    album: track.album?.name || '',
    albumId: track.album?.mid,
    duration: Number(track.interval || 0),
    musicPlatform: 'tencent',
    actualMusicPlatform: 'tencent',
    sourceInfo: {
      source: 'vkeys-v3',
      originalId: id,
      originalSongId: track.id != null ? String(track.id) : undefined,
      mid: id,
      strMediaMid: track.file?.media_mid || id
    }
  }
}

async function fetchBilibiliSong(bvid: string): Promise<ShareSongResult> {
  const response: any = await $fetch('https://api.bilibili.com/x/web-interface/view', {
    method: 'GET',
    params: { bvid },
    headers: { Referer: 'https://www.bilibili.com/', Cookie: 'buvid3=0' },
    timeout: 8000,
    retry: false
  })
  const data = response?.data
  if (!data?.bvid) {
    throw createApiError(502, SERVER_ERROR_CODES.SHARE_LINK_RESOLVE_FAILED, '未获取到歌曲信息')
  }
  const track = biConvertSong({
    id: data.aid,
    bvid: data.bvid,
    title: data.title || '',
    author: data.owner?.name || '',
    pic: data.pic || '',
    duration: formatBilibiliDuration(data.duration)
  }, data.pages || [])
  return {
    id: track.id,
    musicId: track.id,
    title: track.title,
    artist: track.artist,
    cover: track.cover,
    album: track.album,
    duration: track.duration,
    musicPlatform: 'bilibili',
    actualMusicPlatform: 'bilibili',
    pages: track.pages,
    sourceInfo: {
      source: 'bilibili',
      originalId: track.id
    }
  }
}

async function fetchMiguSong(songId: string): Promise<ShareSongResult> {
  const response: any = await $fetch('https://app.c.nf.migu.cn/resource/song/by-contentids/v2.0', {
    params: { contentId: songId },
    timeout: 10000,
    retry: false
  })
  const song = Array.isArray(response?.data) ? response.data[0] : response?.data
  if (!song?.contentId && !song?.songName && !song?.name) {
    throw createApiError(502, SERVER_ERROR_CODES.SHARE_LINK_RESOLVE_FAILED, '未获取到歌曲信息')
  }
  const id = String(song.contentId || songId)
  const img = song.img2 || song.img3 || song.img1 || ''
  const cover = typeof img === 'string' && img
    ? (/^https?:/.test(img) ? img : `https://d.musicapp.migu.cn${img}`)
    : ''
  const isVip = isVipSong(song)
  const copyrightId = typeof song.copyrightId === 'string' ? song.copyrightId : ''
  const ringToneId = typeof song.ringToneId === 'string' ? song.ringToneId : ''
  return {
    id,
    musicId: id,
    title: song.songName || song.name || '',
    artist: Array.isArray(song.singerList)
      ? song.singerList.map((item: any) => item.name).filter(Boolean).join('/')
      : '',
    cover,
    album: song.album || song.albumName || '',
    albumId: song.albumId || '',
    duration: Number(song.duration || 0),
    musicPlatform: 'migu',
    actualMusicPlatform: 'migu',
    isVip,
    copyrightId,
    ringToneId,
    sourceInfo: {
      source: 'migu',
      originalId: id,
      isVip,
      copyrightId,
      ringToneId,
      types: Array.isArray(song.audioFormats)
        ? song.audioFormats.map((format: any) => format.formatType)
        : ['PQ']
    }
  }
}

/**
 * 解析分享文本为可投稿的歌曲条目。
 * 仅接受已知音源域名，短链只按白名单逐跳跟随。
 */
export async function resolveShareSong(text: string): Promise<ResolvedShareSong> {
  const platform = detectSharePlatform(text)
  if (!platform) {
    throw createApiError(400, SERVER_ERROR_CODES.SHARE_LINK_INVALID, '无法识别的分享链接')
  }
  if (!(await enabledCatalog(platform))) {
    throw createApiError(400, SERVER_ERROR_CODES.SHARE_LINK_PLATFORM_DISABLED, '该音源已被站点停用')
  }

  const shareUrl = extractShareUrl(text) ?? ''
  const finalUrl = isShortLink(shareUrl) ? await followShortLink(shareUrl) : shareUrl
  const songId = platform === 'netease'
    ? extractNeteaseSongId(finalUrl)
    : platform === 'tencent'
      ? extractTencentSongId(finalUrl)
      : platform === 'migu'
        ? extractMiguSongId(finalUrl)
        : extractBilibiliBvid(finalUrl)

  if (!songId) {
    throw createApiError(400, SERVER_ERROR_CODES.SHARE_LINK_INVALID, '分享链接中未找到歌曲标识')
  }

  try {
    const result = platform === 'netease'
      ? await fetchNeteaseSong(songId)
      : platform === 'tencent'
        ? await fetchTencentSong(songId)
        : platform === 'migu'
          ? await fetchMiguSong(songId)
          : await fetchBilibiliSong(songId)
    if (!result.title) {
      throw createApiError(502, SERVER_ERROR_CODES.SHARE_LINK_RESOLVE_FAILED, '未获取到歌曲信息')
    }
    return { platform, result }
  } catch (error: any) {
    const code = error?.data?.code || error?.statusMessage || error?.code
    if (code === SERVER_ERROR_CODES.SHARE_LINK_RESOLVE_FAILED) throw error
    throw createApiError(502, SERVER_ERROR_CODES.SHARE_LINK_RESOLVE_FAILED, '歌曲信息获取失败')
  }
}
