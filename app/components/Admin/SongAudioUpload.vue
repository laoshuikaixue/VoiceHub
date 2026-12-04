<template>
  <div v-if="showUploader" class="space-y-2">
    <label class="text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">
      {{ uploadText('title') }}
    </label>

    <template v-if="canWrite">
      <div v-if="!configLoaded" class="flex items-center gap-2 px-1">
        <AppSpinner :size="14" />
        <span class="text-[10px] font-bold text-text-tertiary">{{ storageText('loading') }}</span>
      </div>

      <template v-else>
        <div
          v-if="hasStorageKey"
          class="space-y-2 rounded-lg border border-border-secondary-50 bg-bg-primary px-4 py-3"
        >
          <p class="flex items-center gap-1.5 text-[11px] font-bold text-text-secondary">
            <Check :size="12" class="text-success" /> {{ uploadText('boundHint') }}
          </p>
          <p v-if="uploadedFile" class="text-[10px] text-text-tertiary font-medium break-all">
            {{ uploadText('uploadedFile', uploadedFile.name, formatFileSize(uploadedFile.size)) }}
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              :disabled="disabled || uploading"
              class="flex items-center gap-1.5 px-3 py-1.5 bg-bg-tertiary hover:bg-bg-quaternary text-error text-[11px] font-black rounded-lg border border-border-tertiary-30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              @click="removeFile"
            >
              <Trash2 :size="12" /> {{ uploadText('remove') }}
            </button>
            <button
              type="button"
              :disabled="disabled || uploading || matching"
              class="flex items-center gap-1.5 px-3 py-1.5 bg-bg-tertiary hover:bg-bg-quaternary text-text-secondary text-[11px] font-black rounded-lg border border-border-tertiary-30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              @click="runMatch"
            >
              <AppSpinner v-if="matching" :size="12" />
              <Search v-else :size="12" />
              {{ matching ? uploadText('matching') : uploadText('match') }}
            </button>
          </div>
          <div v-if="matchOpen" class="space-y-2">
            <p v-if="matchError" class="text-[10px] text-text-tertiary">
              {{ matchError }}
            </p>
            <ul v-if="matchCandidates.length" class="space-y-1">
              <li v-for="item in matchCandidates" :key="item.key">
                <button
                  type="button"
                  class="flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] transition-all"
                  :class="item.key === selectedMatchKey ? 'border-border-tertiary bg-bg-tertiary' : 'border-border-secondary-50 hover:bg-bg-tertiary'"
                  @click="selectedMatchKey = item.key"
                >
                  <img v-if="item.cover" :src="item.cover" alt="" class="h-7 w-7 shrink-0 rounded object-cover">
                  <span class="min-w-0 flex-1 truncate text-text-secondary">{{ item.title }} · {{ item.artist }}</span>
                </button>
              </li>
            </ul>
            <div v-if="matchCandidates.length" class="flex flex-wrap items-center gap-1.5">
              <label
                v-for="field in matchFieldKeys"
                :key="field"
                class="flex cursor-pointer items-center gap-1 rounded-lg bg-bg-tertiary px-2 py-1 text-[10px] font-bold text-text-secondary"
              >
                <input v-model="matchFields[field]" type="checkbox" class="accent-primary">
                {{ uploadText(`matchField_${field}`) }}
              </label>
            </div>
            <div v-if="matchCandidates.length" class="flex items-center gap-2">
              <button
                type="button"
                :disabled="!selectedMatch || applyingMatch || !anyMatchField"
                class="px-3 py-1.5 bg-primary-hover hover:bg-primary text-text-primary text-[11px] font-black rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                @click="applyMatch"
              >
                {{ uploadText('matchApply') }}
              </button>
              <button
                type="button"
                class="px-3 py-1.5 bg-bg-tertiary hover:bg-bg-quaternary text-text-tertiary text-[11px] font-bold rounded-lg transition-all"
                @click="closeMatch"
              >
                {{ commonText('cancel') }}
              </button>
            </div>
          </div>
        </div>

        <template v-if="config.enabled">
          <StorageFileUpload
            ref="uploadRef"
            endpoint="/api/admin/storage/song-audio/uploads"
            :accept="acceptAttribute"
            :disabled="disabled || !canWrite || coverUploading"
            :validate="validateAndRead"
            @select="handleSelect"
            @complete="handleCompleted"
            @error="handleUploadError"
            @phase="phase = $event"
            @progress="progress = $event"
            @uploading-change="setUploading"
          />
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              :disabled="disabled || uploading"
              class="flex items-center gap-2 px-4 py-2 bg-bg-tertiary hover:bg-bg-quaternary text-text-secondary text-[11px] font-black rounded-lg border border-border-tertiary-30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              @click="openFilePicker"
            >
              <Upload :size="13" />
              {{ hasStorageKey ? uploadText('replace') : uploadText('select') }}
            </button>
            <button
              v-if="uploading"
              type="button"
              class="flex items-center gap-2 px-4 py-2 bg-bg-tertiary hover:bg-bg-quaternary text-text-tertiary text-[11px] font-black rounded-lg border border-border-tertiary-30 transition-all"
              @click="cancelUpload"
            >
              <X :size="13" /> {{ commonText('cancel') }}
            </button>
          </div>
          <div v-if="uploading" class="flex items-center gap-2 px-1">
            <AppSpinner :size="14" />
            <span class="text-[10px] font-bold text-primary break-all">{{ phaseText }}</span>
          </div>
          <p v-else-if="uploadError" class="text-[10px] text-error font-medium px-1 break-all">
            {{ uploadError }}
          </p>
          <p v-else class="text-[10px] text-text-disabled font-medium px-1">
            {{ uploadText('hint') }}
          </p>
        </template>

        <p v-else-if="!hasStorageKey" class="text-[10px] text-text-disabled font-medium px-1">
          {{ uploadText('notConfigured') }}
        </p>
      </template>
    </template>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import StorageFileUpload from '~/components/UI/Common/StorageFileUpload.vue'
