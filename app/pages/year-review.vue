<template>
  <div class="year-review-reader">
    <Head
      ><Title>{{ locale.reportTitle }} | {{ siteTitle }}</Title></Head
    >
    <header class="yr-reader-header">
      <NuxtLink to="/" class="yr-home" :aria-label="locale.backHome"
        ><Icon name="arrow-left" :size="19" /><span :title="siteTitle">{{
          siteTitle
        }}</span></NuxtLink
      >
      <span class="yr-edition">{{ data ? locale.edition(data.year) : locale.hintLabel }}</span>
      <span v-if="data" class="yr-page-count" aria-live="polite"
        >{{ String(currentIndex + 1).padStart(2, '0') }} /
        {{ String(chapters.length).padStart(2, '0') }}</span
      >
    </header>
    <main v-if="pending" class="yr-state">
      <AppSpinner :size="36" />
      <p>{{ locale.loading }}</p>
    </main>
    <main v-else-if="error" class="yr-state">
      <Icon name="warning" :size="40" />
      <h1>{{ locale.errorTitle }}</h1>
      <p>{{ localizedError }}</p>
      <button class="yr-button" type="button" @click="refresh">{{ locale.retry }}</button>
    </main>
    <main v-else-if="isEmpty" class="yr-state">
      <div class="yr-empty-record" aria-hidden="true"><Icon name="music" :size="48" /></div>
      <h1>{{ locale.emptyTitle }}</h1>
      <p>{{ locale.emptyDesc }}</p>
      <NuxtLink class="yr-button" to="/?tab=request">{{ locale.goRequest }}</NuxtLink>
    </main>
    <template v-else>
      <div class="yr-cover-preload" aria-hidden="true">
        <PlayerCover
          v-for="source in preloadCovers"
          :key="source.src"
          :src="source.src"
          :fallback-src="source.fallbackSrc"
          retry-once
        />
      </div>
      <div
        ref="viewportRef"
        class="yr-reader-viewport"
        tabindex="-1"
        @wheel="handleWheel"
        @touchstart.passive="handleTouchStart"
        @touchend.passive="handleTouchEnd"
      >
        <Transition name="yr-turn" mode="out-in">
          <YearReviewStory
            :key="currentChapter"
            ref="storyRef"
            :chapter="currentChapter"
            :data="data"
            :exporting="exporting"
            :export-error="exportError"
            @share="exportCard"
          />
        </Transition>
      </div>
      <footer class="yr-reader-footer">
        <p class="yr-current-chapter">{{ locale.chapters[currentChapter] }}</p>
        <nav class="yr-chapter-nav" :aria-label="locale.chapterNavigation">
          <button
            v-for="(chapter, index) in chapters"
            :key="chapter"
            type="button"
            :class="{ active: index === currentIndex }"
            :aria-label="locale.chapters[chapter]"
            :aria-current="index === currentIndex ? 'step' : undefined"
            @click="goToSlide(index)"
          >
            <span />
          </button>
        </nav>
        <div class="yr-nav-actions">
          <button
            type="button"
            :disabled="currentIndex === 0 || isAnimating"
            :aria-label="locale.previous"
            @click="goToSlide(currentIndex - 1)"
          >
            <Icon name="arrow-left" :size="19" /></button
          ><button
            type="button"
            :disabled="currentIndex === chapters.length - 1 || isAnimating"
            :aria-label="locale.next"
            @click="goToSlide(currentIndex + 1)"
          >
            <Icon name="arrow-right" :size="19" />
          </button>
        </div>
      </footer>
      <details class="yr-methodology">
        <summary>{{ locale.dataNotes }}</summary>
        <p>{{ locale.recordNote }}</p>
        <p>{{ locale.playedNote }}</p>
        <p>{{ locale.receivedVotesNote }}</p>
        <p>{{ locale.durationNote }}</p>
        <p>{{ locale.artistNote }}</p>
        <p>{{ locale.collaborationNote }} {{ locale.replayNote }}</p>
        <p>{{ locale.sharePrivacy }}</p>
        <p>{{ locale.asOf(data.asOf) }}</p>
      </details>
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '~/components/UI/Icon.vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import YearReviewStory from '~/components/year-review/YearReviewStory.vue'
import PlayerCover from '~/components/UI/AudioPlayer/PlayerCover.vue'
import { useSiteConfig } from '~/composables/useSiteConfig'
import { useLocale } from '~/utils/locale'
import { useServerErrors } from '~/composables/useLocaleText'
import {
  clampYearReviewIndex,
  getYearReviewChapters,
  getYearReviewCoverSources
} from '~/utils/year-review'
import '~/assets/css/year-review.css'
const { yearReview: locale } = useLocale()
const { siteTitle, initSiteConfig } = useSiteConfig()
const { localize } = useServerErrors()
const { data: responseData, pending, error, refresh } = await useFetch('/api/user/year-review')
const data = computed(() => responseData.value?.data || null)
const preloadCovers = computed(() => getYearReviewCoverSources(data.value))
const localizedError = computed(() =>
  error.value ? localize(error.value, locale.value.errorDesc) : ''
)
const isEmpty = computed(
  () =>
    !data.value ||
    ![
      data.value.totalRequests,
      data.value.totalVotes,
      data.value.collaborationCount,
      data.value.replayRequestCount
    ].some((value) => value > 0)
)
const chapters = computed(() => getYearReviewChapters(data.value))
const currentIndex = ref(0)
const currentChapter = computed(() => chapters.value[currentIndex.value] || 'intro')
const isAnimating = ref(false)
const viewportRef = ref(null)
const storyRef = ref(null)
let transitionTimer = null
let touchStart = null
const goToSlide = async (index) => {
  if (
    isAnimating.value ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= chapters.value.length ||
    index === currentIndex.value
  )
    return
  isAnimating.value = true
  currentIndex.value = index
  transitionTimer = setTimeout(() => {
    isAnimating.value = false
  }, 500)
  await nextTick()
  if (viewportRef.value) viewportRef.value.scrollTop = 0
}
watch(chapters, (value) => {
  currentIndex.value = clampYearReviewIndex(currentIndex.value, value.length)
})
const canTurn = (delta) => {
  const element = viewportRef.value
  return (
    element &&
    (delta > 0
      ? element.scrollTop + element.clientHeight >= element.scrollHeight - 2
      : element.scrollTop <= 0)
  )
}
const handleWheel = (event) => {
  if (
    Math.abs(event.deltaY) < 35 ||
    !canTurn(event.deltaY) ||
    event.target.closest('button, a, input, select, textarea')
  )
    return
  goToSlide(currentIndex.value + (event.deltaY > 0 ? 1 : -1))
}
const handleTouchStart = (event) => {
  if (event.target.closest('button, a, input, select, textarea')) {
    touchStart = null
    return
  }
  touchStart = {
    x: event.touches[0].clientX,
    y: event.touches[0].clientY,
    down: canTurn(1),
    up: canTurn(-1)
  }
}
const handleTouchEnd = (event) => {
  if (!touchStart) return
  const dy = touchStart.y - event.changedTouches[0].clientY
  const dx = touchStart.x - event.changedTouches[0].clientX
  const allowed = dy > 0 ? touchStart.down : touchStart.up
  touchStart = null
  if (allowed && Math.abs(dy) > 65 && Math.abs(dy) > Math.abs(dx) && canTurn(dy))
    goToSlide(currentIndex.value + (dy > 0 ? 1 : -1))
}
const handleKeydown = (event) => {
  if (event.target.closest('button, a, input, select, textarea, [contenteditable="true"]')) return
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(event.key)) {
    event.preventDefault()
    goToSlide(currentIndex.value + 1)
  } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) {
    event.preventDefault()
    goToSlide(currentIndex.value - 1)
  }
}
const exporting = ref(false)
const exportError = ref('')
let exportUrl = ''
let exportTimer = null
let disposed = false
const clearExport = () => {
  clearTimeout(exportTimer)
  if (exportUrl) URL.revokeObjectURL(exportUrl)
  exportUrl = ''
}
const exportCard = async () => {
  if (exporting.value) return
  const element = storyRef.value?.getShareElement()
  if (!element) return
  exporting.value = true
  exportError.value = ''
  try {
    await initSiteConfig()
    await nextTick()
    if (disposed) return
    const { toBlob } = await import('html-to-image')
    const blob = await toBlob(element, {
      pixelRatio: 2,
      skipFonts: true,
      style: { transform: 'none', boxShadow: 'none' }
    })
    if (disposed) return
    if (!blob) throw new Error('图片生成失败')
    clearExport()
    exportUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = exportUrl
    link.download = `VoiceHub-${data.value.year}.png`
    document.body.appendChild(link)
    link.click()
    link.remove()
    exportTimer = setTimeout(clearExport, 10_000)
  } catch (failure) {
    if (!disposed) exportError.value = localize(failure, locale.value.exportFailed)
  } finally {
    exporting.value = false
  }
}
onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  void initSiteConfig()
})
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('keydown', handleKeydown)
  clearTimeout(transitionTimer)
  clearExport()
})
</script>
