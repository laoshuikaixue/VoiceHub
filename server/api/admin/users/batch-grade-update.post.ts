import { db } from '~/drizzle/db'
import { users } from '~/drizzle/schema'
import { inArray } from 'drizzle-orm'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { getServerDate } from '~~/server/utils/serverTime'

export default defineEventHandler(async (event) => {
  try {
    // 验证请求方法
    if (event.node.req.method !== 'POST') {
      throw createError({
        statusCode: 405,
        message: 'Method Not Allowed'
      })
    }

    // 获取请求体
    const body = await readBody(event)
    const { userIds, targetGrade, keepClass, accountStatus } = body
    const accountStatusFilter = typeof accountStatus === 'string' ? accountStatus.trim() : ''
    if (accountStatusFilter && !['active', 'pending', 'withdrawn', 'graduate'].includes(accountStatusFilter)) {
      throw createError({ statusCode: 400, message: '账号状态筛选值无效' })
    }

    // 验证必填字段
    if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
      throw createError({
        statusCode: 400,
        message: 'userIds is required and must be a non-empty array'
      })
    }

    // 对输入的 userIds 进行去重和类型转换
    const uniqueUserIds = [
      ...new Set(userIds.map((id) => parseInt(id)).filter((id) => !isNaN(id) && id > 0))
    ]

    if (uniqueUserIds.length === 0) {
      throw createError({
        statusCode: 400,
        message: '没有有效的用户ID'
      })
    }

    if (!targetGrade || typeof targetGrade !== 'string') {
      throw createError({
        statusCode: 400,
        message: 'targetGrade is required and must be a string'
      })
    }

    if (typeof keepClass !== 'boolean') {
      throw createError({
        statusCode: 400,
        message: 'keepClass is required and must be a boolean'
      })
    }

    // 使用认证中间件提供的用户信息
    const currentUser = event.context.user

    // 验证用户ID是否存在
    const existingUsers = await db
      .select({
        id: users.id,
        name: users.name,
        username: users.username,
        grade: users.grade,
        class: users.class,
        role: users.role,
        status: users.status
      })
      .from(users)
      .where(inArray(users.id, uniqueUserIds))

    const existingUserIds = existingUsers.map((user) => user.id)
    const nonExistentUserIds = uniqueUserIds.filter((id) => !existingUserIds.includes(id))

    let updated = 0
    let failed = 0
    const errors: Array<{ userId: number | string; error: string }> = []

    // 记录不存在的用户ID
    if (nonExistentUserIds.length > 0) {
      failed += nonExistentUserIds.length
      nonExistentUserIds.forEach((id) => {
        errors.push({ userId: id, error: '用户不存在' })
      })
    }

    // 过滤出有权限修改的用户
    const validExistingUserIds: number[] = []
    for (const user of existingUsers) {
      if (accountStatusFilter && user.status !== accountStatusFilter) {
        failed++
        errors.push({ userId: user.id, error: '账号状态与筛选条件不匹配' })
        continue
      }
      if (user.id === 1) {
        failed++
        errors.push({ userId: user.id, error: '无法修改系统初始超级管理员' })
        continue
      }
      if (user.id === currentUser.id) {
        failed++
        errors.push({ userId: user.id, error: '禁止在用户管理中批量更新自己的账户' })
        continue
      }
      if (user.role === 'SUPER_ADMIN' && currentUser.role !== 'SUPER_ADMIN') {
        failed++
        errors.push({ userId: user.id, error: '权限不足：普通管理员无法修改超级管理员信息' })
        continue
      }
      validExistingUserIds.push(user.id)
    }

    // 批量更新存在的用户
    if (validExistingUserIds.length > 0) {
      try {
        const updateData: any = {
          grade: targetGrade,
          updatedAt: getServerDate()
        }

        // 如果不保持班级不变，可以在这里添加班级更新逻辑
        // 当前实现中keepClass固定为true，所以不更新班级

        const updateResult = await db
          .update(users)
          .set(updateData)
          .where(inArray(users.id, validExistingUserIds))
          .returning({ id: users.id })

        updated = updateResult.length
      } catch (error) {
        console.error('批量更新失败:', error)
        failed += validExistingUserIds.length
        validExistingUserIds.forEach((id) => {
          errors.push({ userId: id, error: '批量更新操作失败' })
        })
      }
    }

    // 记录操作日志（可选，如果需要的话）
    try {
      // 这里可以添加操作日志记录
      // 由于不修改数据库结构，暂时跳过日志记录
    } catch (logError) {
      console.error('记录操作日志失败:', logError)
      // 日志记录失败不影响主要操作
    }

    await recordAdminAudit(event, 'user.batch-grade-update', {
      targetType: 'user',
      targetId: `batch:${uniqueUserIds.length}`,
      summary: {
        updated,
        failed,
        targetGrade,
        keepClass,
        accountStatus: accountStatusFilter || null
      }
    })

    return {
      success: errors.length === 0 || updated > 0,
      updated,
      failed,
      errors,
      details: {
        totalRequested: uniqueUserIds.length,
        existingUsers: existingUsers.length,
        nonExistentUsers: nonExistentUserIds.length,
        targetGrade,
        keepClass,
        accountStatus: accountStatusFilter || null
      }
    }
  } catch (error) {
    console.error('批量年级更新API错误:', error)

    if (error.statusCode) {
      throw error
    }

    throw createError({
      statusCode: 500,
      message: 'Internal Server Error'
    })
  }
})
