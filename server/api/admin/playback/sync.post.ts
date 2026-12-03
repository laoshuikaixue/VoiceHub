import { z } from 'zod'
import { runBroadcastCommand } from '~~/server/utils/broadcast-command'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { BROADCAST_PROGRESS_BATCH } from '~/utils/broadcast-session'

const bodySchema = z.strictObject({
  device: z.uuid(),
  endIfIdle: z.boolean(),
  progress: z.strictObject({
    run: z.uuid(),
    tracks: z.array(z.strictObject({ entryId: z.number().int().positive(), result: z.enum(['completed', 'skipped', 'failed']) }))
      .min(1).max(BROADCAST_PROGRESS_BATCH),
    more: z.boolean()
  }).optional()
})

export default defineEventHandler(async event => {
  const payload = bodySchema.safeParse(await readBody(event))
  if (!payload.success) throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '播放操作参数无效')
  const { device, ...data } = payload.data
  return runBroadcastCommand(event, device, { action: 'sync', ...data })
})
