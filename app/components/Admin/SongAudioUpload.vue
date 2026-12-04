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
          <button
            type="button"
            :disabled="disabled || uploading"
            class="flex items-center gap-1.5 px-3 py-1.5 bg-bg-tertiary hover:bg-bg-quaternary text-error text-[11px] font-black rounded-lg border border-border-tertiary-30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            @click="removeFile"
          >
            <Trash2 :size="12" /> {{ uploadText('remove') }}
          </button>
        </div>

        <template v-if="config.enabled">
          <StorageFileUpload
            ref="uploadRef"
            endpoint="/api/admin/storage/song-audio/uploads"
            :accept="acceptAttribute"
            :bound-id="storageFileId"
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
import { Check, Trash2, Upload, X } from '@lucide/vue'
import { AUDIO_UPLOAD_DEFAULT_LIMITS, formatFileSize, validateAudioFile } from '~/utils/audio-upload'
import { readAudioFileMetadata, toCoverUploadFile } from '~/utils/audio-metadata'
import { uploadStorageFile } from '~/utils/storage-upload'
import { storageCoverUrl } from '~/utils/storage-cover'
import { useLocale } from '~/utils/locale'
import { formatLocaleValue, useServerErrors } from '~/composables/useLocaleText'
import { usePermissions } from '~/composables/usePermissions'
import { useSafeLocale } from '~/composables/useSafeLocale'
import { useToast } from '~/composables/useToast'

const props = defineProps({
  storageKey: { type: String, default: null },
  storageFileId: { type: String, default: null },
  durationSeconds: { type: Number, default: null },
  disabled: { type: Boolean, default: false },
  maxFileSizeMb: { type: Number, default: null },
  allowedExtensions: { type: Array, default: null }
})
const emit = defineEmits(['update:storageKey', 'update:storageFileId', 'update:durationSeconds', 'update:cover', 'metadata', 'uploading-change'])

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
let disposed = false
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
    if (!disposed && !controller.signal.aborted) emit('update:cover', storageCoverUrl(uploaded.fileId))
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

const removeFile = () => {
  if (props.disabled || uploading.value) return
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
