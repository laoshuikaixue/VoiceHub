<template>
  <div>
    <div class="flex items-center gap-3">
      <div
        class="w-14 h-14 rounded-xl overflow-hidden border border-border-secondary bg-bg-primary flex items-center justify-center flex-shrink-0"
      >
        <img v-if="modelValue" :src="modelValue" :alt="text('preview')" class="w-full h-full object-contain p-1" />
        <ImageIcon v-else :size="20" class="text-text-disabled" />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="flex items-center gap-1.5 px-3 py-2 bg-bg-secondary border border-border-secondary hover:border-primary-30 hover:text-primary text-text-secondary text-[11px] font-bold rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          :disabled="disabled || busy || !uploadEnabled"
          @click="fileInput?.click()"
        >
          <Upload :size="13" /> {{ text('upload') }}
        </button>
        <button
          type="button"
          class="flex items-center gap-1.5 px-3 py-2 bg-bg-secondary border border-border-secondary hover:border-primary-30 hover:text-primary text-text-secondary text-[11px] font-bold rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          :disabled="disabled || busy || !uploadEnabled"
          @click="cameraInput?.click()"
        >
          <Camera :size="13" /> {{ text('camera') }}
        </button>
        <button
          v-if="modelValue"
          type="button"
          class="flex items-center gap-1.5 px-3 py-2 bg-bg-secondary border border-border-secondary hover:border-error hover:text-error text-text-secondary text-[11px] font-bold rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          :disabled="disabled || busy"
          @click="emit('update:modelValue', '')"
        >
          <X :size="13" /> {{ text('remove') }}
        </button>
      </div>
    </div>
    <input
      ref="fileInput"
      type="file"
      accept="image/*"
      class="hidden"
      :disabled="disabled || busy || !uploadEnabled"
      @change="handleFile"
    />
    <input
      ref="cameraInput"
      type="file"
      accept="image/*"
      capture="environment"
      class="hidden"
      :disabled="disabled || busy || !uploadEnabled"
      @change="handleFile"
    />
    <input
      :value="modelValue"
      type="text"
      :placeholder="placeholder"
      :aria-label="text('urlLabel')"
      :disabled="disabled || busy"
      :class="[inputClass, 'mt-2 disabled:cursor-not-allowed disabled:opacity-50']"
      @input="emit('update:modelValue', $event.target.value)"
    />
    <p class="mt-2 text-xs text-text-tertiary">{{ text(uploadEnabled ? 'inputHint' : 'storageUnavailable') }}</p>
    <ProgressBar
      v-if="busy"
      class="mt-2"
      :percentage="progress"
      :message="progressMessage"
      :indeterminate="processing"
    />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useLocale } from '~/utils/locale'
import { Upload, Camera, X, Image as ImageIcon } from '@lucide/vue'
import { useToast } from '~/composables/useToast'
import { useLocaleText, useServerErrors } from '~/composables/useLocaleText'
import { uploadStorageFile } from '~/utils/storage-upload'
import { storageCoverUrl } from '~/utils/storage-cover'
import ProgressBar from '~/components/UI/ProgressBar.vue'

const props = defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  uploadEnabled: { type: Boolean, default: true },
  maxSize: { type: Number, default: 384 },
  inputClass: {
    type: [String, Array, Object],
    default:
      'w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-primary-30 transition-all placeholder:text-text-primary'
  }
})

const emit = defineEmits(['update:modelValue', 'busy-change'])
const { admin } = useLocale()
const { t: text } = useLocaleText(computed(() => admin.value.imageUpload))
const toast = useToast()
const { localize: localizeServerError } = useServerErrors()
const fileInput = ref(null)
const cameraInput = ref(null)
const busy = ref(false)
const processing = ref(false)
const progress = ref(0)
const progressMessage = ref('')
let controller = null

watch(busy, (value) => emit('busy-change', value), { flush: 'sync' })
onBeforeUnmount(() => controller?.abort())

// 压缩为最长边 maxSize 的 PNG，保留透明背景并控制上传体积
const compressImage = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, props.maxSize / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(img.width * scale))
        canvas.height = Math.max(1, Math.round(img.height * scale))
        try {
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error(text('processingFailed'))
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
          canvas.toBlob((blob) => {
            if (!blob) return reject(new Error(text('processingFailed')))
            resolve(new File([blob], 'site-image.png', { type: 'image/png' }))
          }, 'image/png')
        } catch (error) {
          reject(error)
        }
      }
      img.onerror = () => reject(new Error(text('readFailed')))
      img.src = reader.result
    }
    reader.onerror = () => reject(new Error(text('readFailed')))
    reader.readAsDataURL(file)
  })
}

const handleFile = async (event) => {
  if (props.disabled || !props.uploadEnabled || busy.value) return
  const file = event.target.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    toast.error(text('selectImage'))
    return
  }
  if (file.size > 10 * 1024 * 1024) {
    toast.error(text('tooLarge'))
    return
  }
  busy.value = true
  processing.value = true
  progress.value = 0
  progressMessage.value = text('processing')
  controller = new AbortController()
  try {
    const compressed = await compressImage(file)
    controller.signal.throwIfAborted()
    processing.value = false
    const result = await uploadStorageFile('/api/admin/storage/site-image/uploads', compressed, {
      signal: controller.signal,
      onProgress: (value) => { progress.value = value },
      onPhase: (phase) => {
        progressMessage.value = text(phase === 'verifying' ? 'verifying' : 'uploading')
        if (phase === 'verifying') progress.value = 100
      }
    })
    emit('update:modelValue', storageCoverUrl(result.fileId))
    toast.success(text('uploaded'))
  } catch (error) {
    if (!controller?.signal.aborted) {
      console.error('上传图片失败:', error)
      toast.error(localizeServerError(error, text('uploadFailed')))
    }
  } finally {
    busy.value = false
    processing.value = false
    progress.value = 0
    progressMessage.value = ''
    controller = null
  }
}
</script>
