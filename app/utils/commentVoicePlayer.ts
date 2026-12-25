import { readonly, ref, watch } from 'vue'
import { useAudioPlayer } from '~/composables/useAudioPlayer'
import { useAudioPlayerControl, volumePositionToGain } from '~/composables/useAudioPlayerControl'

export interface CommentVoicePlayOptions {
  duration?: number
  onError?: (error: unknown) => void
}

export interface CommentVoiceAudioLike {
  src: string
  preload: string
  volume: number
  currentTime: number
  duration: number
  paused: boolean
  play: () => Promise<void> | void
  pause: () => void
  load: () => void
  removeAttribute: (name: string) => void
  addEventListener: (
    type: string,
    listener: (...args: any[]) => void,
    options?: { signal?: AbortSignal }
  ) => void
}

export interface CommentVoicePlayerDeps {
  createAudio: () => CommentVoiceAudioLike
  isMainPlaying: () => boolean
  pauseMain: () => void
  resumeMain: () => void
  getVolume: () => number
  watchMainPlaying: (onChange: (playing: boolean) => void) => () => void
  watchVolume: (onChange: (gain: number) => void) => () => void
  requestFrame?: (cb: () => void) => number
  cancelFrame?: (id: number) => void
}

/** 创建与主播放器互斥的评论语音播放控制器 */
export function createCommentVoicePlayer(deps: CommentVoicePlayerDeps) {
  const activeVoiceId = ref<string | null>(null)
  const voicePlaying = ref(false)
  const voiceCurrentTimeMs = ref(0)
  const voiceDurationMs = ref(0)

  let voiceAudio: CommentVoiceAudioLike | null = null
  let audioAbort: AbortController | null = null
  let stopMainWatch: (() => void) | null = null
  let stopVolumeWatch: (() => void) | null = null
  let progressFrame: number | null = null
  let pausedMainPlayer = false
  let playToken = 0

  const requestFrame =
    deps.requestFrame ??
    ((cb: () => void) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : 0))
  const cancelFrame =
    deps.cancelFrame ??
    ((id: number) => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id)
    })

  const stopProgressLoop = () => {
    if (progressFrame !== null) {
      cancelFrame(progressFrame)
      progressFrame = null
    }
  }

  const syncAudioProgress = () => {
    if (!voiceAudio) return
    if (Number.isFinite(voiceAudio.duration) && voiceAudio.duration > 0) {
      voiceDurationMs.value = Math.round(voiceAudio.duration * 1000)
    }
    if (Number.isFinite(voiceAudio.currentTime) && voiceAudio.currentTime >= 0) {
      voiceCurrentTimeMs.value = Math.round(voiceAudio.currentTime * 1000)
    }
  }

  const startProgressLoop = () => {
    stopProgressLoop()
    const step = () => {
      if (!voicePlaying.value || !voiceAudio) {
        progressFrame = null
        return
      }
      syncAudioProgress()
      progressFrame = requestFrame(step)
    }
    progressFrame = requestFrame(step)
  }

  const clearWatchers = () => {
    stopMainWatch?.()
    stopMainWatch = null
    stopVolumeWatch?.()
    stopVolumeWatch = null
  }

  const disposeAudio = () => {
    stopProgressLoop()
    audioAbort?.abort()
    audioAbort = null
    const audio = voiceAudio
    voiceAudio = null
    if (!audio) return
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  }

  const resumeMainIfNeeded = (shouldResumeMain: boolean) => {
    const resume = shouldResumeMain && pausedMainPlayer
    pausedMainPlayer = false
    if (resume && !deps.isMainPlaying()) {
      deps.resumeMain()
    }
  }

  const pauseVoice = (resumeMain = true) => {
    playToken += 1
    stopProgressLoop()
    clearWatchers()
    if (voiceAudio) {
      voiceAudio.pause()
      syncAudioProgress()
    }
    voicePlaying.value = false
    resumeMainIfNeeded(resumeMain)
  }

  const stopVoice = (resumeMain = true) => {
    playToken += 1
    clearWatchers()
    disposeAudio()
    activeVoiceId.value = null
    voicePlaying.value = false
    voiceCurrentTimeMs.value = 0
    voiceDurationMs.value = 0
    resumeMainIfNeeded(resumeMain)
  }

  const startPlayback = async (
    audio: CommentVoiceAudioLike,
    token: number,
    options: CommentVoicePlayOptions
  ) => {
    audio.volume = Math.min(1, Math.max(0, deps.getVolume()))
    if (deps.isMainPlaying() && !pausedMainPlayer) {
      pausedMainPlayer = true
      deps.pauseMain()
      if (token !== playToken || voiceAudio !== audio) return
    }

    clearWatchers()
    stopMainWatch = deps.watchMainPlaying((playing) => {
      if (playing && voiceAudio === audio && voicePlaying.value) {
        pauseVoice(false)
      }
    })
    stopVolumeWatch = deps.watchVolume((gain) => {
      if (voiceAudio === audio) {
        audio.volume = Math.min(1, Math.max(0, gain))
      }
    })

    voicePlaying.value = true
    startProgressLoop()
    try {
      await audio.play()
      if (token !== playToken || voiceAudio !== audio) {
        audio.pause()
      }
    } catch (error) {
      if (voiceAudio === audio && token === playToken) {
        stopVoice(true)
        options.onError?.(error)
      }
    }
  }

  const playVoice = async (
    id: string,
    url: string,
    options: CommentVoicePlayOptions = {},
    startMs?: number
  ) => {
    if (!id || !url) return

    const token = ++playToken
    if (activeVoiceId.value === id && voiceAudio) {
      if (typeof startMs === 'number') {
        const clampedMs = Math.max(0, Math.round(startMs))
        voiceAudio.currentTime = clampedMs / 1000
        voiceCurrentTimeMs.value = clampedMs
      }
      await startPlayback(voiceAudio, token, options)
      return
    }

    clearWatchers()
    disposeAudio()

    const controller = new AbortController()
    const { signal } = controller
    const audio = deps.createAudio()
    audio.preload = 'metadata'
    voiceAudio = audio
    audioAbort = controller
    activeVoiceId.value = id
    voiceDurationMs.value = options.duration && options.duration > 0 ? Math.round(options.duration) : 0
    voiceCurrentTimeMs.value = typeof startMs === 'number' ? Math.max(0, Math.round(startMs)) : 0

    let pendingStartMs = typeof startMs === 'number' && startMs > 0 ? startMs : null

    const applyPendingStart = () => {
      if (voiceAudio !== audio || pendingStartMs === null) return
      const maxSec = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Infinity
      const clampedSec = Math.min(maxSec, Math.max(0, pendingStartMs / 1000))
      audio.currentTime = clampedSec
      voiceCurrentTimeMs.value = Math.round(clampedSec * 1000)
      pendingStartMs = null
    }

    audio.addEventListener(
      'loadedmetadata',
      () => {
        if (voiceAudio !== audio) return
        syncAudioProgress()
        applyPendingStart()
      },
      { signal }
    )
    audio.addEventListener(
      'timeupdate',
      () => {
        if (voiceAudio === audio) syncAudioProgress()
      },
      { signal }
    )
    audio.addEventListener(
      'ended',
      () => {
        if (voiceAudio === audio) stopVoice(true)
      },
      { signal }
    )
    audio.addEventListener(
      'error',
      (event) => {
        if (voiceAudio === audio) {
          stopVoice(true)
          options.onError?.(event)
        }
      },
      { signal }
    )

    audio.src = url
    await startPlayback(audio, token, options)
  }

  const toggleVoice = async (id: string, url: string, options: CommentVoicePlayOptions = {}) => {
    if (activeVoiceId.value === id && voicePlaying.value) {
      pauseVoice(true)
      return
    }
    await playVoice(id, url, options)
  }

  const seekVoice = (id: string, timeMs: number) => {
    if (activeVoiceId.value !== id || !voiceAudio) return
    const maxMs = voiceDurationMs.value > 0 ? voiceDurationMs.value : Math.max(0, timeMs)
    const clampedMs = Math.max(0, Math.min(maxMs, Math.round(timeMs)))
    voiceAudio.currentTime = clampedMs / 1000
    voiceCurrentTimeMs.value = clampedMs
  }

  return {
    activeVoiceId: readonly(activeVoiceId),
    voicePlaying: readonly(voicePlaying),
    voiceCurrentTimeMs: readonly(voiceCurrentTimeMs),
    voiceDurationMs: readonly(voiceDurationMs),
    playVoice,
    pauseVoice,
    stopVoice,
    toggleVoice,
    seekVoice
  }
}

