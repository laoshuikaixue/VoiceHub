<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="opacity-0 scale-95"
      enter-to-class="opacity-100 scale-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100 scale-100"
      leave-to-class="opacity-0 scale-95"
    >
      <div
        v-if="show"
        class="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-bg-primary-80 backdrop-blur-sm"
        @click.self="closeModal"
      >
        <div
          class="w-full max-w-2xl bg-bg-secondary border border-border-secondary rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          <!-- 头部 -->
          <div
            class="p-6 pb-4 flex items-center justify-between gap-4 border-b border-border-secondary-50 shrink-0"
          >
            <div class="min-w-0">
              <h3 class="text-xl font-black text-text-primary tracking-tight flex items-center gap-3">
                <span
                  class="w-10 h-10 rounded-xl bg-primary-hover-10 flex items-center justify-center text-primary shrink-0"
                >
                  <Timer :size="20" />
                </span>
                {{ t('durationBackfillModal.title') }}
              </h3>
              <p class="text-xs text-text-tertiary mt-2 ml-13">
                {{ t('durationBackfillModal.subtitle') }}
              </p>
            </div>
            <button
              class="flex items-center justify-center p-3 bg-bg-tertiary-50 hover:bg-bg-tertiary text-text-tertiary hover:text-text-primary rounded-xl transition-all shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
              :disabled="running"
              @click="closeModal"
            >
              <X :size="20" />
            </button>
          </div>

          <!-- 主体 -->
          <div class="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
            <!-- 歌曲范围 -->
            <section class="space-y-3">
              <h4 class="text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">
                {{ t('durationBackfillModal.scopeTitle') }}
              </h4>
              <div class="grid gap-3 sm:grid-cols-3">
                <button
                  v-for="option in scopeOptions"
                  :key="option.value"
                  type="button"
                  :disabled="running"
                  :class="[
                    'text-left p-4 rounded-xl border transition-all disabled:cursor-not-allowed',
                    scope === option.value
                      ? 'bg-primary-hover-10 border-primary-30'
                      : 'bg-bg-primary-30 border-border-secondary-60 hover:border-border-tertiary'
                  ]"
                  @click="scope = option.value"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-black text-text-primary">{{ option.label }}</span>
                    <span
                      v-if="scope === option.value"
                      class="w-2 h-2 rounded-full bg-primary shrink-0"
                    />
                  </div>
                  <p class="text-[10px] text-text-tertiary mt-1 leading-relaxed">{{ option.desc }}</p>
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2">
                    <span class="text-[10px] font-bold text-text-secondary">
                      {{ t('durationBackfillModal.missingCount', '', option.summary.missing) }}
                    </span>
                    <span v-if="option.summary.fillable" class="text-[10px] font-bold text-primary">
                      {{ t('durationBackfillModal.completableCount', '', option.summary.fillable) }}
                    </span>
                  </div>
                </button>
              </div>
              <p v-if="activeSummary.unsupported > 0" class="text-[11px] text-warning px-1 leading-relaxed">
                {{ t('durationBackfillModal.unsupportedHint', '', activeSummary.unsupported) }}
              </p>
            </section>

            <!-- 重试设置 -->
            <section
              class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-bg-primary-30 border border-border-secondary-60 rounded-xl px-4 py-3"
            >
              <div class="min-w-0">
                <p class="text-xs font-bold text-text-primary">{{ t('durationBackfillModal.autoRetry') }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">
                  {{ t('durationBackfillModal.autoRetryHint') }}
                </p>
              </div>
              <CustomSelect
                v-model="retryCount"
                :options="retryOptions"
                :disabled="running"
                class-name="w-full sm:w-32 shrink-0"
              />
            </section>

            <!-- 进度与结果 -->
            <section
              v-if="running || finished || stopped"
              class="space-y-3 border border-border-secondary-60 rounded-xl p-4 bg-bg-primary-30"
            >
              <div class="flex items-center justify-between gap-3">
                <p class="text-xs font-bold text-text-primary flex items-center gap-2">
                  <Loader2 v-if="running" :size="14" class="animate-spin text-primary" />
                  {{ running ? t('durationBackfillModal.processing') : t('durationBackfillModal.resultTitle') }}
                </p>
                <span class="text-[11px] font-bold text-text-secondary">
                  {{ t('durationBackfillModal.progress', '', progress.done, progress.total) }}
                </span>
              </div>
              <div class="h-2 bg-bg-tertiary rounded-full overflow-hidden">
                <div
                  class="h-full bg-primary rounded-full transition-all duration-300"
                  :style="{ width: progressPercent + '%' }"
                />
              </div>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-bold">
                <span class="text-success">
                  {{ t('durationBackfillModal.successLabel') }} {{ progress.success }}
                </span>
                <span class="text-error">
                  {{ t('durationBackfillModal.failedLabel') }} {{ progress.failed }}
                </span>
                <span v-if="running && retrying.title" class="text-warning">
                  {{
                    t(
                      'durationBackfillModal.retrying',
                      '',
                      retrying.title,
                      retrying.attempt,
                      retrying.total
                    )
                  }}
                </span>
              </div>
              <p v-if="!running" class="text-[11px] text-text-tertiary">
                {{
                  stopped
                    ? t('durationBackfillModal.stoppedHint', '', progress.success, progress.failed)
                    : t('durationBackfillModal.resultSummary', '', progress.success, progress.failed)
                }}
              </p>
              <div v-if="failedItems.length" class="space-y-2">
                <p class="text-[10px] font-black text-text-disabled uppercase tracking-widest">
                  {{ t('durationBackfillModal.failedList') }}
                </p>
                <ul class="space-y-1.5 max-h-40 overflow-y-auto custom-scrollbar pr-1">
                  <li
                    v-for="item in failedItems"
                    :key="item.id"
                    class="flex items-start justify-between gap-3 bg-bg-secondary-40 rounded-lg px-3 py-2"
                  >
                    <div class="min-w-0">
                      <p class="text-[11px] font-bold text-text-primary truncate">{{ item.title }}</p>
                      <p class="text-[10px] text-text-tertiary truncate">{{ item.artist }}</p>
                    </div>
                    <span class="text-[10px] font-bold text-error shrink-0 pt-0.5">
                      {{ item.errorText || t(getDurationFailureTextKey(item.reason)) }}
                    </span>
                  </li>
                </ul>
              </div>
            </section>

            <!-- 空状态提示 -->
            <p
              v-else-if="activeSummary.missing === 0"
              class="text-xs text-text-tertiary text-center py-6"
            >
              {{ t('durationBackfillModal.alreadyComplete') }}
            </p>
            <p
              v-else-if="activeSummary.fillable === 0"
              class="text-xs text-text-tertiary text-center py-6"
            >
              {{ t('durationBackfillModal.noTargets') }}
            </p>
          </div>

          <!-- 底部 -->
          <div
            class="p-6 border-t border-border-secondary-50 bg-bg-secondary-50 flex items-center justify-end gap-3 shrink-0"
          >
            <button
              v-if="running"
              class="flex items-center gap-2 px-6 py-3 bg-error-10 hover:bg-error-20 text-error text-xs font-black rounded-xl transition-all uppercase tracking-widest"
              @click="stop"
            >
              <Square :size="14" /> {{ t('durationBackfillModal.stop') }}
            </button>
            <template v-else>
              <button
                class="px-6 py-3 bg-bg-tertiary hover:bg-bg-quaternary text-text-secondary text-xs font-black rounded-xl transition-all uppercase tracking-widest"
                @click="closeModal"
              >
                {{
                  finished || stopped
                    ? t('durationBackfillModal.close')
                    : t('durationBackfillModal.cancel')
                }}
              </button>
              <button
                :disabled="activeSummary.fillable === 0 || !can('songs:write')"
                class="flex items-center gap-2 px-6 py-3 bg-primary-hover hover:bg-primary text-text-primary text-xs font-black rounded-xl transition-all uppercase tracking-widest disabled:opacity-50 disabled:cursor-not-allowed"
                @click="start"
              >
                <Play :size="14" /> {{ t('durationBackfillModal.start') }}
              </button>
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Timer, X, Square, Play, Loader2 } from '@lucide/vue'
import CustomSelect from '~/components/UI/Common/CustomSelect.vue'
import { usePermissions } from '~/composables/usePermissions'
import { useAuth } from '~/composables/useAuth'
import { useLocale } from '~/utils/locale'
import { useLocaleText, useServerErrors } from '~/composables/useLocaleText'
import {
  getDurationFailureTextKey,
  getDurationFillTargets,
  isRetryableDurationFailure,
  requestDurationWithRetry,
  summarizeDurationScope
} from '~/utils/duration-backfill'

