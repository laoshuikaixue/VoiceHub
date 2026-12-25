<template>
  <div
    :style="{
      '--lrc-size': getFontSize(settings.lyricFontSize.value, settings.lyricFontSizeMode.value),
      '--lrc-tran-size': getFontSize(
        settings.lyricTranFontSize.value,
        settings.lyricFontSizeMode.value
      ),
      '--lrc-roma-size': getFontSize(
        settings.lyricRomaFontSize.value,
        settings.lyricFontSizeMode.value
      ),
      '--lrc-bold': settings.lyricFontWeight.value,
      '--lrc-left-padding': `${settings.lyricHorizontalOffset.value}px`,
      'font-family': settings.LyricFont.value !== 'follow' ? settings.LyricFont.value : '',
      cursor: 'auto'
    }"
    :class="[
      'lyric',
      'normal',
      {
        'align-right': settings.lyricAlignRight.value
      }
    ]"
    @mouseleave="lrcAllLeave"
  >
    <div class="lyric-content">
      <Transition name="fade" mode="out-in">
        <div v-if="lyricManager.loading.value" class="lyric-loading">{{ locale.loading }}</div>
        <div v-else-if="!currentLyricData || currentLyricData.length === 0" class="lyric-loading">
          {{ locale.empty }}
        </div>
        <div
          v-else
          ref="lyricScrollContainer"
          class="lyric-scroll-container"
          tabindex="-1"
          @wheel="handleUserScroll"
          @touchstart="handleUserScroll"
        >
          <!-- 顶部占位 -->
          <div id="lrc-placeholder" class="placeholder" />
          <!-- 预处理后的歌词列表 -->
          <template v-for="(item, index) in processedLyrics" :key="`item-${index}`">
            <!-- 倒计时行 -->
            <div
              v-if="item.type === 'countdown'"
              class="countdown-line"
              :style="{
                animationPlayState: isPlaying ? 'running' : 'paused'
              }"
            >
              <Transition name="fade" mode="out-in">
                <div v-if="isCountdownVisible(item)" class="count-down">
                  <div
                    v-for="i in 3"
                    :key="i"
                    :style="{ opacity: getPointOpacity(item, i - 1) }"
                    class="point"
                  />
                </div>
              </Transition>
            </div>
            <!-- 歌词行 -->
            <div
              v-else
              :id="`lrc-${index}`"
              :class="getLyricLineClass(item, index)"
              :style="getLyricLineStyle(item, index)"
              @click="jumpSeek(item.data.startTime)"
            >
              <!-- 逐字歌词 -->
              <template v-if="isYrcMode">
                <div :ref="(el) => setYrcContentEl(index, el)" class="content">
                  <div
                    v-for="(text, textIndex) in item.data.words"
                    :key="textIndex"
                    :class="{
                      'content-text': true,
                      'end-with-space': text.word.endsWith(' ') || text.startTime === 0
                    }"
                  >
                    <span class="yrc-word" :lang="lineLanguages[item.originalIndex]">
                      {{ text.word }}
                    </span>
                  </div>
                </div>
              </template>
              <!-- 普通歌词 -->
              <template v-else>
                <span class="content" :lang="lineLanguages[item.originalIndex]">
                  {{ item.data.words.map((w) => w.word).join('') }}
                </span>
              </template>
              <!-- 翻译和音译 -->
              <template v-if="settings.swapTranRoma.value">
                <!-- 音译在前 -->
                <span v-if="item.data.romanLyric && settings.showRoma.value" class="roma" lang="en">
                  {{ item.data.romanLyric }}
                </span>
                <span
                  v-if="item.data.translatedLyric && settings.showTranslation.value"
                  class="tran"
                  lang="en"
                >
                  {{ item.data.translatedLyric }}
                </span>
              </template>
              <template v-else>
                <!-- 翻译在前（默认） -->
                <span
                  v-if="item.data.translatedLyric && settings.showTranslation.value"
                  class="tran"
                  lang="en"
                >
                  {{ item.data.translatedLyric }}
                </span>
                <span v-if="item.data.romanLyric && settings.showRoma.value" class="roma" lang="en">
                  {{ item.data.romanLyric }}
                </span>
              </template>
            </div>
          </template>
          <!-- 底部占位 -->
          <div class="placeholder" />
        </div>
      </Transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import type { LyricWord, LyricLine } from '@applemusic-like-lyrics/lyric'
