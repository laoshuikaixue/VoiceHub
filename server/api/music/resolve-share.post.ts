import { defineEventHandler, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { resolveShareSong } from '~~/server/utils/share-song-resolver'
import { checkDistributedRateLimit } from '~~/server/utils/rateLimiter'
import { getClientIP } from '~~/server/utils/ip-utils'

/** 解析音乐分享链接，返回投稿页可用的单曲条目。 */
export default defineEventHandler(async (event) => {
  const userId = event.context?.user?.id
  const keys = userId ? [`user:${userId}`, `ip:${getClientIP(event)}`] : [`ip:${getClientIP(event)}`]
  for (const key of keys) {
    const rate = await checkDistributedRateLimit(`music:resolve-share:${key}`, 20, 60000)
    if (!rate.isAllowed) {
      throw createApiError(429, SERVER_ERROR_CODES.COMMON_RATE_LIMITED_SECONDS, '请求过于频繁，请稍后再试', { params: [60] })
    }
  }

  const body = await readBody(event)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text || text.length > 500) {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '分享内容无效')
  }

  const { platform, result } = await resolveShareSong(text)
  return { success: true, platform, result }
})
