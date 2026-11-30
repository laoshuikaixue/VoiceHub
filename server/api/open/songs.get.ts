import { createError, defineEventHandler, getQuery } from 'h3'
import { db } from '~/drizzle/db'
import { playTimes, schedules, songs, systemSettings, users, votes } from '~/drizzle/schema'
import { and, asc, count, desc, eq, inArray, like, or } from 'drizzle-orm'
import { formatDateTime } from '~/utils/timeUtils'
import {
  buildNameToUsersMap,
  formatDisambiguatedNameFromMap
} from '~~/server/utils/userDisplayName'
import { applySubmissionAnonymity, maskSongInfo, type MaskableSong } from '~~/server/utils/studentMask'
import { getServerDate } from '~~/server/utils/serverTime'
import { loadSongStorageConfig } from '~~/server/utils/storage/settings'
import { resolveSongPlayUrl } from '~~/server/utils/storage/song-storage'

export default defineEventHandler(async (event) => {
  try {
    const query = getQuery(event)
    const apiKey = event.context.apiKey

    // API认证中间件已经验证了权限，这里只需要确保有API Key信息
    if (!apiKey) {
      throw createError({
        statusCode: 401,
        message: 'API认证失败'
      })
    }

    const search = (query.search as string) || ''
    const semester = (query.semester as string) || ''
    const grade = (query.grade as string) || ''
    const played = query.played as string // 'true', 'false', 或空字符串
    const scheduled = query.scheduled as string // 'true', 'false', 或空字符串
    const page = parseInt(query.page as string) || 1
    const limit = Math.min(parseInt(query.limit as string) || 20, 100) // 最大100条
    const sortBy = (query.sortBy as string) || 'createdAt'
    const sortOrder = (query.sortOrder as string) || 'desc'

    // 构建查询条件
    const conditions = []

    if (search) {
      conditions.push(or(like(songs.title, `%${search}%`), like(songs.artist, `%${search}%`)))
    }

    if (semester) {
      conditions.push(eq(songs.semester, semester))
    }

    if (grade) {
      conditions.push(eq(users.grade, grade))
      // 开放 API 无投稿人视角：按年级筛选时排除匿名投稿，避免反推年级
      conditions.push(eq(songs.submissionAnonymous, false))
    }

    if (played === 'true') {
      conditions.push(eq(songs.played, true))
    } else if (played === 'false') {
      conditions.push(eq(songs.played, false))
    }

    const whereCondition = conditions.length > 0 ? and(...conditions) : undefined

    // 计算偏移量
    const offset = (page - 1) * limit

    // 查询歌曲总数
    const totalResult = await db
      .select({ count: count() })
      .from(songs)
      .leftJoin(users, eq(songs.requesterId, users.id))
      .where(whereCondition)
    const total = totalResult[0]?.count || 0

    // 获取歌曲数据
    const songsData = await db
      .select({
        id: songs.id,
        title: songs.title,
        artist: songs.artist,
        played: songs.played,
        playedAt: songs.playedAt,
        semester: songs.semester,
        createdAt: songs.createdAt,
        updatedAt: songs.updatedAt,
        cover: songs.cover,
        playUrl: songs.playUrl,
        storageKey: songs.storageKey,
        musicPlatform: songs.musicPlatform,
        musicId: songs.musicId,
        durationSeconds: songs.durationSeconds,
        preferredPlayTimeId: songs.preferredPlayTimeId,
        submissionAnonymous: songs.submissionAnonymous,
        requester: {
          id: users.id,
          name: users.name,
          grade: users.grade,
          class: users.class
        }
      })
      .from(songs)
      .leftJoin(users, eq(songs.requesterId, users.id))
      .where(whereCondition)
      .orderBy(
        sortBy === 'createdAt'
          ? sortOrder === 'desc'
            ? desc(songs.createdAt)
            : asc(songs.createdAt)
          : sortBy === 'title'
            ? sortOrder === 'desc'
              ? desc(songs.title)
              : asc(songs.title)
            : sortBy === 'artist'
              ? sortOrder === 'desc'
                ? desc(songs.artist)
                : asc(songs.artist)
              : sortBy === 'playedAt'
                ? sortOrder === 'desc'
                  ? desc(songs.playedAt)
                  : asc(songs.playedAt)
                : desc(songs.createdAt)
      )
      .limit(limit)
      .offset(offset)

    // 获取每首歌的投票数
    const songIds = songsData.map((song) => song.id)
    const voteCountsQuery =
      songIds.length > 0
        ? await db
            .select({
              songId: votes.songId,
              count: count(votes.id)
            })
            .from(votes)
            .where(inArray(votes.songId, songIds))
            .groupBy(votes.songId)
        : []

    const voteCounts = new Map(voteCountsQuery.map((v) => [v.songId, v.count]))

    // 获取每首歌的排期状态
    // 只查询已发布的排期，草稿不算作已排期
    const schedulesQuery =
      songIds.length > 0
        ? await db
            .select({
              songId: schedules.songId
            })
            .from(schedules)
            .where(and(inArray(schedules.songId, songIds), eq(schedules.isDraft, false)))
        : []

    const scheduledSongs = new Set(schedulesQuery.map((s) => s.songId))

    // 获取期望播放时段信息
    const playTimesQuery = await db.select().from(playTimes)

    const playTimesMap = new Map(playTimesQuery.map((pt) => [pt.id, pt]))

    // 获取所有用户的姓名列表，用于检测同名用户
    const allUsers = await db
      .select({
        id: users.id,
        name: users.name,
        grade: users.grade,
        class: users.class,
        status: users.status
      })
      .from(users)

    // 仅在读用户参与重名统计
    const nameToUsers = buildNameToUsersMap(allUsers)

    const storageConfig = await loadSongStorageConfig()
    const storageNow = getServerDate()

    // 转换数据格式
    let formattedSongs = songsData.map((song) => {
      // 投稿人姓名按在读同名用户做消歧
      const requesterName = formatDisambiguatedNameFromMap(song.requester, nameToUsers)

      // 创建歌曲对象
      const songObject: any = {
        id: song.id,
        title: song.title,
        artist: song.artist,
        requester: requesterName,
        requesterId: song.requester?.id,
        voteCount: voteCounts.get(song.id) || 0,
        played: song.played,
        playedAt: song.playedAt,
        playedAtFormatted: song.playedAt ? formatDateTime(song.playedAt) : null,
        semester: song.semester,
        createdAt: song.createdAt,
        updatedAt: song.updatedAt,
        requestedAt: formatDateTime(song.createdAt),
        scheduled: scheduledSongs.has(song.id),
        cover: song.cover || null,
        musicPlatform: song.musicPlatform || null,
        musicId: song.musicId || null,
        durationSeconds: song.durationSeconds || null,
        playUrl: resolveSongPlayUrl(
          { playUrl: song.playUrl, storageKey: song.storageKey },
          storageConfig,
          { now: storageNow }
        ),
        preferredPlayTimeId: song.preferredPlayTimeId,
        submissionAnonymous: song.submissionAnonymous === true
      }

      // 添加期望播放时段相关字段
      if (song.preferredPlayTimeId) {
        const preferredPlayTime = playTimesMap.get(song.preferredPlayTimeId)
        if (preferredPlayTime) {
          songObject.preferredPlayTime = {
            id: preferredPlayTime.id,
            name: preferredPlayTime.name,
            startTime: preferredPlayTime.startTime,
            endTime: preferredPlayTime.endTime,
            enabled: preferredPlayTime.enabled
          }
        }
      }

      return songObject
    })

    // 匿名投稿：开放 API 与站点对外展示保持一致，不返回真实投稿人
    const [settings] = await db
      .select({ hideStudentInfo: systemSettings.hideStudentInfo })
      .from(systemSettings)
      .limit(1)
    if (settings?.hideStudentInfo !== false) {
      formattedSongs.forEach((song) => maskSongInfo(song))
    }

    // 匿名投稿不把投稿人置空，由 studentMask 回填「匿名投稿」文案
    applySubmissionAnonymity(formattedSongs as MaskableSong[], { event })

    // 如果需要按排期状态筛选
    if (scheduled === 'true') {
      formattedSongs = formattedSongs.filter((song) => song.scheduled)
    } else if (scheduled === 'false') {
      formattedSongs = formattedSongs.filter((song) => !song.scheduled)
    }

    // 如果按投票数排序，需要重新排序
    if (sortBy === 'votes') {
      formattedSongs.sort((a, b) => {
        const diff = sortOrder === 'desc' ? b.voteCount - a.voteCount : a.voteCount - b.voteCount
        if (diff === 0) {
          // 投票数相同时，按提交时间排序（较早提交的优先）
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        }
        return diff
      })
    }

    const result = {
      success: true,
      data: {
        songs: formattedSongs,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit)
        }
      }
    }

    return result
  } catch (error: any) {
    console.error('[Open API] 获取歌曲列表失败:', error)

    if (error.statusCode) {
      throw error
    } else {
      throw createError({
        statusCode: 500,
        message: '获取歌曲列表失败'
      })
    }
  }
})