import { useLyricManager } from '~/composables/useLyricManager'
import { useLyricSettings } from '~/composables/useLyricSettings'
import { useAudioPlayer } from '~/composables/useAudioPlayer'
import { useAudioPlayerControl } from '~/composables/useAudioPlayerControl'
import { detectLyricLanguages } from '~/utils/lyric/lyricLanguage'
import { useLocale } from '~/utils/locale'

const props = defineProps({
  currentTime: {
    type: Number,
    default: 0
  }
})

const lyricManager = useLyricManager()
const settings = useLyricSettings()
const audioPlayer = useAudioPlayer()
const audioPlayerControl = useAudioPlayerControl()
const { ui } = useLocale()
const locale = computed(() => ui.value?.lyrics || {})

const lyricScrollContainer = ref<HTMLElement | null>(null)

// 是否为逐字歌词模式
const isYrcMode = computed(() => {
  const format = lyricManager.lyricFormat.value
  return (
    settings.showYrc.value &&
    (format === 'qrc' || format === 'ttml' || format === 'word-by-word' || format === 'enhanced')
  )
})

// 获取当前使用的歌词数据
const currentLyricData = computed(() => lyricManager.lyrics.value)

// 基于整首歌词上下文推断的每行语言（用于 lang 属性，修正中日混合歌词字形）
const lineLanguages = computed(() => detectLyricLanguages(currentLyricData.value || []))

const isPlaying = computed(() => audioPlayer.getPlayingStatus().value)
const pageVisible = ref(typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')
const countdownTimeMs = ref(props.currentTime * 1000)

const getNowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** 获取当前用于渲染歌词的时间（毫秒），播放中直读音频元素以逐帧平滑推进 */
const getLiveTimeMs = (): number => {
  const audio = audioPlayerControl.audioPlayer.value
  if (
    isPlaying.value &&
    audio &&
    !audio.paused &&
    !audioPlayerControl.isDragging.value &&
    !audioPlayerControl.isLoadingNewSong.value &&
    Number.isFinite(audio.currentTime)
  ) {
    return audio.currentTime * 1000
  }
  return props.currentTime * 1000
}

/** 处理后的歌词项类型 */
type ProcessedLyricItem =
  | { type: 'lyric'; originalIndex: number; data: LyricLine }
  | { type: 'countdown'; startTime: number; duration: number }

/** 间奏倒计时最小时长（毫秒） */
const COUNTDOWN_THRESHOLD = 10000
/** 开头倒计时最小时长（毫秒） */
const INTRO_THRESHOLD = 3000

/** 预处理歌词数据 */
const processedLyrics = computed<ProcessedLyricItem[]>(() => {
  const lyrics = currentLyricData.value
  if (!lyrics || lyrics.length === 0) return []
  const result: ProcessedLyricItem[] = []
  // 检查开头是否需要倒计时
  const firstLyricStart = lyrics[0]?.startTime || 0
  if (settings.countDownShow.value && firstLyricStart >= INTRO_THRESHOLD) {
    result.push({
      type: 'countdown',
      startTime: 0,
      duration: firstLyricStart
    })
  }
  // 遍历歌词
  for (let i = 0; i < lyrics.length; i++) {
    const item = lyrics[i]
    if (!item) continue
    result.push({
      type: 'lyric',
      originalIndex: i,
      data: item
    })
    // 检查是否需要插入倒计时
    if (settings.countDownShow.value && i < lyrics.length - 1) {
      const currentEnd = item.endTime
      const nextStart = lyrics[i + 1]?.startTime || 0
      const gap = nextStart - currentEnd
      if (gap >= COUNTDOWN_THRESHOLD) {
        result.push({
          type: 'countdown',
          startTime: currentEnd,
          duration: gap
        })
      }
    }
  }
  return result
})

/** 倒计时是否可见 */
const isCountdownVisible = (item: ProcessedLyricItem): boolean => {
  if (item.type !== 'countdown') return false
  return countdownTimeMs.value + 500 < item.startTime + item.duration
}

const computeActiveLineIndices = (lyrics: ProcessedLyricItem[], currentSeek: number): number[] => {
  if (!lyrics || lyrics.length === 0) return []
  const activeCandidates: number[] = []

  for (let i = 0; i < lyrics.length; i++) {
    const item = lyrics[i]
    if (!item) continue
    let start = 0
    let end = Infinity
    if (item.type === 'lyric') {
      start = item.data.startTime || 0
      end = item.data.endTime ?? Infinity
    } else {
      start = item.startTime
      end = item.startTime + item.duration
    }

    if (currentSeek >= start && currentSeek < end) {
      activeCandidates.push(i)
    }
  }
  // 如果没有活跃行，找最近的上一行
  if (activeCandidates.length === 0 && currentSeek > 0) {
    const nextIndex = lyrics.findIndex((item) => {
      const start = item.type === 'lyric' ? item.data.startTime : item.startTime
      return (start || 0) > currentSeek
    })
    if (nextIndex === -1) return [lyrics.length - 1]
    if (nextIndex > 0) return [nextIndex - 1]
  }
  return activeCandidates
}

const areIndicesEqual = (left: number[], right: number[]): boolean => {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false
  }
  return true
}

