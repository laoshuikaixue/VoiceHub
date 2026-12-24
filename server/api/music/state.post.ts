import { createError, defineEventHandler, readBody } from 'h3'
import { broadcastMusicState, broadcastSongChange } from './websocket'
import { isServerlessRuntime } from '~~/server/utils/serverless-runtime'
import { getServerTimestamp } from '~~/server/utils/serverTime'
import { checkDistributedRateLimit } from '~~/server/utils/rateLimiter'
import { getClientIP } from '~~/server/utils/ip-utils'
import { isSameOriginCookieWriteRequest } from '~~/server/utils/request-utils'

const sanitizeText = (value: unknown, maxLength: number): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : ''

const sanitizeCoverUrl = (value: unknown): string => {
  const raw = sanitizeText(value, 2048)
  if (!raw) return ''
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? raw : ''
  } catch {
    return ''
  }
}

const sanitizeOptionalInt = (value: unknown): number | undefined => {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

export default defineEventHandler(async (event) => {
  // serverless 下客户端不会建立 SSE 连接（服务端已 410 拦截），广播只在内存内、必然无接收方，直接空操作
  if (isServerlessRuntime()) {
    return { success: true, noop: true }
  }

  const config = useRuntimeConfig(event)
  const configuredHost = typeof config.public?.host === 'string' ? config.public.host : ''
  if (!isSameOriginCookieWriteRequest(event, configuredHost)) {
    throw createError({
      statusCode: 403,
      message: '跨站请求被拒绝'
    })
  }

  const rate = await checkDistributedRateLimit(`music:state:${getClientIP(event)}`, 60, 60000)
  if (!rate.isAllowed) {
    throw createError({
      statusCode: 429,
      message: '请求过于频繁，请稍后再试'
    })
  }

  try {
    const body = await readBody(event)

    // 验证请求数据
    if (!body || typeof body !== 'object') {
      throw createError({
        statusCode: 400,
        message: '无效的请求数据'
      })
    }

    const { type, data } = body

    switch (type) {
      case 'state_update':
        // 音乐状态更新
        if (data && typeof data === 'object') {
          const musicState = {
            songId: sanitizeOptionalInt(data.songId),
            isPlaying: Boolean(data.isPlaying),
            position: Math.max(0, Number(data.position) || 0),
            duration: Math.max(0, Number(data.duration) || 0),
            volume: Math.min(1, Math.max(0, Number(data.volume) || 1)),
            playlistIndex: sanitizeOptionalInt(data.playlistIndex),
            timestamp: getServerTimestamp()
          }

          // 广播状态更新
          broadcastMusicState(musicState)

          return {
            success: true,
            message: '音乐状态已更新'
          }
        }
        break

      case 'song_change':
        // 歌曲切换
        if (data && typeof data === 'object') {
          const songInfo = {
            songId: sanitizeOptionalInt(data.songId),
            title: sanitizeText(data.title, 200),
            artist: sanitizeText(data.artist, 200),
            cover: sanitizeCoverUrl(data.cover),
            duration: Math.max(0, Number(data.duration) || 0),
            playlistIndex: sanitizeOptionalInt(data.playlistIndex),
            timestamp: getServerTimestamp()
          }

          // 广播歌曲切换
          broadcastSongChange(songInfo)

          return {
            success: true,
            message: '歌曲切换已广播'
          }
        }
        break

      case 'position_update':
        // 播放位置更新
        if (data && typeof data === 'object') {
          const positionState = {
            songId: sanitizeOptionalInt(data.songId),
            isPlaying: Boolean(data.isPlaying),
            position: Math.max(0, Number(data.position) || 0),
            duration: Math.max(0, Number(data.duration) || 0),
            volume: Math.min(1, Math.max(0, Number(data.volume) || 1)),
            timestamp: getServerTimestamp()
          }

          // 广播位置更新
          broadcastMusicState(positionState)

          return {
            success: true,
            message: '播放位置已更新'
          }
        }
        break

      default:
        throw createError({
          statusCode: 400,
          message: '不支持的操作类型'
        })
    }

    throw createError({
      statusCode: 400,
      message: '无效的请求数据'
    })
  } catch (error: any) {
    console.error('Music state update error:', error)

    if (error.statusCode) {
      throw error
    }

    throw createError({
      statusCode: 500,
      message: '服务器内部错误'
    })
  }
})
