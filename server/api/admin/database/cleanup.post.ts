import { databaseManager } from '~~/server/utils/database-manager'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { getServerDate } from '~~/server/utils/serverTime'
import { requireAdminRouteAccess } from '~~/server/utils/admin-route-access'

export default defineEventHandler(async (event) => {
  requireAdminRouteAccess(event)
  try {
    const cleanedCount = await databaseManager.cleanupExpiredSessions()

    databaseManager.clearHealthCheckCache()

    await recordAdminAudit(event, 'database.cleanup', {
      targetType: 'session',
      targetId: `batch:${cleanedCount}`,
      summary: { cleanedCount }
    })

    return {
      success: true,
      message: `Successfully cleaned up ${cleanedCount} expired sessions`,
      cleanedCount,
      timestamp: getServerDate().toISOString()
    }
  } catch (error: any) {
    if (error.statusCode === 401) {
      throw error
    }

    throw createError({
      statusCode: 500,
      message: error instanceof Error ? error.message : 'Cleanup failed'
    })
  }
})
