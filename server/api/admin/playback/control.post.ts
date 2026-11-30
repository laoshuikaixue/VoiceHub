import { z } from 'zod'
import { runBroadcastCommand } from '~~/server/utils/broadcast-command'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'

const bodySchema = z.discriminatedUnion('action', [
  z.strictObject({ device: z.uuid(), action: z.enum(['arm', 'disarm', 'release']) }),
  z.strictObject({ device: z.uuid(), action: z.literal('heartbeat') }),
  z.strictObject({ device: z.uuid(), action: z.literal('start'), slotId: z.number().int().positive() }),
  z.strictObject({ device: z.uuid(), action: z.literal('resume'), run: z.uuid(), lastEntryId: z.number().int().positive().nullable() }),
  z.strictObject({ device: z.uuid(), action: z.literal('stop'), run: z.uuid() }),
  z.strictObject({ device: z.uuid(), action: z.literal('advance'), run: z.uuid(), entryId: z.number().int().positive(), result: z.enum(['completed', 'skipped', 'failed']) })
])

export default defineEventHandler(async event => {
  const payload = bodySchema.safeParse(await readBody(event))
  if (!payload.success) throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '播放操作参数无效')
  const { device, ...command } = payload.data
  return runBroadcastCommand(event, device, command)
})
