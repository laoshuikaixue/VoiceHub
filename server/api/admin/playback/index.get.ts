import { z } from 'zod'
import { hasAdminPermission } from '~/utils/admin-permissions'
import { readBroadcastPage } from '~~/server/services/broadcastPlayback'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerTimestamp } from '~~/server/utils/serverTime'

const querySchema = z.union([
  z.strictObject({ probe: z.literal('clock') }),
  z.object({ date: z.string(), slotId: z.coerce.number().int().positive().optional() })
])

export default defineEventHandler(event => {
  const query = querySchema.safeParse(getQuery(event))
  if (!query.success) throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '排期查询参数无效')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  if ('probe' in query.data) return { timestamp: getServerTimestamp() }
  return readBroadcastPage(query.data.date, query.data.slotId, hasAdminPermission(event.context.user, 'playback:remote-disarm'))
})