let sharedPlayer: ReturnType<typeof createCommentVoicePlayer> | null = null

/** 获取主站共享的评论语音播放实例 */
export function useCommentVoicePlayer() {
  if (typeof window === 'undefined') {
    return {
      activeVoiceId: readonly(ref<string | null>(null)),
      voicePlaying: readonly(ref(false)),
      voiceCurrentTimeMs: readonly(ref(0)),
      voiceDurationMs: readonly(ref(0)),
      playVoice: async () => {},
      pauseVoice: () => {},
      stopVoice: () => {},
      toggleVoice: async () => {},
      seekVoice: () => {}
    }
  }
  if (!sharedPlayer) {
    const audioPlayer = useAudioPlayer()
    const control = useAudioPlayerControl()
    const getGain = () => (control.isMuted.value ? 0 : volumePositionToGain(control.volume.value))

    sharedPlayer = createCommentVoicePlayer({
      createAudio: () => new Audio() as unknown as CommentVoiceAudioLike,
      isMainPlaying: () => Boolean(audioPlayer.getPlayingStatus().value),
      pauseMain: () => {
        control.pause()
      },
      resumeMain: () => {
        void control.play()
      },
      getVolume: getGain,
      watchMainPlaying: (onChange) =>
        watch(
          () => audioPlayer.getPlayingStatus().value,
          (playing) => onChange(Boolean(playing))
        ),
      watchVolume: (onChange) =>
        watch([control.volume, control.isMuted], () => {
          onChange(getGain())
        })
    })
  }
  return sharedPlayer
}
