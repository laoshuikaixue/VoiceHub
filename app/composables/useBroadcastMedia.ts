import { ref } from 'vue'
import { getMusicUrlResult } from '~/utils/musicUrl'
import { isPreviewClipDuration, probeAudioDuration } from '~/utils/preview-duration'
import { PLATFORM_AUTHORIZED_PLATFORMS } from '~/utils/platforms'
import { useAudioQuality } from '~/composables/useAudioQuality'
import { isStoragePlayback, resolveStoragePlayback } from '~/utils/storage-playback'

type BroadcastSong = {
  id: number; title: string; artist: string; musicPlatform?: string | null; musicId?: string | null;
  playUrl?: string | null; durationSeconds?: number | null; musicSourceData?: unknown
  audioSource?: string; audioVersion?: string; playUrlExpiresAt?: number | null
}

export function useBroadcastMedia() {
  const element = ref<HTMLAudioElement | null>(null)
  const currentTime = ref(0)
  const duration = ref<number | null>(null)
  const playing = ref(false)
  const loading = ref(false)
  const actualQuality = ref<string | null>(null)
  const quality = useAudioQuality()
  let generation = 0
  let cancelMetadata: (() => void) | undefined
  let objectUrl: string | null = null
  let prefetch: AbortController | null = null
  let preparing = false
  let buffering = false
  let queue: BroadcastSong[] = []
  const cache = new Map<string, Blob>()
  const tried = new Set<string>()
  const cacheLimit = 96 * 1024 * 1024
  const trackLimit = 32 * 1024 * 1024
  let cacheBytes = 0

  function reset() {
    generation++
    cancelMetadata?.()
    const audio = element.value
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = null
    playing.value = false
    loading.value = false
    duration.value = null
    currentTime.value = 0
    actualQuality.value = null
  }

  function sync() {
    const audio = element.value
    if (!audio) return
    playing.value = !audio.paused && !audio.ended
    currentTime.value = audio.currentTime
    duration.value = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null
  }

  function setSource(audio: HTMLAudioElement, url: string, position: number) {
    return new Promise<void>((resolve, reject) => {
      function cleanup() {
        clearTimeout(timer)
        audio.removeEventListener('loadedmetadata', ready)
        audio.removeEventListener('error', failed)
        cancelMetadata = undefined
      }
      function ready() {
        cleanup()
        if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
          reject(new Error('音频时长无效'))
          return
        }
        audio.currentTime = Math.min(position, Math.max(0, audio.duration - 0.1))
        sync()
        resolve()
      }
      function failed() { cleanup(); reject(new Error('无法加载音频')) }
      const timer = setTimeout(failed, 10_000)
      cancelMetadata = failed
      audio.addEventListener('loadedmetadata', ready)
      audio.addEventListener('error', failed)
      audio.src = url
      audio.load()
    })
  }

  function cacheKey(song: BroadcastSong, requested?: number) {
    return isStoragePlayback(song) ? JSON.stringify([song.id, song.audioVersion]) :
      JSON.stringify([song.id, song.musicPlatform, song.musicId, song.playUrl, requested ?? quality.getQuality(song.musicPlatform || '')])
  }

  async function resolveSource(song: BroadcastSong, requested?: number, preferProxy = false) {
    if (isStoragePlayback(song)) return { url: await resolveStoragePlayback(song), source: 'storage', actualQuality: null }
    const platform = song.musicPlatform || ''
    return getMusicUrlResult(platform, song.musicId || '', song.playUrl ?? undefined, {
      quality: requested ?? quality.getQuality(platform), strictComplete: true, songId: song.id, preferProxy,
      ignoreProvidedUrl: !!song.musicId && PLATFORM_AUTHORIZED_PLATFORMS.includes(platform),
      musicInfo: { name: song.title, artist: song.artist, rawItem: { ...song, ...(
        song.musicSourceData && typeof song.musicSourceData === 'object' ? song.musicSourceData : {}
      ) } }
    })
  }

  async function warmQueue() {
    if (preparing || loading.value || buffering) return
    preparing = true
    try {
      for (const song of queue) {
        const key = cacheKey(song)
        if (buffering || loading.value || cacheBytes >= cacheLimit) break
        if (cache.has(key) || tried.has(key)) continue
        const controller = new AbortController()
        prefetch = controller
        try {
          const result = await resolveSource(song, undefined, true)
          if (!result.url || controller.signal.aborted) continue
          const reply = await fetch(result.url, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]) })
          if (!reply.ok || !reply.body || Number(reply.headers.get('content-length')) > trackLimit) continue
          const reader = reply.body.getReader()
          const parts: BlobPart[] = []
          let bytes = 0
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            bytes += value.byteLength
            if (bytes > trackLimit || cacheBytes + bytes > cacheLimit) {
              await reader.cancel()
              bytes = 0
              break
            }
            parts.push(new Uint8Array(value))
          }
          if (!bytes || controller.signal.aborted) continue
          const blob = new Blob(parts, { type: reply.headers.get('content-type') || 'audio/mpeg' })
          const url = URL.createObjectURL(blob)
          try {
            const length = await probeAudioDuration(url)
            if (!controller.signal.aborted && queue.some(item => cacheKey(item) === key) && length > 0 && !isPreviewClipDuration(length, song.durationSeconds)) {
              cache.set(key, blob)
              cacheBytes += bytes
            }
          } finally { URL.revokeObjectURL(url) }
        } catch {
          // 音源不支持下载、请求超时等情况由正式播放时继续尝试。
          if (!controller.signal.aborted) console.warn(`[播放控制] 歌曲 ${song.id} 预缓存失败，正式播放时重试`)
        } finally {
          if (!controller.signal.aborted) tried.add(key)
          prefetch = null
        }
        if (controller.signal.aborted) break
      }
    } finally { preparing = false }
    if (!buffering && !loading.value && cacheBytes < cacheLimit && queue.some(song => !tried.has(cacheKey(song)) && !cache.has(cacheKey(song)))) {
      void warmQueue()
    }
  }

  function prepare(songs: BroadcastSong[], currentSong?: BroadcastSong) {
    const keys = new Set(songs.map(song => cacheKey(song)))
    if (currentSong) keys.add(cacheKey(currentSong))
    queue = songs
    for (const key of tried) if (!keys.has(key)) tried.delete(key)
    for (const [key, blob] of cache) {
      if (!keys.has(key)) { cache.delete(key); cacheBytes -= blob.size }
    }
    if (!songs.length) prefetch?.abort()
    void warmQueue()
  }

  function suspendPrefetch(paused: boolean) {
    buffering = paused
    if (paused) prefetch?.abort()
    else void warmQueue()
  }

  async function load(song: BroadcastSong, requested?: number, restartAt?: number) {
    const audio = element.value
    if (!audio || loading.value) return 'cancelled'
    const revision = ++generation
    const platform = song.musicPlatform || ''
    const previous = audio.getAttribute('src')
    const remember = requested !== undefined && previous !== null
    let replaced = false
    let position = 0
    let resume = false
    loading.value = true
    prefetch?.abort()
    try {
      const key = cacheKey(song, requested)
      const cached = requested === undefined && restartAt === undefined ? cache.get(key) : null
      const result = cached ? null : await resolveSource(song, requested)
      if (revision !== generation) return 'cancelled'
      const url = cached ? URL.createObjectURL(cached) : result?.url
      if (!url) throw new Error('未获取播放链接')
      if (remember) {
        // 验证候选音质后再替换当前声音，失败时保留原音源。
        const length = await probeAudioDuration(url)
        if (revision !== generation) return 'cancelled'
        if (length <= 0 || isPreviewClipDuration(length, song.durationSeconds)) throw new Error('候选音质不可播放')
        position = audio.currentTime
        resume = !audio.paused
      }
      replaced = true
      if (!remember && objectUrl) URL.revokeObjectURL(objectUrl)
      if (!remember) objectUrl = cached ? url : null
      try {
        await setSource(audio, url, restartAt ?? position)
      } catch (error) {
        if (!isStoragePlayback(song) || cached || revision !== generation) throw error
        const fresh = await resolveStoragePlayback(song, true)
        if (revision !== generation) return 'cancelled'
        await setSource(audio, fresh, restartAt ?? position)
      }
      if (revision !== generation) return 'cancelled'
      if (isPreviewClipDuration(audio.duration, song.durationSeconds)) throw new Error('仅提供试听片段')
      if (!remember || resume) await audio.play()
      if (revision !== generation) return 'cancelled'
      if (requested !== undefined) quality.saveQuality(platform, requested)
      if (remember) {
        if (objectUrl) URL.revokeObjectURL(objectUrl)
        objectUrl = cached ? url : null
      }
      actualQuality.value = platform === 'netease' && result ? quality.getNeteaseQualityLabel(result.actualQuality) : null
      sync()
      return 'ready'
    } catch (error) {
      if (revision !== generation) return 'cancelled'
      if (remember && previous && replaced) {
        try {
          await setSource(audio, previous, position)
          if (revision === generation && resume) await audio.play()
          return revision === generation ? 'quality-failed' : 'cancelled'
        } catch {
          return revision === generation ? 'failed' : 'cancelled'
        }
      }
      if (remember) return 'quality-failed'
      return error instanceof Error && error.name === 'NotAllowedError' ? 'blocked' : 'failed'
    } finally {
      if (revision === generation) {
        loading.value = false
        void warmQueue()
      }
    }
  }

  return { element, currentTime, duration, playing, loading, actualQuality, reset, sync, load, prepare, suspendPrefetch, ...quality }
}
