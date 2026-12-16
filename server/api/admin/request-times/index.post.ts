import { db } from '~/drizzle/db'
import { requestTimes } from '~/drizzle/schema'
import { ilike } from 'drizzle-orm'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import {
  assertRequestTimeAcceptModeAllowed,
  assertRequestTimeRange,
  resolveRequestTimeAcceptModeInput,
  resolveRequestTimePriorityInput
} from '~~/server/utils/requestTimeValidation'

export default defineEventHandler(async (event) => {
  const body = await readBody(event)

  if (!body.name) {
    throw createError({
      statusCode: 400,
      message: '时段名称不能为空'
    })
  }

  assertRequestTimeRange(body.startTime, body.endTime)
  const priority = resolveRequestTimePriorityInput(body.priority)
  const acceptMode = resolveRequestTimeAcceptModeInput(body.acceptMode)
  await assertRequestTimeAcceptModeAllowed(acceptMode)

  try {
    const existingRequestTimeResult = await db
      .select()
      .from(requestTimes)
      .where(ilike(requestTimes.name, body.name))
      .limit(1)
    const existingRequestTime = existingRequestTimeResult[0]

    if (existingRequestTime) {
      throw createError({
        statusCode: 400,
        message: '投稿开放时段名称已存在，请使用其他名称'
      })
    }

    const newRequestTimeResult = await db
      .insert(requestTimes)
      .values({
        name: body.name,
        startTime: body.startTime || null,
        endTime: body.endTime || null,
        description: body.description || null,
        enabled: body.enabled !== undefined ? body.enabled : true,
        priority,
        acceptMode,
        expected: body.expected || 0,
        accepted: body.accepted || 0
      })
      .returning()
    const newRequestTime = newRequestTimeResult[0]

    await recordAdminAudit(event, 'request-time.create', {
      targetType: 'request-time',
      targetId: newRequestTime?.id,
      summary: {
        name: newRequestTime?.name,
        startTime: newRequestTime?.startTime,
        endTime: newRequestTime?.endTime,
        enabled: newRequestTime?.enabled,
        priority: newRequestTime?.priority,
        acceptMode: newRequestTime?.acceptMode
      }
    })

    return newRequestTime
  } catch (error: any) {
    console.error('创建投稿开放时段失败:', error)

    if (error.statusCode) {
      throw error
    }

    throw createError({
      statusCode: 500,
      message: '创建投稿开放时段失败'
    })
  }
})
