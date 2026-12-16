import { db } from '~/drizzle/db'
import { requestTimes } from '~/drizzle/schema'
import { and, eq, ne } from 'drizzle-orm'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import {
  assertRequestTimeRange,
  resolveRequestTimeAcceptModeInput,
  resolveRequestTimePriorityInput
} from '~~/server/utils/requestTimeValidation'
import { normalizeRequestTimeAcceptMode, normalizeRequestTimePriority } from '~~/app/utils/requestTime'

export default defineEventHandler(async (event) => {
  const id = parseInt(event.context.params?.id || '0')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: '投稿开放时段ID不正确'
    })
  }

  const method = event.method

  if (method === 'GET') {
    try {
      const requestTimeResult = await db
        .select()
        .from(requestTimes)
        .where(eq(requestTimes.id, id))
        .limit(1)
      const requestTime = requestTimeResult[0]

      if (!requestTime) {
        throw createError({
          statusCode: 404,
          message: '找不到指定的投稿开放时段'
        })
      }

      return requestTime
    } catch (error) {
      console.error('获取投稿开放时段失败:', error)
      throw createError({
        statusCode: 500,
        message: '获取投稿开放时段失败'
      })
    }
  } else if (method === 'PUT') {
    const body = await readBody(event)

    if (!body.name) {
      throw createError({
        statusCode: 400,
        message: '时段名称不能为空'
      })
    }

    assertRequestTimeRange(body.startTime, body.endTime)

    try {
      const currentRows = await db.select().from(requestTimes).where(eq(requestTimes.id, id)).limit(1)
      const currentRequestTime = currentRows[0]
      const nextStartTime = body.startTime || null
      const nextEndTime = body.endTime || null
      assertRequestTimeRange(nextStartTime, nextEndTime)
      const priority = resolveRequestTimePriorityInput(
        body.priority,
        currentRequestTime ? normalizeRequestTimePriority(currentRequestTime.priority) : 1
      )
      const acceptMode = resolveRequestTimeAcceptModeInput(
        body.acceptMode,
        currentRequestTime ? normalizeRequestTimeAcceptMode(currentRequestTime.acceptMode) : 'ANY'
      )
      const existingRequestTimeResult = await db
        .select()
        .from(requestTimes)
        .where(and(eq(requestTimes.name, body.name), ne(requestTimes.id, id)))
        .limit(1)
      const existingRequestTime = existingRequestTimeResult[0]

      if (existingRequestTime) {
        throw createError({
          statusCode: 400,
          message: '投稿开放时段名称已存在，请使用其他名称'
        })
      }

      const updatedRequestTimeResult = await db
        .update(requestTimes)
        .set({
          name: body.name,
          startTime: nextStartTime,
          endTime: nextEndTime,
          description: body.description ?? null,
          enabled: body.enabled !== undefined ? body.enabled : true,
          priority,
          acceptMode,
          expected: body.expected ?? 0
        })
        .where(eq(requestTimes.id, id))
        .returning()
      const updatedRequestTime = updatedRequestTimeResult[0]

      await recordAdminAudit(event, 'request-time.update', {
        targetType: 'request-time',
        targetId: id,
        summary: {
          name: updatedRequestTime?.name,
          enabled: updatedRequestTime?.enabled,
          priority: updatedRequestTime?.priority,
          acceptMode: updatedRequestTime?.acceptMode
        }
      })

      return updatedRequestTime
    } catch (error: any) {
      console.error('更新投稿开放时段失败:', error)

      if (error.statusCode) {
        throw error
      }

      throw createError({
        statusCode: 500,
        message: '更新投稿开放时段失败'
      })
    }
  } else if (method === 'PATCH') {
    const body = await readBody(event)

    try {
      if (body.name !== undefined) {
        const existingRequestTimeResult = await db
          .select()
          .from(requestTimes)
          .where(and(eq(requestTimes.name, body.name), ne(requestTimes.id, id)))
          .limit(1)
        const existingRequestTime = existingRequestTimeResult[0]

        if (existingRequestTime) {
          throw createError({
            statusCode: 400,
            message: '投稿开放时段名称已存在，请使用其他名称'
          })
        }
      }

      const currentRows = await db.select().from(requestTimes).where(eq(requestTimes.id, id)).limit(1)
      const currentRequestTime = currentRows[0]
      const nextStartTime = body.startTime !== undefined ? body.startTime : currentRequestTime?.startTime
      const nextEndTime = body.endTime !== undefined ? body.endTime : currentRequestTime?.endTime
      assertRequestTimeRange(nextStartTime, nextEndTime)

      const updateData: any = {}
      if (body.name !== undefined) updateData.name = body.name
      if (body.startTime !== undefined) updateData.startTime = body.startTime
      if (body.endTime !== undefined) updateData.endTime = body.endTime
      if (body.description !== undefined) updateData.description = body.description
      if (body.enabled !== undefined) updateData.enabled = body.enabled
      if (body.expected !== undefined) updateData.expected = body.expected || 0
      if (body.priority !== undefined) {
        updateData.priority = resolveRequestTimePriorityInput(body.priority)
      }
      if (body.acceptMode !== undefined) {
        updateData.acceptMode = resolveRequestTimeAcceptModeInput(body.acceptMode)
      }

      const updatedRequestTimeResult = await db
        .update(requestTimes)
        .set(updateData)
        .where(eq(requestTimes.id, id))
        .returning()
      const updatedRequestTime = updatedRequestTimeResult[0]

      await recordAdminAudit(event, 'request-time.update', {
        targetType: 'request-time',
        targetId: id,
        summary: {
          name: updatedRequestTime?.name,
          enabled: updatedRequestTime?.enabled,
          priority: updatedRequestTime?.priority,
          acceptMode: updatedRequestTime?.acceptMode
        }
      })

      return updatedRequestTime
    } catch (error: any) {
      console.error('部分更新投稿开放时段失败:', error)

      if (error.statusCode) {
        throw error
      }

      throw createError({
        statusCode: 500,
        message: '部分更新投稿开放时段失败'
      })
    }
  } else if (method === 'DELETE') {
    try {
      const deletedRequestTimeResult = await db
        .delete(requestTimes)
        .where(eq(requestTimes.id, id))
        .returning()
      const deletedRequestTime = deletedRequestTimeResult[0]

      await recordAdminAudit(event, 'request-time.delete', {
        targetType: 'request-time',
        targetId: id,
        summary: { name: deletedRequestTime?.name }
      })

      return {
        message: '投稿开放时段已成功删除'
      }
    } catch (error) {
      console.error('删除投稿开放时段失败:', error)
      throw createError({
        statusCode: 500,
        message: '删除投稿开放时段失败'
      })
    }
  } else {
    throw createError({
      statusCode: 405,
      message: '不支持的请求方法'
    })
  }
})