/** 当前活跃的歌词行索引列表 */
const activeLineIndices = ref<number[]>(
  computeActiveLineIndices(processedLyrics.value, props.currentTime * 1000)
)

/** 首个高亮行索引 */
const firstActiveIndex = computed(() => {
  return activeLineIndices.value[0] ?? -1
})

/** 判断某行是否高亮 */
const isLineActive = (index: number): boolean => {
  return activeLineIndices.value.includes(index)
}

/**
 * 计算倒计时圆点透明度
 */
const getPointOpacity = (item: ProcessedLyricItem, index: number): number => {
  if (item.type !== 'countdown') return 0
  const perPointTime = item.duration / 3
  const currentTime = countdownTimeMs.value - item.startTime
  if (currentTime <= 0) return 0
  if (currentTime < perPointTime * (index + 1)) {
    const percentage = (currentTime - perPointTime * index) / perPointTime
    return 0.1 + 0.7 * (1 - percentage)
  }
  return 0.1
}

/** 当前滚动动画 ID */
let scrollAnimationId: number | null = null
/** 用户是否正在滚动 */
const userScrolling = ref(false)
/** 用户滚动恢复超时 ID */
let userScrollTimeoutId: ReturnType<typeof setTimeout> | null = null
/** 用户滚动恢复超时时间（毫秒） */
const USER_SCROLL_TIMEOUT = 3000

/**
 * 自主滚动
 */
const handleUserScroll = () => {
  userScrolling.value = true
  if (userScrollTimeoutId !== null) {
    clearTimeout(userScrollTimeoutId)
  }
  // 超时后恢复
  userScrollTimeoutId = setTimeout(() => {
    userScrolling.value = false
    userScrollTimeoutId = null
    lyricsScroll(firstActiveIndex.value)
  }, USER_SCROLL_TIMEOUT)
}

/**
 * 平滑滚动
 */
