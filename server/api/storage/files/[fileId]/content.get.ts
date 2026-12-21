import { eq } from 'drizzle-orm'
import { defineEventHandler, getRouterParam, setHeader, sendRedirect } from 'h3'
import { db } from '~/drizzle/db'
import { storageFiles } from '~/drizzle/schema'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES as codes } from '~~/server/config/constants'
import { getServerDate } from '~~/server/utils/serverTime'
import { loadSongStorageConfig } from '~~/server/utils/storage/settings'
import { resolveSongPlayUrl } from '~~/server/utils/storage/song-storage'
import { storageFileId } from '~~/server/utils/storage/file-store'

// 封面与站点图片通过站内固定地址读取：每次按当前存储配置生成直链或签名地址后跳转。
export default defineEventHandler(async (event) => {
  const id = storageFileId(getRouterParam(event, 'fileId'))
  const [file] = await db.select().from(storageFiles).where(eq(storageFiles.id, id)).limit(1)
  if (!file || !['song-cover', 'site-image'].includes(file.purpose) || !['ready', 'retained'].includes(file.status) || !file.objectKey) {
    throw createApiError(404, codes.STORAGE_FILE_INVALID, '图片文件不存在')
  }
  const url = resolveSongPlayUrl({ storageKey: file.objectKey }, await loadSongStorageConfig(), { now: getServerDate() })
  if (!url) throw createApiError(404, codes.SONG_STORAGE_NOT_CONFIGURED, '图片文件不可用')
  setHeader(event, 'Cache-Control', 'public, max-age=300')
  return sendRedirect(event, url, 302)
})
