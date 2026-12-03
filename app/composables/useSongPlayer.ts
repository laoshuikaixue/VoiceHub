import { getMusicUrl } from '~/utils/musicUrl'
import { isBilibiliSong } from '~/utils/bilibiliSource'
import { hasPlayableSource } from '~/utils/playbackSource'
import { isStoragePlayback, resolveStoragePlayback } from '~/utils/storage-playback'
import { useAudioPlayer, type PlayableSong } from './useAudioPlayer'
import { useToast } from './useToast'
import { useLocale } from '~/utils/locale'
import { useServerErrors } from './useLocaleText'
import type { Song } from '~/types'

type SchedulePlaybackContext = {
  items: Parameters<ReturnType<typeof useAudioPlayer>['playScheduleSong']>[1]
  source: Parameters<ReturnType<typeof useAudioPlayer>['playScheduleSong']>[2]
  index: number
}

export const useSongPlayer = () => {
  const audioPlayer = useAudioPlayer()
  const { showToast } = useToast()
  const { audioPlayer: audioPlayerLocale } = useLocale()
  const { localize } = useServerErrors()

  // 判断歌曲是否可入队（有自定义链接、B站视频或平台ID）
  const isPlayableSong = (s: Song | PlayableSong) => hasPlayableSource(s)

  // 根据队列来源构建播放队列，返回队列与当前歌曲索引；来源为空时退化为单曲队列
  const buildQueue = (song: PlayableSong, queueSource?: (Song | PlayableSong)[]) => {
    const queue = (queueSource || []).filter(isPlayableSong) as PlayableSong[]
    const index = queue.findIndex((s) => String(s.id) === String(song.id))
    if (index === -1) {
      return { queue: [song, ...queue], index: 0 }
    }
    return { queue, index }
  }

  const playSong = async (
    song: Song | PlayableSong,
    queueSource?: (Song | PlayableSong)[],
    context?: SchedulePlaybackContext
  ) => {
    const item = context?.items[context.index]
    if (context && item && audioPlayer.isCurrentScheduleItem(item, context.source)) {
      if (audioPlayer.getPlayingStatus().value) {
        audioPlayer.pauseSong()
      } else {
        audioPlayer.resumeSong()
      }
      return
    }

    // 如果是当前选中的歌曲
    if (!context && !audioPlayer.scheduleSource.value && audioPlayer.isCurrentSong(song.id)) {
      // 如果正在播放，则暂停
      if (audioPlayer.getPlayingStatus().value) {
        audioPlayer.pauseSong()
        return
      }

      // 如果是当前歌曲但暂停了，则恢复播放
      const currentGlobalSong = audioPlayer.getCurrentSong().value
      if (currentGlobalSong && (currentGlobalSong.musicUrl || isBilibiliSong(currentGlobalSong))) {
        // 恢复播放时同步刷新播放队列
        const { queue, index } = buildQueue(currentGlobalSong, queueSource)
        audioPlayer.playSong(currentGlobalSong, queue, index)
        return
      }
    }

    const request = audioPlayer.beginPlaybackRequest()
    const startSong = (playableSong: PlayableSong) => {
      if (!audioPlayer.isPlaybackRequestCurrent(request)) return false
      if (context) {
        return audioPlayer.playScheduleSong(
          playableSong, context.items, context.source, context.index
        )
      }
      const { queue, index } = buildQueue(playableSong, queueSource)
      return audioPlayer.playSong(playableSong, queue, index)
    }

    try {
      let url = null

      // 平台歌曲按登录态取链，自定义链接由统一解析器兜底。
      if (isStoragePlayback(song)) {
        url = await resolveStoragePlayback(song)
      } else if (!isBilibiliSong(song)) {
        url = await getMusicUrl(song.musicPlatform, song.musicId, song.playUrl, {
          preferPlatformResolve: true,
          musicInfo: {
            name: song.title,
            artist: song.artist,
            album: song.album || undefined,
            rawItem: song
          }
        })
      } else if (song.playUrl && song.playUrl.trim()) {
        url = song.playUrl.trim()
      }
      // 如果是哔哩哔哩歌曲且没有手动 playUrl，url 保持为 null，播放器会处理

      const playableSong: PlayableSong = {
        ...song,
        musicUrl: url
      }

      startSong(playableSong)
    } catch (error: any) {
      if (!audioPlayer.isPlaybackRequestCurrent(request)) return
      console.error('播放失败:', error)
      const errorMessage = localize(error)
      showToast(audioPlayerLocale.value.playFailed(errorMessage), 'error')

      // 即使获取 URL 失败，也应该调用 playSong 以触发播放器的错误处理和弹窗逻辑
      const playableSong: PlayableSong = {
        ...song,
        musicUrl: null
      }
      startSong(playableSong)
    }
  }

  return {
    playSong
  }
}