const smoothScrollTo = (container: HTMLElement, targetY: number, duration = 300) => {
  // 取消之前的动画
  if (scrollAnimationId !== null) {
    cancelAnimationFrame(scrollAnimationId)
    scrollAnimationId = null
  }
  // 计算起始位置和目标位置
  const startY = container.scrollTop
  const diff = targetY - startY
  // 如果差值很小，直接设置
  if (Math.abs(diff) < 0.5) {
    container.scrollTop = targetY
    return
  }
  const startTime = performance.now()
  const step = (currentTime: number) => {
    const elapsed = currentTime - startTime
    const progress = Math.min(elapsed / duration, 1)
    // easeInOutQuad 缓动
    const easedProgress =
      progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2
    container.scrollTop = startY + diff * easedProgress
    if (progress < 1) {
      scrollAnimationId = requestAnimationFrame(step)
    } else {
      scrollAnimationId = null
    }
  }
  scrollAnimationId = requestAnimationFrame(step)
}

/**
 * 歌词滚动
 */
const lyricsScroll = (index: number) => {
  const container = lyricScrollContainer.value
  if (!container) return
  // 用户滚动时不自动滚动
  if (userScrolling.value) return
  const lrcItemDom = document.getElementById(index >= 0 ? `lrc-${index}` : 'lrc-placeholder')
  if (!lrcItemDom) return
  // 计算目标滚动位置
  const containerHeight = container.clientHeight
  const elementTop = lrcItemDom.offsetTop
  const elementHeight = lrcItemDom.offsetHeight
  // 居中偏移滚动
  let targetY = elementTop - (containerHeight - elementHeight) * settings.lyricsScrollOffset.value
  // 确保不超出边界
  targetY = Math.max(0, Math.min(targetY, container.scrollHeight - container.clientHeight))
  // 执行平滑滚动
  smoothScrollTo(container, targetY, 500)
}

/**
 * 鼠标移出歌词区域恢复自动滚动
 */
const lrcAllLeave = () => {
  userScrolling.value = false
  if (userScrollTimeoutId !== null) {
    clearTimeout(userScrollTimeoutId)
    userScrollTimeoutId = null
  }
  lyricsScroll(firstActiveIndex.value)
}

const YRC_STYLE_KEYS = [
  '--yrc-mask-x',
  '--yrc-opacity',
  '--yrc-bright-alpha',
  '--yrc-dark-alpha',
  '--yrc-transform'
] as const

type YrcStyleKey = (typeof YRC_STYLE_KEYS)[number]
type YrcStyleVars = Record<YrcStyleKey, string>

/** 逐字歌词淡入淡出因子 */
const YRC_DIM_ALPHA = 0.3
/** 逐字歌词淡入淡出时间 */
const YRC_LINE_FADE_MS = 250
/** 淡入淡出行索引 */
const yrcFadingLineIndex = ref<number | null>(null)
/** 淡入淡出结束时间 */
const yrcFadingUntilAt = ref<number>(0)

/** 逐字歌词行的 DOM 容器引用与样式缓存 */
const yrcContentEls = new Map<number, HTMLElement>()
const renderedYrcLines = new Set<number>()
const wordStyleCache = new WeakMap<HTMLElement, Partial<YrcStyleVars>>()
let frameAnimationId: number | null = null
let hadActiveCountdown = false

const getYrcFadeFactor = (index: number, now: number): number => {
  if (yrcFadingLineIndex.value !== index) return 1
  if (now >= yrcFadingUntilAt.value) return 1
  const remain = yrcFadingUntilAt.value - now
  return Math.min(Math.max(remain / YRC_LINE_FADE_MS, 0), 1)
}

const computeYrcVars = (
  wordData: LyricWord,
  currentSeek: number,
  fadeFactor: number
): YrcStyleVars => {
  const duration = wordData.endTime - wordData.startTime
  const safeDuration = Math.max(duration, 1)
  const rawProgress = (currentSeek - wordData.startTime) / safeDuration
  const progress = Math.min(Math.max(rawProgress, 0), 1)
  const maskX = `${(1 - progress) * 100}%`
  const hasStarted = currentSeek >= wordData.startTime
  const brightAlpha = hasStarted ? YRC_DIM_ALPHA + (1 - YRC_DIM_ALPHA) * fadeFactor : YRC_DIM_ALPHA
  const darkAlpha = YRC_DIM_ALPHA

  let transform = 'scale(1)'
  if (progress > 0) {
    const scale = 1 + 0.08 * progress
    const y = -2 * progress
    transform = `scale(${scale}) translateY(${y}px)`
  }

  return {
    '--yrc-mask-x': maskX,
    '--yrc-opacity': '1',
    '--yrc-bright-alpha': `${brightAlpha}`,
    '--yrc-dark-alpha': `${darkAlpha}`,
    '--yrc-transform': transform
  }
}

