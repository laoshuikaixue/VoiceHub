import { defineEventHandler } from 'h3'
import { db } from '~/drizzle/db'
import { songs, votes, songCollaborators, songReplayRequests } from '~/drizzle/schema'
import { and, count, eq, gte, lt, ne } from 'drizzle-orm'
import { createApiError } from '~~/server/utils/apiError'
import { createBeijingTime, getBeijingDateString } from '~/utils/timeUtils'
import { getServerDate } from '~~/server/utils/serverTime'
import { summarizeYearReview } from '~~/server/utils/yearReview'

export default defineEventHandler(async (event) => {
  // 检查用户是否登录
  const user = event.context.user
  if (!user) {
    throw createApiError(401, 'AUTH_LOGIN_REQUIRED', '请先登录')
  }

  const userId = user.id

  // 按北京时间当前年份筛选
  const now = getServerDate()
  const currentYear = Number(getBeijingDateString(now).slice(0, 4))
  const startOfYear = createBeijingTime(currentYear, 0, 1)
  const endOfYear = createBeijingTime(currentYear + 1, 0, 1)

  try {
    const songWindow = and(
      eq(songs.requesterId, userId),
      gte(songs.createdAt, startOfYear),
      lt(songs.createdAt, endOfYear)
    )
    const [submissions, castVotes, receivedVotes, collaborations, replays] = await Promise.all([
      db
        .select({
          id: songs.id,
          title: songs.title,
          artist: songs.artist,
          cover: songs.cover,
          createdAt: songs.createdAt,
          played: songs.played,
          musicPlatform: songs.musicPlatform,
          durationSeconds: songs.durationSeconds,
          semester: songs.semester
        })
        .from(songs)
        .where(songWindow),
      db
        .select({ createdAt: votes.createdAt })
        .from(votes)
        .where(
          and(
            eq(votes.userId, userId),
            gte(votes.createdAt, startOfYear),
            lt(votes.createdAt, endOfYear)
          )
        ),
      // 获票只统计其他用户的现存年度投票，不返回投票者资料。
      db
        .select({ songId: votes.songId, count: count() })
        .from(votes)
        .innerJoin(songs, eq(songs.id, votes.songId))
        .where(
          and(
            songWindow,
            ne(votes.userId, userId),
            gte(votes.createdAt, startOfYear),
            lt(votes.createdAt, endOfYear)
          )
        )
        .groupBy(votes.songId),
      db
        .selectDistinct({ songId: songCollaborators.songId })
        .from(songCollaborators)
        .innerJoin(songs, eq(songs.id, songCollaborators.songId))
        .where(
          and(
            eq(songCollaborators.userId, userId),
            eq(songCollaborators.status, 'ACCEPTED'),
            gte(songs.createdAt, startOfYear),
            lt(songs.createdAt, endOfYear)
          )
        ),
      db
        .select({ status: songReplayRequests.status })
        .from(songReplayRequests)
        .where(
          and(
            eq(songReplayRequests.userId, userId),
            gte(songReplayRequests.createdAt, startOfYear),
            lt(songReplayRequests.createdAt, endOfYear)
          )
        )
    ])
    const resultData = summarizeYearReview({
      year: currentYear,
      now,
      songs: submissions,
      votes: castVotes,
      receivedVotes,
      collaborations,
      replays
    })

    return {
      success: true,
      data: resultData
    }
  } catch (error) {
    console.error('Error fetching year review:', error)
    throw createApiError(500, 'USER_YEAR_REVIEW_FETCH_FAILED', '获取年度总结失败')
  }
})
