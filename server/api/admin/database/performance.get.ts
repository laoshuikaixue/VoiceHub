import { databaseManager } from '~~/server/utils/database-manager'
import { getServerDate } from '~~/server/utils/serverTime'

export default defineEventHandler(async () => {
  try {
    // 使用改进的数据库管理器获取性能指标
    const performanceMetrics = await databaseManager.getPerformanceMetrics()

    return {
      ...performanceMetrics,
      timestamp: getServerDate().toISOString()
    }
  } catch (error: any) {
    if (error.statusCode === 401) {
      throw error
    }

    console.error('Database performance API error:', error)
    throw createError({
      statusCode: 500,
      message: 'Internal Server Error'
    })
  }
})