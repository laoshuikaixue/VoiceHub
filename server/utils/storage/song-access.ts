import { and, eq, gte, lt } from 'drizzle-orm'
import { getRouterParam, setHeader, type H3Event } from 'h3'
import { db } from '~/drizzle/db'
import { schedules, songs, storageFiles, systemSettings } from '~/drizzle/schema'
import { addDaysToString, getBeijingDateString } from '~/utils/timeUtils'
import { getServerDate } from '../serverTime'
import { parseScheduleDateQuery } from '../schedule-date-query'
import { createApiError } from '../apiError'
import { SERVER_ERROR_CODES as codes } from '../../config/constants'
import { loadSongStorageConfig } from './settings'
import { songStoragePlayback } from './song-storage'
import { probeStorageObject } from './file-verify'
import { storageRequest } from './file-upload'

export async function refreshSongStoragePlayback(event: H3Event, openApi = false) {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const rawId = getRouterParam(event, 'id') || ''
  if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(Number(rawId))) throw createApiError(400, codes.SONG_INVALID_ID, '歌曲 ID 无效')
  if (openApi && !event.context.apiKey) throw createApiError(401, codes.AUTH_UNAUTHORIZED, '请先认证')
  const id = Number(rawId)
  const [song] = await db.select().from(songs).where(eq(songs.id, id)).limit(1)
  if (!song) throw createApiError(404, codes.SONG_NOT_FOUND, '歌曲不存在')
  // 登录用户与开放 API 沿用歌曲列表准入；匿名访问只能续签公开可见排期中的歌曲。
  if (!openApi && !event.context.user) {
    const [settings] = await db.select({ before: systemSettings.scheduleDaysBefore, after: systemSettings.scheduleDaysAfter,
      beforeEnabled: systemSettings.scheduleDaysBeforeEnabled, afterEnabled: systemSettings.scheduleDaysAfterEnabled }).from(systemSettings).limit(1)
    const clampDays = (value: unknown) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 730 ? Number(value) : 1
    const today = getBeijingDateString(getServerDate())
    const conditions = [eq(schedules.songId, id), eq(schedules.isDraft, false)]
    if (settings?.beforeEnabled) conditions.push(gte(schedules.playDate,
      parseScheduleDateQuery(addDaysToString(today, -clampDays(settings.before)))!.startOfDay))
    if (settings?.afterEnabled) conditions.push(lt(schedules.playDate,
      parseScheduleDateQuery(addDaysToString(today, clampDays(settings.after) + 1))!.startOfDay))
    const [published] = await db.select({ id: schedules.id }).from(schedules).where(and(...conditions)).limit(1)
    if (!published) throw createApiError(404, codes.SONG_NOT_FOUND, '歌曲不可见')
  }
  if (!song.storageKey) throw createApiError(400, codes.STORAGE_FILE_INVALID, '歌曲未绑定存储文件')
  const config = await loadSongStorageConfig()
  // 原地登记的成品没有独立副本，续签前复核 ETag，拦截预签名有效期内的覆盖。
  const [file] = await db.select().from(storageFiles).where(eq(storageFiles.objectKey, song.storageKey)).limit(1)
  if (file && file.temporaryKey && file.objectKey === file.temporaryKey && config && file.etag && file.size) {
    const current = await probeStorageObject(config, file.objectKey, { expectedSize: file.size, contentType: file.contentType }, storageRequest)
    if (current.etag !== file.etag) throw createApiError(409, codes.STORAGE_FILE_CONFLICT, '存储文件内容已变更，请重新上传')
  }
  const playback = songStoragePlayback(song, config, getServerDate())
  if (!playback.playUrl) throw createApiError(400, codes.SONG_STORAGE_NOT_CONFIGURED, '存储文件不可用')
  return { songId: id, ...playback }
}