const clearLineYrcStyles = (index: number) => {
  const container = yrcContentEls.get(index)
  if (container) {
    const children = container.children
    for (let i = 0; i < children.length; i++) {
      const wordEl = children[i] as HTMLElement | undefined
      if (!wordEl) continue
      for (const key of YRC_STYLE_KEYS) {
        wordEl.style.removeProperty(key)
      }
      wordStyleCache.delete(wordEl)
    }
  }
  renderedYrcLines.delete(index)
}

const clearAllYrcStyles = () => {
  for (const index of [...renderedYrcLines]) {
    clearLineYrcStyles(index)
  }
}

const applyLineYrcStyles = (index: number, currentSeek: number, now: number) => {
  const item = processedLyrics.value[index]
  const container = yrcContentEls.get(index)
  if (!item || item.type !== 'lyric' || !container) return

  const words = item.data.words
  const children = container.children
  const fadeFactor = getYrcFadeFactor(index, now)
  const count = Math.min(words.length, children.length)

  for (let i = 0; i < count; i++) {
    const word = words[i]
    const wordEl = children[i] as HTMLElement | undefined
    if (!word || !wordEl) continue
    const nextVars = computeYrcVars(word, currentSeek, fadeFactor)
    let prevVars = wordStyleCache.get(wordEl)
    if (!prevVars) {
      prevVars = {}
      wordStyleCache.set(wordEl, prevVars)
    }
    for (const key of YRC_STYLE_KEYS) {
      const nextVal = nextVars[key]
      if (prevVars[key] !== nextVal) {
        wordEl.style.setProperty(key, nextVal)
        prevVars[key] = nextVal
      }
    }
  }
  renderedYrcLines.add(index)
}

const isYrcLineOn = (index: number): boolean => {
  return isLineActive(index) || yrcFadingLineIndex.value === index
}

const setYrcContentEl = (index: number, el: Element | ComponentPublicInstance | null) => {
  if (
    (typeof HTMLElement !== 'undefined' && el instanceof HTMLElement) ||
    (el && typeof el === 'object' && 'children' in el)
  ) {
    const htmlEl = el as HTMLElement
    yrcContentEls.set(index, htmlEl)
    if (isYrcMode.value && isYrcLineOn(index)) {
      applyLineYrcStyles(index, getLiveTimeMs(), getNowMs())
    }
  } else {
    yrcContentEls.delete(index)
    renderedYrcLines.delete(index)
  }
}

