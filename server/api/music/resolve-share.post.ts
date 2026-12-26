import { defineEventHandler, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { resolveShareSong } from '~~/server/utils/share-song-resolver'

/** 解析音乐分享链接，返回投稿页可用的单曲条目。 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text || text.length > 500) {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '分享内容无效')
  }

  const { platform, result } = await resolveShareSong(text)
  return { success: true, platform, result }
})
