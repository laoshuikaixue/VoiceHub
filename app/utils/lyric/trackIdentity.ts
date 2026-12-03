import { normalizeDurationSeconds } from '../preview-duration.ts'

export function lyricTrackDuration(track: { durationSeconds?: unknown; duration?: unknown } | null | undefined) {
  const seconds = normalizeDurationSeconds(track?.durationSeconds ?? track?.duration)
  return seconds > 0 ? seconds * 1000 : undefined
}

export function lyricTrackIdentity(track: any): string | null {
  if (track?.id == null) return null
  return JSON.stringify([String(track.id), track.audioVersion || '', track.musicPlatform || '', track.musicId || '',
    track.title || '', track.artist || '', track.album || '', lyricTrackDuration(track) || 0])
}