import { Check, Search, Trash2, Upload, X } from '@lucide/vue'
import { AUDIO_UPLOAD_DEFAULT_LIMITS, formatFileSize, validateAudioFile } from '~/utils/audio-upload'
import { readAudioFileMetadata, toCoverUploadFile } from '~/utils/audio-metadata'
import { uploadStorageFile } from '~/utils/storage-upload'
import { storageCoverUrl } from '~/utils/storage-cover'
import { SONG_MATCH_HIGH_SCORE, normalizeMatchCandidate } from '~/utils/song-match'
import { isPluginPlatform } from '~/utils/pluginPlatform'
import { useMusicSources } from '~/composables/useMusicSources'
import { usePlatformConfig } from '~/composables/usePlatformConfig'
import { useLocale } from '~/utils/locale'
import { formatLocaleValue, useServerErrors } from '~/composables/useLocaleText'
import { usePermissions } from '~/composables/usePermissions'
import { useSafeLocale } from '~/composables/useSafeLocale'
import { useToast } from '~/composables/useToast'

const props = defineProps({
  storageKey: { type: String, default: null },
  storageFileId: { type: String, default: null },
  durationSeconds: { type: Number, default: null },
  title: { type: String, default: '' },
  artist: { type: String, default: '' },
  // 保存成功后由父组件传入已保存的 { storageFileId, cover }，关闭时保留这些文件
  saved: { type: Object, default: null },
  disabled: { type: Boolean, default: false },
  maxFileSizeMb: { type: Number, default: null },
  allowedExtensions: { type: Array, default: null }
})
const emit = defineEmits(['update:storageKey', 'update:storageFileId', 'update:durationSeconds', 'update:cover', 'metadata', 'apply-match', 'uploading-change'])

// 时长口径与歌曲时长校验一致
const MIN_DURATION_SECONDS = 30
const MAX_DURATION_SECONDS = 3600

const { admin, common } = useLocale()
const uploadLocale = computed(() => useSafeLocale(admin.value?.storageManager?.upload || {}))
const storageLocale = computed(() => useSafeLocale(admin.value?.storageManager || {}))
const uploadText = (key, ...args) => formatLocaleValue(uploadLocale.value?.[key], ...args)
const storageText = (key, ...args) => formatLocaleValue(storageLocale.value?.[key], ...args)
const commonText = (key, ...args) => formatLocaleValue(common.value?.[key], ...args)

const { can } = usePermissions()
const canWrite = computed(() => can('songs:write'))
const { showToast } = useToast()
const { localize: localizeServerError } = useServerErrors()
const musicSources = useMusicSources()
const { getAvailablePlatforms, loadPlatformConfig } = usePlatformConfig()

