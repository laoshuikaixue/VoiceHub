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
          <input
            ref="fileInputRef"
            type="file"
            class="hidden"
            :accept="acceptAttribute"
            @change="handleFileSelected"
          >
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
            <span class="text-[10px] font-bold text-primary">{{ progressText }}</span>
          </div>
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
import { Check, Trash2, Upload, X } from '@lucide/vue'
import { AUDIO_UPLOAD_DEFAULT_LIMITS, validateAudioFile } from '~/utils/audio-upload'
import { useLocale } from '~/utils/locale'
import { formatLocaleValue, useServerErrors } from '~/composables/useLocaleText'
import { usePermissions } from '~/composables/usePermissions'
import { useSafeLocale } from '~/composables/useSafeLocale'
import { useToast } from '~/composables/useToast'

const props = defineProps({
  storageKey: { type: String, default: null },
  durationSeconds: { type: Number, default: null },
  disabled: { type: Boolean, default: false },
  maxFileSizeMb: { type: Number, default: null },
  allowedExtensions: { type: Array, default: null }
})
const emit = defineEmits(['update:storageKey', 'update:durationSeconds', 'uploading-change'])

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
const uploading = ref(false)
const progress = ref(0)
const fileInputRef = ref(null)
let xhr = null
let pendingAudio = null
let cancelDurationRead = null
let objectUrl = ''
let cancelled = false

const hasStorageKey = computed(() => Boolean(props.storageKey))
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

const openFilePicker = () => {
  if (props.disabled || uploading.value) return
  fileInputRef.value?.click()
}

const handleFileSelected = (event) => {
  const file = event?.target?.files?.[0]
  if (file) uploadFile(file)
}

const resetFileInput = () => {
  if (fileInputRef.value) fileInputRef.value.value = ''
}

const revokeObjectUrl = () => {
  if (!objectUrl) return
  URL.revokeObjectURL(objectUrl)
  objectUrl = ''
}

// 用 <audio> 元数据读取时长，读完立即释放 objectURL
const readAudioDuration = (file) =>
  new Promise((resolve, reject) => {
    revokeObjectUrl()
    objectUrl = URL.createObjectURL(file)
    const audio = new Audio()
    pendingAudio = audio
    const cleanup = () => {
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
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => {
      const value = Number(audio.duration)
      cleanup()
      resolve(value)
    }
    audio.onerror = fail
    audio.src = objectUrl
  })

// 仅使用预签名返回的请求头；Content-Type 是否包含由服务端签名配置决定
const putFile = (presigned, file) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    xhr = request
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && event.total > 0) {
        progress.value = Math.min(99, Math.round((event.loaded / event.total) * 100))
      }
    })
    request.addEventListener('load', () => {
      xhr = null
      if (request.status >= 200 && request.status < 300) resolve()
      else reject(new Error(`upload-failed-${request.status}`))
    })
    request.addEventListener('error', () => {
      xhr = null
      reject(new Error('upload-network-error'))
    })
    request.addEventListener('abort', () => {
      xhr = null
      reject(new Error('upload-cancelled'))
    })
    request.open(String(presigned.method || 'PUT').toUpperCase(), presigned.uploadUrl)
    const headers = presigned.headers && typeof presigned.headers === 'object' ? presigned.headers : {}
    for (const [name, value] of Object.entries(headers)) {
      if (value != null) request.setRequestHeader(name, String(value))
    }
    request.send(file)
  })

const uploadFile = async (file) => {
  const limits = effectiveLimits.value
  const validation = validateAudioFile(file, limits)
  if (!validation.ok) {
    if (validation.code === 'type') {
      showToast(uploadText('invalidType', limits.allowedExtensions.join('/')), 'error')
    } else if (validation.code === 'size') {
      showToast(uploadText('invalidSize', limits.maxFileSizeMb), 'error')
    } else {
      showToast(uploadText('uploadFailed'), 'error')
    }
    resetFileInput()
    return
  }

  cancelled = false
  uploading.value = true
  progress.value = 0
  emit('uploading-change', true)

  try {
    let duration = 0
    try {
      duration = await readAudioDuration(file)
    } catch {
      if (!cancelled) showToast(uploadText('durationFailed'), 'error')
      return
    }
    if (cancelled) return
    if (!Number.isFinite(duration)) {
      showToast(uploadText('durationFailed'), 'error')
      return
    }
    if (duration < MIN_DURATION_SECONDS || duration > MAX_DURATION_SECONDS) {
      showToast(uploadText('durationInvalid'), 'error')
      return
    }

    let presigned = null
    try {
      presigned = await $fetch('/api/admin/storage/presign', {
        method: 'POST',
        body: {
          fileName: file.name,
          fileSize: file.size,
          contentType: validation.contentType
        }
      })
    } catch (error) {
      console.error('获取上传地址失败:', error)
      showToast(localizeServerError(error, uploadText('presignFailed')), 'error')
      return
    }
    if (cancelled) return
    if (!presigned?.uploadUrl) {
      showToast(uploadText('presignFailed'), 'error')
      return
    }

    try {
      await putFile(presigned, file)
    } catch (error) {
      if (!cancelled) {
        console.error('上传音频文件失败:', error)
        showToast(uploadText('uploadFailed'), 'error')
      }
      return
    }
    if (cancelled) return

    progress.value = 100
    emit('update:storageKey', presigned.key || null)
    emit('update:durationSeconds', Math.round(duration))
    showToast(uploadText('uploaded'), 'success')
  } catch (error) {
    if (!cancelled) {
      console.error('上传音频文件失败:', error)
      showToast(uploadText('uploadFailed'), 'error')
    }
  } finally {
    uploading.value = false
    progress.value = 0
    emit('uploading-change', false)
    resetFileInput()
  }
}

const cancelUpload = () => {
  if (!uploading.value) return
  cancelled = true
  if (xhr) xhr.abort()
  if (cancelDurationRead) cancelDurationRead()
  revokeObjectUrl()
}

const removeFile = () => {
  if (props.disabled || uploading.value) return
  emit('update:storageKey', null)
  emit('update:durationSeconds', null)
  showToast(uploadText('removed'), 'info')
}

onBeforeUnmount(() => {
  cancelled = true
  if (xhr) {
    xhr.abort()
    xhr = null
  }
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