/** 同步单帧的活跃行、倒计时及逐字样式 */
const syncFrame = (currentSeek: number, forceCountdownSync = false) => {
  const now = getNowMs()
  const lyrics = processedLyrics.value
  const prevFirst = activeLineIndices.value[0] ?? -1
  const nextIndices = computeActiveLineIndices(lyrics, currentSeek)
  const nextFirst = nextIndices[0] ?? -1

  if (!areIndicesEqual(activeLineIndices.value, nextIndices)) {
    // 换行时同步开启旧行淡出，避免换行首帧先清样式再淡出引起闪烁
    if (
      isPlaying.value &&
      isYrcMode.value &&
      prevFirst >= 0 &&
      prevFirst !== nextFirst &&
      lyrics[prevFirst]?.type === 'lyric'
    ) {
      yrcFadingLineIndex.value = prevFirst
      yrcFadingUntilAt.value = now + YRC_LINE_FADE_MS
    }
    activeLineIndices.value = nextIndices
  }

  // 淡出到期后结束旧行高亮状态
  if (yrcFadingLineIndex.value !== null && now >= yrcFadingUntilAt.value) {
    yrcFadingLineIndex.value = null
  }

  const hasCountdown = nextIndices.some((idx) => lyrics[idx]?.type === 'countdown')
  if (hasCountdown || hadActiveCountdown || forceCountdownSync) {
    countdownTimeMs.value = currentSeek
  }
  hadActiveCountdown = hasCountdown

  if (!isYrcMode.value) {
    if (renderedYrcLines.size > 0) clearAllYrcStyles()
    return
  }

  const onLines = new Set<number>()
  for (const idx of nextIndices) {
    if (lyrics[idx]?.type === 'lyric') onLines.add(idx)
  }
  if (yrcFadingLineIndex.value !== null && lyrics[yrcFadingLineIndex.value]?.type === 'lyric') {
    onLines.add(yrcFadingLineIndex.value)
  }

  for (const idx of [...renderedYrcLines]) {
    if (!onLines.has(idx)) clearLineYrcStyles(idx)
  }
  for (const idx of onLines) {
    applyLineYrcStyles(idx, currentSeek, now)
  }
}

const stopFrameLoop = () => {
  if (frameAnimationId !== null) {
    cancelAnimationFrame(frameAnimationId)
    frameAnimationId = null
  }
}

const shouldRunFrameLoop = computed(
  () =>
    isPlaying.value &&
    pageVisible.value &&
    !lyricManager.loading.value &&
    processedLyrics.value.length > 0
)

const startFrameLoop = () => {
  if (frameAnimationId !== null || typeof requestAnimationFrame !== 'function') return
  const tick = () => {
    if (!shouldRunFrameLoop.value) {
      frameAnimationId = null
      return
    }
    syncFrame(getLiveTimeMs())
    frameAnimationId = requestAnimationFrame(tick)
  }
  syncFrame(getLiveTimeMs())
  frameAnimationId = requestAnimationFrame(tick)
}

const syncPageVisibility = () => {
  pageVisible.value = typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
}

const getLyricLineClass = (item: ProcessedLyricItem, index: number) => {
  if (item.type !== 'lyric') return []
  const lyricData = item.data
  const isOn = isYrcMode.value ? isYrcLineOn(index) : isLineActive(index)
  return [
    'lrc-line',
    isYrcMode.value ? 'is-yrc' : 'is-lrc',
    {
      on: isOn,
      'is-bg': lyricData.isBG,
      'is-duet': lyricData.isDuet
    }
  ]
}

const getLyricLineStyle = (item: ProcessedLyricItem, index: number) => {
  if (item.type !== 'lyric') return {}

  // 如果用户正在滚动，或者模糊设置关闭，则不模糊
  if (!settings.lyricsBlur.value || userScrolling.value) return { filter: 'blur(0)' }

  const activeIdx = firstActiveIndex.value
  const isOn = isLineActive(index)
  return {
    filter: isOn ? 'blur(0)' : `blur(${Math.min(Math.abs(activeIdx - index) * 1.8, 10)}px)`
  }
}

const jumpSeek = (time: number) => {
  if (!time) return
  userScrolling.value = false
  if (userScrollTimeoutId !== null) {
    clearTimeout(userScrollTimeoutId)
    userScrollTimeoutId = null
  }

  const offsetMs = settings.lyricOffset.value
  const targetTime = (time - offsetMs) / 1000

  audioPlayerControl.seekAndPlay(targetTime)
}

// Utils
const getFontSize = (size: number, mode: string) => {
  if (mode === 'adaptive') {
    return `calc(${size} / 1080 * 100vh)`
  }
  return `${size}px`
}

// Watchers
watch(firstActiveIndex, (val) => {
  lyricsScroll(val)
})

watch(
  () => props.currentTime,
  () => {
    syncFrame(getLiveTimeMs(), !isPlaying.value)
  }
)