const configLoaded = ref(false)
const configLoading = ref(false)
const config = ref({ enabled: false, maxFileSizeMb: null, allowedExtensions: [] })
const audioUploading = ref(false)
const coverUploading = ref(false)
const uploading = computed(() => audioUploading.value || coverUploading.value)
const progress = ref(0)
const phase = ref('idle')
const currentFile = ref(null)
const uploadedFile = ref(null)
const uploadError = ref('')
const uploadRef = ref(null)
let pendingAudio = null
let cancelDurationRead = null
let objectUrl = ''
let coverController = null
// 本次弹窗上传、尚未保存的封面文件
let draftCoverId = null
let matchController = null
let disposed = false
const MATCH_LIMIT = 5
const matchFieldKeys = ['cover', 'title', 'artist', 'source']
const matching = ref(false)
const matchOpen = ref(false)
const matchError = ref('')
const matchCandidates = ref([])
const selectedMatchKey = ref('')
const applyingMatch = ref(false)
// 复选框默认不勾选，由管理员决定要替换哪些数据
const matchFields = ref({ cover: false, title: false, artist: false, source: false })
const selectedMatch = computed(() => matchCandidates.value.find((item) => item.key === selectedMatchKey.value) || null)
const anyMatchField = computed(() => matchFieldKeys.some((field) => matchFields.value[field]))
const matchKeyword = computed(() => `${props.title || ''} ${props.artist || ''}`.trim() ||
  String(currentFile.value?.name || '').replace(/\.[^.]+$/, '').trim())
const matchTarget = computed(() => ({ title: props.title, artist: props.artist, durationSeconds: props.durationSeconds }))
const hasStorageKey = computed(() => Boolean(props.storageKey || props.storageFileId))
// 无可上传内容时整体隐藏，避免在每首歌的弹窗里显示无意义提示
const showUploader = computed(() => canWrite.value && (
  hasStorageKey.value || (configLoaded.value && config.value.enabled)
))

// 组件参数可覆盖服务端配置，未提供时回退共享默认值
const effectiveLimits = computed(() => {
  const overrideSize = Number(props.maxFileSizeMb)
  const maxFileSizeMb =
    Number.isFinite(overrideSize) && overrideSize > 0
      ? overrideSize
      : Number(config.value.maxFileSizeMb) || AUDIO_UPLOAD_DEFAULT_LIMITS.maxFileSizeMb
  const normalize = (list) =>
    (Array.isArray(list) ? list : [])
      .map((item) => String(item || '').trim().toLowerCase().replace(/^\./, ''))
      .filter(Boolean)
  const overrideExtensions = normalize(props.allowedExtensions)
  const configuredExtensions = normalize(config.value.allowedExtensions)
  const allowedExtensions = overrideExtensions.length
    ? overrideExtensions
    : configuredExtensions.length
      ? configuredExtensions
      : [...AUDIO_UPLOAD_DEFAULT_LIMITS.allowedExtensions]
  return { maxFileSizeMb, allowedExtensions }
})

const acceptAttribute = computed(() =>
  effectiveLimits.value.allowedExtensions.map((item) => `.${item}`).join(',')
)
const progressText = computed(() => uploadText('uploadingProgress', progress.value))
const phaseText = computed(() => {
  const name = currentFile.value?.name || ''
  if (phase.value === 'validating') return uploadText('phaseValidating', name)
  if (phase.value === 'verifying') return uploadText('phaseVerifying', name)
  if (phase.value === 'cover') return uploadText('phaseCover')
  if (phase.value === 'uploading') return `${uploadText('uploadingFile', name)} ${progressText.value}`
  return progressText.value
})

const loadConfig = async () => {
  if (configLoading.value) return
  configLoading.value = true
  try {
    const result = await $fetch('/api/admin/storage/config', { method: 'GET' })
    const data = result?.data || result || {}
    config.value = {
      enabled: data.enabled === true,
      maxFileSizeMb: Number(data.maxFileSizeMb) || null,
      allowedExtensions: Array.isArray(data.allowedExtensions) ? data.allowedExtensions : []
    }
  } catch (error) {
    console.error('加载存储上传配置失败:', error)
    config.value = { enabled: false, maxFileSizeMb: null, allowedExtensions: [] }
    showToast(storageText('loadFailed'), 'error')
  } finally {
    configLoaded.value = true
    configLoading.value = false
  }
}

onMounted(() => {
  if (canWrite.value) loadConfig()
})