// 同时请求音源的歌曲数量，避免触发平台限流
const CONCURRENCY = 3
const RETRY_OPTIONS = [0, 1, 2, 3]
const EMPTY_RETRYING = { id: null, title: '', attempt: 0, total: 0 }

const { can } = usePermissions()
const { getAuthConfig } = useAuth()
const { admin } = useLocale()
const { localize: localizeServerError } = useServerErrors()
const { t } = useLocaleText(computed(() => admin.value?.songManagement || {}))

const props = defineProps({
  show: {
    type: Boolean,
    default: false
  },
  // 全部歌曲
  songs: {
    type: Array,
    default: () => []
  },
  // 当前筛选结果
  filteredSongs: {
    type: Array,
    default: () => []
  },
  // 当前勾选的歌曲
  selectedSongs: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['close', 'updated'])

const scope = ref('all')
const retryCount = ref(2)
const running = ref(false)
const finished = ref(false)
const stopped = ref(false)
const progress = ref({ done: 0, total: 0, success: 0, failed: 0 })
const retrying = ref({ ...EMPTY_RETRYING })
const failedItems = ref([])
let abortController = null

const scopeSources = computed(() => ({
  all: props.songs || [],
  filtered: props.filteredSongs || [],
  selected: props.selectedSongs || []
}))

const scopeOptions = computed(() => [
  {
    value: 'all',
    label: t('durationBackfillModal.scopeAll'),
    desc: t('durationBackfillModal.scopeAllDesc'),
    summary: summarizeDurationScope(scopeSources.value.all)
  },
  {
    value: 'filtered',
    label: t('durationBackfillModal.scopeFiltered'),
    desc: t('durationBackfillModal.scopeFilteredDesc'),
    summary: summarizeDurationScope(scopeSources.value.filtered)
  },
  {
    value: 'selected',
    label: t('durationBackfillModal.scopeSelected'),
    desc: t('durationBackfillModal.scopeSelectedDesc'),
    summary: summarizeDurationScope(scopeSources.value.selected)
  }
])

const activeSummary = computed(() => {
  const option = scopeOptions.value.find((item) => item.value === scope.value)
  return option?.summary || { total: 0, missing: 0, fillable: 0, unsupported: 0 }
})

const progressPercent = computed(() => {
  if (!progress.value.total) return 0
  return Math.round((progress.value.done / progress.value.total) * 100)
})

const retryOptions = computed(() =>
  RETRY_OPTIONS.map((count) => ({
    value: count,
    label:
      count === 0
        ? t('durationBackfillModal.retryOff')
        : t('durationBackfillModal.retryTimes', '', count)
  }))
)

const sleepWithSignal = (ms, signal) =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function onAbort() {
      done()
    }
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

const requestSongDuration = async (song, signal) => {
  try {
    const response = await $fetch('/api/admin/songs/duration', {
      method: 'POST',
      body: { songId: song.id },
      signal,
      ...getAuthConfig()
    })
    const durationSeconds = Number(response?.durationSeconds)
    if (response?.success && Number.isFinite(durationSeconds) && durationSeconds > 0) {
      return { ok: true, durationSeconds }
    }
    return { ok: false, reason: response?.reason || 'failed' }
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') return { ok: false, aborted: true }
    return { ok: false, reason: 'failed', errorText: localizeServerError(error) }
  }
}

const fillSongDuration = async (song, signal) => {
  const maxRetries = Math.max(0, Number(retryCount.value) || 0)
  const result = await requestDurationWithRetry({
    maxRetries,
    attempt: () => requestSongDuration(song, signal),
    isRetryable: (entry) => !entry.aborted && !entry.ok && isRetryableDurationFailure(entry.reason),
    onRetry: (attempt) => {
      retrying.value = { id: song.id, title: song.title || '', attempt, total: maxRetries }
    },
    wait: (ms) => sleepWithSignal(ms, signal),
    isAborted: () => signal.aborted
  })
  if (retrying.value.id === song.id) retrying.value = { ...EMPTY_RETRYING }
  return result
}

const start = async () => {
  if (running.value || !can('songs:write')) return
  const targets = getDurationFillTargets(scopeSources.value[scope.value])
  if (!targets.length) return

  abortController = new AbortController()
  const { signal } = abortController
  running.value = true
  finished.value = false
  stopped.value = false
  failedItems.value = []
  retrying.value = { ...EMPTY_RETRYING }
  progress.value = { done: 0, total: targets.length, success: 0, failed: 0 }

  let cursor = 0
  const worker = async () => {
    while (!signal.aborted) {
      const index = cursor++
      if (index >= targets.length) return
      const song = targets[index]
      const result = await fillSongDuration(song, signal)
      if (result.aborted || signal.aborted) return
      if (result.ok) {
        progress.value.success++
        emit('updated', { songId: song.id, durationSeconds: result.durationSeconds })
      } else {
        progress.value.failed++
        failedItems.value.push({
          id: song.id,
          title: song.title || '',
          artist: song.artist || '',
          reason: result.reason,
          errorText: result.errorText || ''
        })
      }
      progress.value.done++
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker())
    )
  } finally {
    const wasAborted = signal.aborted
    abortController = null
    retrying.value = { ...EMPTY_RETRYING }
    stopped.value = wasAborted
    finished.value = !wasAborted
    running.value = false
  }
}

const stop = () => {
  abortController?.abort()
}

const closeModal = () => {
  if (running.value) return
  emit('close')
}

watch(
  () => props.show,
  (visible) => {
    if (!visible || running.value) return
    scope.value = props.selectedSongs?.length ? 'selected' : 'all'
    finished.value = false
    stopped.value = false
    failedItems.value = []
    retrying.value = { ...EMPTY_RETRYING }
    progress.value = { done: 0, total: 0, success: 0, failed: 0 }
  }
)

onBeforeUnmount(() => {
  abortController?.abort()
})
</script>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
  width: 6px;
}

.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: var(--text-muted);
  border-radius: 3px;
}

.custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background-color: var(--text-muted);
}
</style>
