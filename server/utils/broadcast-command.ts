import type { H3Event } from 'h3'
import { hasAdminPermission } from '~/utils/admin-permissions'
import { broadcastDenied, commandBroadcast, type BroadcastCommand } from '~~/server/services/broadcastPlayback'
import { notifySongsPlayed } from '~~/server/services/songPlayedService'
import { recordAdminAudit } from '~~/server/utils/admin-audit'

export async function runBroadcastCommand(event: H3Event, device: string, command: BroadcastCommand) {
  const user = event.context.user
  const authSession = event.context.authSessionId
  if (!user || !authSession || !hasAdminPermission(user, 'playback:read') || !hasAdminPermission(user, 'playback:control')) throw broadcastDenied()
  const { updatedSongIds, audit, ...result } = await commandBroadcast({ device, userId: user.id, authSession: String(authSession) }, command,
    hasAdminPermission(user, 'playback:mark-played'))
  if (updatedSongIds.length) notifySongsPlayed(event, updatedSongIds)
  if (updatedSongIds.length) await recordAdminAudit(event, 'song.mark-played', {
    targetType: 'song', targetId: String(updatedSongIds[0]), summary: { source: 'playback', songIds: updatedSongIds }
  })
  for (const { action, slotId, date, reason, runId } of audit) {
    await recordAdminAudit(event, action, {
      targetType: slotId ? 'play-time' : 'broadcast', targetId: slotId ?? undefined, summary: { date, reason, runId }
    })
  }
  return result
}