watch([processedLyrics, isYrcMode], () => {
  yrcFadingLineIndex.value = null
  clearAllYrcStyles()
  nextTick().then(() => {
    syncFrame(getLiveTimeMs(), true)
    lyricsScroll(firstActiveIndex.value)
  })
})

watch(shouldRunFrameLoop, (running) => {
  if (running) {
    startFrameLoop()
  } else {
    stopFrameLoop()
    if (!isPlaying.value) {
      yrcFadingLineIndex.value = null
    }
    syncFrame(getLiveTimeMs(), true)
  }
})

onMounted(() => {
  syncPageVisibility()
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', syncPageVisibility)
  }
  nextTick().then(() => {
    syncFrame(getLiveTimeMs(), true)
    lyricsScroll(firstActiveIndex.value)
    if (shouldRunFrameLoop.value) startFrameLoop()
  })
})

onBeforeUnmount(() => {
  stopFrameLoop()
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', syncPageVisibility)
  }
  yrcContentEls.clear()
  renderedYrcLines.clear()
  if (scrollAnimationId !== null) {
    cancelAnimationFrame(scrollAnimationId)
    scrollAnimationId = null
  }
  if (userScrollTimeoutId !== null) {
    clearTimeout(userScrollTimeoutId)
    userScrollTimeoutId = null
  }
})
</script>

