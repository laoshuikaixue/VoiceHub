import { getSyncedTimestamp } from '../composables/useSyncedTime.ts'

export interface StoredPlayback {
  id?: number | string
  audioSource?: string
  audioVersion?: string
  playUrl?: string | null
  musicUrl?: string | null
  playUrlExpiresAt?: number | null
}
const pending = new Map<string, Promise<any>>()
// 客户端可见错误带稳定错误码，由 useServerErrors().localize 按词典本地化。
const storagePlaybackError = (code: string, message: string) => Object.assign(new Error(message), { data: { code } })

export function isStoragePlayback(song: unknown): song is StoredPlayback {
  return !!song && typeof song === 'object' && (song as StoredPlayback).audioSource === 'storage'
}
export function storageUrlExpired(song: StoredPlayback) {
  return isStoragePlayback(song) && (!song.playUrl ||
    song.playUrlExpiresAt != null && song.playUrlExpiresAt <= getSyncedTimestamp() + 30_000)
}

export async function resolveStoragePlayback(song: StoredPlayback, force = false): Promise<string> {
  if (!force && !storageUrlExpired(song) && song.playUrl) return song.playUrl
  if (import.meta.server || !/^[1-9]\d*$/.test(String(song.id))) {
    throw storagePlaybackError('STORAGE_PLAYBACK_UNAVAILABLE', '存储播放地址不可用')
  }
  const identity = `${song.id}:${song.audioVersion || ''}`
  let request = pending.get(identity)
  if (!request) {
    request = $fetch(`/api/songs/${song.id}/play-url`, { retry: 0 })
    pending.set(identity, request)
  }
  try {
    const result = await request
    if (!result?.playUrl || result.audioSource !== 'storage') {
      throw storagePlaybackError('STORAGE_PLAYBACK_UNAVAILABLE', '存储播放地址不可用')
    }
    // 不把另一版本的链接写回正在使用的旧歌曲。
    if (song.audioVersion && result.audioVersion !== song.audioVersion) {
      throw storagePlaybackError('STORAGE_PLAYBACK_CHANGED', '歌曲文件已变更，请刷新列表')
    }
    Object.assign(song, { playUrl: result.playUrl, playUrlExpiresAt: result.playUrlExpiresAt, audioVersion: result.audioVersion })
    return result.playUrl
  } finally {
    if (pending.get(identity) === request) pending.delete(identity)
  }
}