watch(canWrite, (allowed) => {
  if (allowed && !configLoaded.value && !configLoading.value) loadConfig()
})

const openFilePicker = () => uploadRef.value?.open()

const revokeObjectUrl = () => {
  if (!objectUrl) return
  URL.revokeObjectURL(objectUrl)
  objectUrl = ''
}

// 用 <audio> 元数据读取时长，读完立即释放 objectURL
const readAudioDuration = (file, signal) =>
  new Promise((resolve, reject) => {
    revokeObjectUrl()
    objectUrl = URL.createObjectURL(file)
    const audio = new Audio()
    pendingAudio = audio
    const timeout = setTimeout(() => fail(), 15_000)
    const cleanup = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', fail)
      audio.onloadedmetadata = null
      audio.onerror = null
      audio.removeAttribute('src')
      if (pendingAudio === audio) pendingAudio = null
      cancelDurationRead = null
      revokeObjectUrl()
    }
    const fail = () => {
      cleanup()
      reject(new Error('duration-read-failed'))
    }
    cancelDurationRead = fail
    signal.addEventListener('abort', fail, { once: true })
    if (signal.aborted) { fail(); return }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => {
      const value = Number(audio.duration)
      cleanup()
      resolve(value)
    }
    audio.onerror = fail
    audio.src = objectUrl
  })

const validateAndRead = async (file, signal) => {
  const limits = effectiveLimits.value
  const result = validateAudioFile(file, limits)
  if (!result.ok) {
    showToast(result.code === 'type' ? uploadText('invalidType', limits.allowedExtensions.join('/')) :
      uploadText('invalidSize', limits.maxFileSizeMb), 'error')
    return false
  }
  const metadataPromise = readAudioFileMetadata(file)
  let duration
  try { duration = await readAudioDuration(file, signal) }
  catch {
    if (!signal.aborted) showToast(uploadText('durationFailed'), 'error')
    return false
  }
  if (!Number.isFinite(duration) || duration < MIN_DURATION_SECONDS || duration > MAX_DURATION_SECONDS) {
    showToast(uploadText('durationInvalid'), 'error')
    return false
  }
  return { ...(await metadataPromise), durationSeconds: Math.round(duration) }
}
const handleSelect = (file) => {
  currentFile.value = file
  uploadError.value = ''
}
const discardCover = (id) => {
  if (id) void $fetch(`/api/admin/storage/song-cover/uploads/${id}`, { method: 'DELETE', retry: 0 }).catch(() => {})
}
const replaceDraftCover = (id) => {
  if (draftCoverId && draftCoverId !== id) discardCover(draftCoverId)
  draftCoverId = id
}
const handleCompleted = async (result) => {
  if (disposed) return
  uploadedFile.value = { name: result.fileName, size: result.fileSize }
  emit('update:storageKey', null)
  emit('update:storageFileId', result.fileId)
  emit('update:durationSeconds', result.metadata.durationSeconds)
  emit('metadata', { title: result.metadata.title || '', artist: result.metadata.artist || '' })
  showToast(uploadText('uploaded'), 'success')
  const coverFile = toCoverUploadFile(result.metadata.picture, result.metadata.title || result.fileName)
  if (!coverFile) return
  const controller = new AbortController()
  coverController = controller
  coverUploading.value = true
  phase.value = 'cover'
  emit('uploading-change', true)
  try {
    const uploaded = await uploadStorageFile('/api/admin/storage/song-cover/uploads', coverFile, { signal: controller.signal })
    if (disposed || controller.signal.aborted) discardCover(uploaded.fileId)
    else {
      replaceDraftCover(uploaded.fileId)
      emit('update:cover', storageCoverUrl(uploaded.fileId))
    }
  } catch (error) {
    if (!disposed && !controller.signal.aborted) {
      console.error('内嵌封面上传失败:', error)
      showToast(uploadText('coverFailed'), 'warning')
    }
  } finally {
    coverController = null
    coverUploading.value = false
    if (!disposed) {
      phase.value = 'done'
      emit('uploading-change', uploading.value)
    }
  }
}
const handleUploadError = (error) => {
  uploadError.value = localizeServerError(error, uploadText('uploadFailed'))
  showToast(uploadError.value, 'error')
}
const setUploading = value => {
  audioUploading.value = value
  if (value) progress.value = 0
  emit('uploading-change', uploading.value)
}

const cancelUpload = () => {
  coverController?.abort()
  uploadRef.value?.cancel()
}

