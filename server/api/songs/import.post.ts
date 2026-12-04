import { hasAdminPermission } from '~~/app/utils/admin-permissions'
import { defineEventHandler, createError, readBody } from 'h3'
import { db } from '~/drizzle/db'
import { songs, semesters, songBlacklists } from '~/drizzle/schema'
import { eq, inArray, and, asc, sql } from 'drizzle-orm'
import { createApiError } from '~~/server/utils/apiError'
import { getServerDate } from '~~/server/utils/serverTime'
import { backfillMissingSongDurations } from '~~/server/services/durationValidationService'
import { normalizeStoredDuration } from '~~/server/utils/song-duration-policy'
import { matchBlacklistGenre, matchBlacklistLanguage, resolveSongTypes } from '~~/server/utils/song-type-resolver'
import {
  findExceededGlobalSubmissionLimit,
  getActiveGlobalSubmissionLimits,
  type LimitType
} from '~~/server/utils/submissionLimit'
import { getSystemSettingsCached } from '~~/server/utils/system-settings-helper'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createApiError(401, 'AUTH_LOGIN_REQUIRED', '需要登录')
  }

  const body = await readBody(event)
  const { songIds } = body

  if (!songIds || !Array.isArray(songIds) || songIds.length === 0) {
    throw createApiError(400, 'SONG_SELECT_TO_IMPORT', '请选择要导入的歌曲')
  }

  // 获取当前活跃学期
  const activeSemester = await db
    .select()
    .from(semesters)
    .where(eq(semesters.isActive, true))
    .limit(1)
    .then((res) => res[0])

  const currentSemesterName = activeSemester?.name

  if (!currentSemesterName) {
    throw createApiError(400, 'SONG_NO_ACTIVE_SEMESTER_IMPORT', '系统未设置当前活跃学期，无法导入歌曲。请联系管理员先设置活跃学期。')
  }

  // 获取原始歌曲数据，确保只能获取自己投稿的歌曲，并按创建时间排序
  const originalSongs = await db
    .select()
    .from(songs)
    .where(
      and(
        inArray(songs.id, songIds),
        eq(songs.requesterId, user.id) // 强制检查所有权
      )
    )
    .orderBy(asc(songs.createdAt)) // 按创建时间正序排列，保持原有顺序

  if (originalSongs.length === 0) {
    return { success: true, count: 0, results: { total: 0, success: 0, failed: 0, details: [] } }
  }

  // 获取黑名单
  const blacklistItems = await db
    .select()
    .from(songBlacklists)
    .where(eq(songBlacklists.isActive, true))

  // 获取当前学期已存在的歌曲，用于排重
  const existingSongs = await db
    .select({
      title: songs.title,
      artist: songs.artist
    })
    .from(songs)
    .where(eq(songs.semester, currentSemesterName))

  const existingSet = new Set(
    existingSongs.map((s) => `${s.title.toLowerCase().trim()}|${s.artist.toLowerCase().trim()}`)
  )

  const results = {
    total: originalSongs.length,
    success: 0,
    failed: 0,
    details: [] as string[]
  }

  const songsToInsert: (typeof songs.$inferInsert)[] = []
  const now = getServerDate()

  for (const song of originalSongs) {
    const songKey = `${song.title.toLowerCase().trim()}|${song.artist.toLowerCase().trim()}`

    // 1. 检查是否重复
    if (existingSet.has(songKey)) {
      results.failed++
      results.details.push(`《${song.title}》: 当前学期已存在，跳过`)
      continue
    }

    // 2. 检查黑名单
    const songFullName = `${song.title} - ${song.artist || ''}`.toLowerCase()
    let isBlocked = false
    let blockReason = ''

    // 语种/曲风懒解析：首次遇到类型项才请求音源，已被歌名/关键词拦截的歌曲不触发外部请求
    let songTypes: Awaited<ReturnType<typeof resolveSongTypes>> = null
    let typesResolved = false

    for (const item of blacklistItems) {
      if (item.type === 'SONG') {
        if (songFullName.includes(item.value.toLowerCase())) {
          isBlocked = true
          blockReason = item.reason || '黑名单歌曲'
          break
        }
      } else if (item.type === 'KEYWORD') {
        if (songFullName.includes(item.value.toLowerCase())) {
          isBlocked = true
          blockReason = item.reason || '包含违规关键词'
          break
        }
      } else if (item.type === 'LANGUAGE') {
        // 解析失败或平台不支持时返回 null，类型黑名单放行
        if (!typesResolved) {
          songTypes = await resolveSongTypes(song.musicPlatform, song.musicId)
          typesResolved = true
        }
        if (songTypes && matchBlacklistLanguage(item.value, songTypes.languages)) {
          isBlocked = true
          blockReason = item.reason || `语种「${item.value}」已被加入黑名单`
          break
        }
      } else if (item.type === 'GENRE') {
        if (!typesResolved) {
          songTypes = await resolveSongTypes(song.musicPlatform, song.musicId)
          typesResolved = true
        }
        if (songTypes && matchBlacklistGenre(item.value, songTypes.genres)) {
          isBlocked = true
          blockReason = item.reason || `曲风「${item.value}」已被加入黑名单`
          break
        }
      }
    }

    if (isBlocked) {
      results.failed++
      results.details.push(`《${song.title}》: ${blockReason}，跳过`)
      continue
    }

    // 3. 准备插入数据
    songsToInsert.push({
      title: song.title,
      artist: song.artist,
      requesterId: user.id, // 强制使用当前登录用户的ID
      played: false,
      playedAt: null,
      semester: currentSemesterName,
      preferredPlayTimeId: null, // 重置偏好时间
      cover: song.cover,
      // 导入来源是外部歌曲清单，storageKey 指向的对象不受本部署控制，统一丢弃
      playUrl: song.playUrl,
      storageKey: null,
      musicPlatform: song.musicPlatform,
      musicId: song.musicId,
      musicSourceData: song.musicSourceData,
      durationSeconds: normalizeStoredDuration(song.durationSeconds),
      createdAt: now,
      updatedAt: now
    })

    // 将即将插入的歌曲也加入判重集合，防止同一次请求中有重复歌曲
    existingSet.add(songKey)
  }

  // 批量插入
  if (songsToInsert.length > 0) {
    const systemSettingsData = await getSystemSettingsCached()
    const isAdmin = hasAdminPermission(user, 'songs:bypass-limits')
    const activeGlobalLimits = isAdmin
      ? []
      : getActiveGlobalSubmissionLimits(systemSettingsData)

    type InsertedSongRow = {
      id: number
      musicPlatform: string | null
      musicId: string | null
      durationSeconds: number | null
    }
    let insertedSongs: InsertedSongRow[]

    if (activeGlobalLimits.length > 0) {
      // 往期导入同样写入 createdAt=now 的投稿行，会占用全站投稿总量。
      // 与投稿主流程共用 global_submission_limit 咨询锁，在同一事务内按本批数量预留名额，
      // 防止一次批量导入绕过全站限额
      insertedSongs = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('global_submission_limit'))`)

        const exceededLimit = await findExceededGlobalSubmissionLimit(
          tx as any,
          systemSettingsData,
          songsToInsert.length
        )
        if (exceededLimit) {
          const codeMap: Record<LimitType, string> = {
            daily: SERVER_ERROR_CODES.SONG_GLOBAL_DAILY_LIMIT_REACHED,
            weekly: SERVER_ERROR_CODES.SONG_GLOBAL_WEEKLY_LIMIT_REACHED,
            monthly: SERVER_ERROR_CODES.SONG_GLOBAL_MONTHLY_LIMIT_REACHED
          }

          throw createApiError(
            403,
            codeMap[exceededLimit.type],
            `全站投稿总量已达上限（${exceededLimit.limit} 首）`,
            { params: [exceededLimit.limit] }
          )
        }

        return await tx
          .insert(songs)
          .values(songsToInsert)
          .returning({
            id: songs.id,
            musicPlatform: songs.musicPlatform,
            musicId: songs.musicId,
            durationSeconds: songs.durationSeconds
          })
      })
    } else {
      insertedSongs = await db
        .insert(songs)
        .values(songsToInsert)
        .returning({
          id: songs.id,
          musicPlatform: songs.musicPlatform,
          musicId: songs.musicId,
          durationSeconds: songs.durationSeconds
        })
    }

    results.success = insertedSongs.length

    // 往期投稿多数早于时长字段上线，缺失的时长放到响应后的后台任务补齐
    const missingDurationSongs = insertedSongs.filter((song) => song.durationSeconds == null)
    if (missingDurationSongs.length > 0) {
      const durationTask = backfillMissingSongDurations(missingDurationSongs, '往期导入')
      if (typeof event.waitUntil === 'function') {
        event.waitUntil(durationTask)
      } else {
        durationTask.catch((error) => console.error('[往期导入] 后台补齐时长失败:', error))
      }
    }
  }

  return {
    success: true,
    count: results.success,
    results
  }
})
