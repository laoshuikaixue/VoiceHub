import { releaseCardCodeAfterSongWithdrawal } from '~~/server/services/cardCodeLifecycleService'
import { db } from '~/drizzle/db'
import { schedules, songs, votes, requestTimes } from '~/drizzle/schema'
import { eq, sql } from 'drizzle-orm'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { loadSongStorageConfig } from '~~/server/utils/storage/settings'
import { deleteSongStorageObjectIfUnreferenced } from '~~/server/utils/storage/objects'

export default defineEventHandler(async (event) => {
  const user = event.context.user

  const body = await readBody(event)

  if (!body.songId) {
    throw createError({
      statusCode: 400,
      message: '歌曲ID不能为空'
    })
  }

  try {
    let deletedSongSnapshot: { title?: string; artist?: string } | null = null
    let deletedStorageKey: string | null = null

    // 使用事务确保删除操作的原子性
    const result = await db.transaction(async (tx) => {
      // 在事务中重新检查歌曲是否存在
      const songResult = await tx.select().from(songs).where(eq(songs.id, body.songId)).limit(1).for('update')
      const song = songResult[0]

      if (!song) {
        throw createError({
          statusCode: 404,
          message: '歌曲不存在或已被删除'
        })
      }

      console.log(`开始删除歌曲: ${song.title} (ID: ${body.songId})`)
      deletedStorageKey = song.storageKey || null

      // 删除歌曲的所有投票
      const deletedVotes = await tx.delete(votes).where(eq(votes.songId, body.songId))
      console.log(`删除了投票记录`)

      await releaseCardCodeAfterSongWithdrawal(tx, {
        songId: song.id, cardCodeId: song.cardCodeId, operatorId: user.id, removeSong: true
      })
      // 删除歌曲的所有排期
      const deletedSchedules = await tx.delete(schedules).where(eq(schedules.songId, body.songId))
      console.log(`删除了排期记录`)

      // 如果有 hitRequestId，减少对应时段的已接纳数量
      if (song.hitRequestId) {
        try {
          await tx
            .update(requestTimes)
            .set({
              accepted: sql`GREATEST(0, accepted - 1)`
            })
            .where(eq(requestTimes.id, song.hitRequestId))
          console.log(`已减少投稿时段 ${song.hitRequestId} 的接纳数量`)
        } catch (error) {
          console.error(`减少投稿时段接纳数量失败: ${error.message}`)
        }
      }

      // 删除歌曲
      const deletedSong = await tx.delete(songs).where(eq(songs.id, body.songId)).returning()
      const deletedSongData = deletedSong[0]

      console.log(`成功删除歌曲: ${deletedSongData?.title}`)
      deletedSongSnapshot = { title: deletedSongData?.title, artist: deletedSongData?.artist }

      return {
        message: '歌曲已成功删除',
        songId: body.songId,
        deletedVotes: true,
        deletedSchedules: true
      }
    })

    // 删除歌曲后清理存储对象（best-effort，失败不影响删除结果）
    if (deletedStorageKey) {
      const storageConfig = await loadSongStorageConfig()
      if (storageConfig) await deleteSongStorageObjectIfUnreferenced(storageConfig, deletedStorageKey)
    }

    await recordAdminAudit(event, 'song.delete', {
      targetType: 'song',
      targetId: body.songId,
      summary: deletedSongSnapshot ?? {}
    })

    return result
  } catch (error: any) {
    console.error('删除歌曲时发生错误:', error)

    // 如果是已经格式化的错误，直接抛出
    if (error.statusCode) {
      throw error
    }

    // 处理Prisma特定错误
    if (error.code === 'P2025') {
      throw createError({
        statusCode: 404,
        message: '歌曲不存在或已被删除'
      })
    }

    // 其他未知错误
    throw createError({
      statusCode: 500,
      message: '删除歌曲时发生未知错误'
    })
  }
})