const closeMatch = () => {
  matchController?.abort()
  matchController = null
  matching.value = false
  matchOpen.value = false
  matchError.value = ''
  matchCandidates.value = []
  selectedMatchKey.value = ''
}

// 按换源评分搜索候选，只保留高匹配结果
const runMatch = async () => {
  if (matching.value) return
  const keyword = matchKeyword.value
  matchOpen.value = true
  matchCandidates.value = []
  selectedMatchKey.value = ''
  matchError.value = ''
  if (!keyword) {
    matchError.value = uploadText('matchEmpty')
    return
  }
  matchController?.abort()
  const controller = new AbortController()
  matchController = controller
  matching.value = true
  try {
    await loadPlatformConfig()
    const targets = getAvailablePlatforms().filter((platform) => !isPluginPlatform(platform))
    const responses = await Promise.allSettled(targets.map((platform) =>
      musicSources.searchSongs({ keywords: keyword, platform, limit: 10, type: 1 }, controller.signal)))
    if (controller.signal.aborted || disposed) return
    const seen = new Set()
    const list = []
    responses.forEach((response, platformIndex) => {
      const items = response.status === 'fulfilled' && Array.isArray(response.value?.data) ? response.value.data : []
      items.forEach((item, index) => {
        const candidate = normalizeMatchCandidate(item, targets[platformIndex], response.value?.source, index, matchTarget.value)
        if (!candidate || candidate.score < SONG_MATCH_HIGH_SCORE) return
        const dedupeKey = `${candidate.musicPlatform}:${candidate.musicId}`
        if (seen.has(dedupeKey)) return
        seen.add(dedupeKey)
        list.push(candidate)
      })
    })
    matchCandidates.value = list.sort((left, right) => right.score - left.score).slice(0, MATCH_LIMIT)
    if (!matchCandidates.value.length) matchError.value = uploadText('matchEmpty')
  } catch (error) {
    if (!controller.signal.aborted && !disposed) matchError.value = localizeServerError(error, uploadText('matchFailed'))
  } finally {
    if (matchController === controller) matchController = null
    matching.value = false
  }
}

// 只写入勾选的字段；封面优先用搜索结果，缺失时再取权威封面
const applyMatch = async () => {
  const item = selectedMatch.value
  if (!item || applyingMatch.value || !anyMatchField.value) return
  applyingMatch.value = true
  try {
    const payload = {}
    if (matchFields.value.title) payload.title = item.title
    if (matchFields.value.artist) payload.artist = item.artist
    if (matchFields.value.source) {
      payload.musicPlatform = item.musicPlatform
      payload.musicId = item.musicId
    }
    if (Object.keys(payload).length) emit('apply-match', payload)
    if (matchFields.value.cover) {
      let cover = item.cover
      if (!cover) {
        try {
          const result = await $fetch('/api/admin/songs/cover', {
            method: 'POST', body: { platform: item.musicPlatform, musicId: item.musicId }, timeout: 15000
          })
          if (result?.success && result.cover) cover = result.cover
        } catch {
          // 权威封面获取失败时保持无封面
        }
      }
      if (cover) {
        replaceDraftCover(null)
        emit('update:cover', cover.startsWith('//') ? `https:${cover}` : cover)
      }
    }
    closeMatch()
  } finally {
    applyingMatch.value = false
  }
}

const removeFile = () => {
  if (props.disabled || uploading.value) return
  closeMatch()
  uploadRef.value?.discardReady()
  uploadedFile.value = null
  emit('update:storageKey', null)
  emit('update:storageFileId', null)
  emit('update:durationSeconds', null)
  showToast(uploadText('removed'), 'info')
}

onBeforeUnmount(() => {
  disposed = true
  coverController?.abort()
  matchController?.abort()
  // 未保存的上传随弹窗关闭删除
  if (draftCoverId && storageCoverUrl(draftCoverId) !== props.saved?.cover) discardCover(draftCoverId)
  draftCoverId = null
  uploadRef.value?.discardReady(props.saved?.storageFileId || null)
  if (cancelDurationRead) cancelDurationRead()
  if (pendingAudio) {
    pendingAudio.onloadedmetadata = null
    pendingAudio.onerror = null
    pendingAudio.removeAttribute('src')
    pendingAudio = null
  }
  cancelDurationRead = null
  revokeObjectUrl()
  if (uploading.value) emit('uploading-change', false)
})
</script>