<style lang="scss" scoped>
.lyric {
  position: relative;
  width: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  height: 100%;
  overflow: hidden;
  .lyric-scroll-container {
    width: 100%;
    height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
    padding-left: var(--lrc-left-padding, 10px);
    padding-right: 80px;
    box-sizing: border-box;
    /* 隐藏滚动条 */
    scrollbar-width: none;
    -ms-overflow-style: none;
    &::-webkit-scrollbar {
      display: none;
    }
    @media (max-width: 990px) {
      padding-right: 20px;
    }
  }
  .placeholder {
    width: 100%;
    &:first-child {
      height: 300px;
      display: flex;
      align-items: flex-end;
    }
    &:last-child {
      height: 0;
      padding-top: 100%;
    }
  }
  .lyric-content {
    width: 100%;
    height: 100%;
  }

  /* 倒计时行 */
  .countdown-line {
    margin: 6px 0;
    padding: 10px 16px;
    display: flex;
    align-items: center;
    min-height: 48px;
    .count-down {
      display: flex;
      flex-direction: row-reverse;
      align-items: center;
      animation: breathe 4s ease-in-out infinite;
      .point {
        width: 28px;
        height: 28px;
        margin-right: 12px;
        border-radius: 50%;
        background-color: rgb(var(--main-cover-color, 255, 255, 255));
        transition: opacity 0.5s;
        @media (max-width: 900px) {
          width: 24px;
          height: 24px;
        }
        @media (max-width: 700px) {
          width: 20px;
          height: 20px;
        }
      }
    }
  }

  .lrc-line {
    position: relative;
    display: flex;
    flex-direction: column;
    margin: 6px 0;
    padding: 10px 16px;
    transform: scale(0.95);
    transform-origin: left center;
    will-change: filter, opacity, transform;
    transition:
      filter 0.35s,
      opacity 0.35s,
      transform 0.5s cubic-bezier(0.25, 0.1, 0.25, 1);
    cursor: pointer;
    width: 100%;
    .content {
      display: block;
      font-size: var(--lrc-size);
      font-weight: var(--lrc-bold);
      width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
      white-space: normal;
      hyphens: auto;
      .content-text {
        position: relative;
        display: inline-block;
        overflow: visible;
        overflow-wrap: anywhere;
        word-break: break-word;
        white-space: normal;
        .yrc-word {
          display: inline-block;
          box-sizing: border-box;
          padding-block: 0.2em;
          margin-block: -0.2em;
          /* 非当前行逐字透明度提高，保证深色背景上可读 */
          opacity: var(--yrc-opacity, 0.45);
        }
        &.end-with-space {
          margin-right: 12px;
          &:last-child {
            margin-right: 0;
          }
        }
      }
    }
    .tran {
      margin-top: 8px;
      opacity: 0.6;
      font-size: var(--lrc-tran-size);
      transition: opacity 0.35s;
      width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
      white-space: normal;
      hyphens: auto;
    }
    .roma {
      margin-top: 4px;
      opacity: 0.5;
      font-size: var(--lrc-roma-size);
      transition: opacity 0.35s;
      width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
      white-space: normal;
      hyphens: auto;
    }
    &.is-lrc {
      /* 非当前行歌词：原 0.3 对比度过低 */
      opacity: 0.46;
    }
    &.is-yrc {
      .content {
        display: flex;
        flex-wrap: wrap;
        width: 100%;
        overflow-wrap: anywhere;
        word-break: break-word;
        white-space: normal;
      }
      .tran,
      .roma {
        opacity: 0.42;
      }
      &.is-bg {
        opacity: 0.46;
        transform: scale(0.7);
        padding: 0px 20px;
      }
      &.is-duet {
        transform-origin: right;
        .content,
        .tran,
        .roma {
          text-align: right;
          justify-content: flex-end;
        }
      }
    }
    &.on {
      opacity: 1 !important;
      transform: scale(1);
      .tran,
      .roma {
        opacity: 0.72;
      }
      &.is-bg {
        opacity: 0.85 !important;
      }
    }
    &::before {
      content: '';
      display: block;
      position: absolute;
      left: 0px;
      top: 0;
      width: 100%;
      height: 100%;
      border-radius: 8px;
      background-color: rgba(var(--main-cover-color, 255, 255, 255), 0.14);
      opacity: 0;
      z-index: 0;
      transform: scale(1.05);
      transition:
        transform 0.35s ease,
        opacity 0.35s ease;
      pointer-events: none;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .lrc-line:hover {
      opacity: 1;
      &::before {
        transform: scale(1);
        opacity: 1;
      }
    }
    .lrc-line:active {
      &::before {
        transform: scale(0.95);
      }
    }
  }
  &.flex-end,
  &.align-right {
    span {
      text-align: right;
    }
    .placeholder {
      justify-content: flex-end;
    }
    .lrc-line {
      transform-origin: right;
      .content {
        text-align: right;
      }
      &.is-duet {
        transform-origin: left;
        .content,
        .tran,
        .roma {
          text-align: left;
          justify-content: flex-start;
        }
      }
    }
    .countdown-line {
      justify-content: flex-end;
      .count-down {
        flex-direction: row;
      }
    }
  }
  &.center,
  &.pure {
    span {
      text-align: center !important;
    }
    .placeholder {
      justify-content: center !important;
    }
    .lrc-line {
      transform-origin: center !important;
      .content {
        text-align: center !important;
        justify-content: center !important;
      }
    }
    .countdown-line {
      justify-content: center;
    }
  }

  /* 逐字歌词：激活行启用 mask 动画 */
  .lrc-line.is-yrc.on {
    .content-text {
      .yrc-word {
        will-change: -webkit-mask-position-x;
        mask-image: linear-gradient(
          to right,
          rgba(0, 0, 0, var(--yrc-bright-alpha, 1)) 45.4545454545%,
          rgba(0, 0, 0, var(--yrc-dark-alpha, 0.3)) 54.5454545455%
        );
        mask-size: 220% 100%;
        mask-repeat: no-repeat;
        -webkit-mask-image: linear-gradient(
          to right,
          rgba(0, 0, 0, var(--yrc-bright-alpha, 1)) 45.4545454545%,
          rgba(0, 0, 0, var(--yrc-dark-alpha, 0.3)) 54.5454545455%
        );
        -webkit-mask-size: 220% 100%;
        -webkit-mask-repeat: no-repeat;
        mask-position-x: var(--yrc-mask-x, 0%);
        -webkit-mask-position-x: var(--yrc-mask-x, 0%);
        transition: none;
      }
    }
  }
}

.lyric-loading {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  color: var(--lyrics-modal-text, #ffffff);
}
</style>
