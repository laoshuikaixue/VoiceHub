import { db } from '~/drizzle/db'
import { songs, users } from '~/drizzle/schema'
import { and, eq, or } from 'drizzle-orm'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { hasAdminPermission } from '~~/app/utils/admin-permissions'
import { bindSongStorageFile, lockStorage, fileError } from '~~/server/utils/storage/file-store'
import { withPermissionTransaction } from '~~/server/utils/permission-admin'
import { StorageConfigError } from '~~/server/utils/storage/provider'

export default defineEventHandler(async (event) => {
  try {
    // 验证请求方法
    if (event.node.req.method !== 'POST') {
      throw createApiError(405, 'HTTP_METHOD_NOT_ALLOWED', 'Method Not Allowed')
    }

    // 获取已验证的用户信息（由中间件提供）
    const user = event.context.user
    if (!user) {
      throw createApiError(401, 'AUTH_UNAUTHORIZED_ACCESS', '未授权访问')
    }
    // 路由守卫已按 LEGACY 规则要求 songs:write；显式复核避免守卫表调整后静默放行上传绑定
    if (!hasAdminPermission(user, 'songs:write')) {
      throw createApiError(403, SERVER_ERROR_CODES.COMMON_INSUFFICIENT_PERMISSION, '没有歌曲管理权限')
    }

    // 获取请求体
    const body = await readBody(event)
    const musicSourceData = body.selectionToken
      ? (await import('~~/server/utils/music-source-plugins/resolver')).readSelection(body.selectionToken, user.id, body.musicPlatform, body.musicId)
      : null
    const {
      title,
      artist,
      requester,
      semester,
      musicPlatform,
      musicId,
      cover,
      playUrl,
      storageKey,
      durationSeconds,
      preferredPlayTimeId
    } = body

    // 验证必填字段
    if (!title || !artist) {
      throw createApiError(400, SERVER_ERROR_CODES.SONG_TITLE_ARTIST_REQUIRED, 'Title and artist are required')
    }

    // 校验时长范围（30秒~1小时）
    if (durationSeconds !== null && durationSeconds !== undefined) {
      const d = Number(durationSeconds)
      if (!Number.isFinite(d) || d < 30 || d > 3600) {
        throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, 'Invalid song duration (30s–1h)')
      }
    }

    // 新文件只能通过完成校验的文件 ID 绑定。
    if (storageKey) throw fileError()

    // 查找投稿人用户
    let requesterId = null
    if (requester) {
      // 检查requester是否为数字ID
      const parsedId = parseInt(requester)
      let requesterUser = null

      if (!isNaN(parsedId) && parsedId > 0) {
        // 如果是有效的数字ID，直接按ID查找
        const userResult = await db.select().from(users).where(eq(users.id, parsedId)).limit(1)
        requesterUser = userResult[0]
      } else {
        // 如果不是数字ID，按用户名或姓名查找
        const userResult = await db
          .select()
          .from(users)
          .where(or(eq(users.username, String(requester)), eq(users.name, String(requester))))
          .limit(1)
        requesterUser = userResult[0]
      }

      requesterId = requesterUser?.id || null
    }

    if (requesterId == null) throw createApiError(404, SERVER_ERROR_CODES.SONG_REQUESTER_NOT_FOUND, '投稿人不存在')

    // 检查歌曲是否已存在
    const existingSongResult = await db
      .select()
      .from(songs)
      .where(
        and(
          eq(songs.title, title.trim()),
          eq(songs.artist, artist.trim()),
          requesterId ? eq(songs.requesterId, requesterId) : eq(songs.requesterId, null)
        )
      )
      .limit(1)
    const existingSong = existingSongResult[0]

    if (existingSong) {
      throw createApiError(409, 'SONG_ALREADY_EXISTS', 'Song already exists')
    }

    // 创建歌曲
    const newSong = await withPermissionTransaction(event, async tx => {
      await lockStorage(tx)
      const [created] = await tx
      .insert(songs)
      .values({
        title: title.trim(),
        artist: artist.trim(),
        requesterId,
        semester: semester || null,
        preferredPlayTimeId: preferredPlayTimeId || null,
        musicPlatform: musicPlatform || null,
        musicId: musicId || null,
        musicSourceData,
        durationSeconds: durationSeconds ? Number(durationSeconds) : null,
        cover: cover || null,
        playUrl: body.storageFileId ? null : (playUrl || null),
        storageKey: null
      })
      .returning()

      if (!created) throw fileError('STORAGE_OPERATION_FAILED', 500)
      if (body.storageFileId) {
        const key = await bindSongStorageFile(tx, created.id, body.storageFileId, user.id)
        const [bound] = await tx.update(songs).set({ storageKey: key, playUrl: null }).where(eq(songs.id, created.id)).returning()
        if (!bound) throw fileError('STORAGE_OPERATION_FAILED', 500)
        return bound
      }
      return created
    })

    // 获取投稿人信息
    let requesterInfo = null
    if (newSong.requesterId) {
      const requesterResult = await db
        .select({
          id: users.id,
          username: users.username,
          name: users.name
        })
        .from(users)
        .where(eq(users.id, newSong.requesterId))
        .limit(1)
      requesterInfo = requesterResult[0]
    }

    // 组合返回数据
    const songWithRequester = {
      ...newSong,
      requester: requesterInfo
    }

    return {
      success: true,
      song: songWithRequester
    }
  } catch (error) {
    console.error('Add song error:', error)

    if (error instanceof StorageConfigError) {
      throw createApiError(400, error.code, error.message)
    }

    if (error.statusCode) {
      throw error
    }

    throw createError({
      statusCode: 500,
      message: error.message || 'Internal server error'
    })
  }
})
