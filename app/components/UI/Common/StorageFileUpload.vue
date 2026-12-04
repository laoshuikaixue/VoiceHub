<template>
  <input ref="input" type="file" class="hidden" :accept="accept" :disabled="disabled || uploading" @change="selectFile">
  <slot :open="open" :cancel="cancel" :uploading="uploading" :progress="progress" :phase="phase" :file="currentFile" />
</template>

<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { createStorageUploadError, uploadStorageFile } from '~/utils/storage-upload'

const props = defineProps({
  endpoint: { type: String, required: true },
  accept: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  boundId: { type: String, default: null },
  validate: { type: Function, required: true }
})
const emit = defineEmits(['select', 'complete', 'error', 'uploading-change', 'progress', 'phase'])
const input = ref(null)
const uploading = ref(false)
const progress = ref(0)
const phase = ref('idle')
const currentFile = ref(null)
let controller = null
let generation = 0
let fileId = null
let pendingReady = null
// 已被业务保存引用的成品不能再随取消或移除删除。
let committed = null
watch(() => props.boundId, (id) => { if (id && id === pendingReady) committed = id })
const setPhase = (value) => { phase.value = value; emit('phase', value) }
const discard = (id) => {
  if (id) void $fetch(`${props.endpoint}/${id}`, { method: 'DELETE', retry: 0 }).catch(() => {})
}
const cancel = () => {
  generation++
  controller?.abort()
  discard(fileId)
  fileId = null
}
const open = () => { if (!props.disabled && !uploading.value) input.value?.click() }
const discardReady = () => {
  const id = pendingReady
  pendingReady = null
  if (id && id !== props.boundId && id !== committed) discard(id)
}
const selectFile = async (event) => {
  const file = event.target.files?.[0]
  if (!file || uploading.value || props.disabled) return
  const version = ++generation
  controller = new AbortController()
  uploading.value = true
  progress.value = 0
  currentFile.value = { name: file.name, size: file.size }
  emit('select', currentFile.value)
  emit('uploading-change', true)
  setPhase('validating')
  try {
    const metadata = await props.validate(file, controller.signal)
    if (version !== generation) return
    if (metadata === false) { setPhase('idle'); return }
    const result = await uploadStorageFile(props.endpoint, file, {
      signal: controller.signal,
      onPhase: setPhase,
      onSession: (id) => { fileId = id },
      onProgress: (value) => { progress.value = value; emit('progress', value) }
    })
    if (version !== generation) return
    // 上一次未绑定的成品交由服务端过期清理，避免删除已保存歌曲的文件。
    pendingReady = result.fileId
    fileId = null
    progress.value = 100
    emit('progress', 100)
    setPhase('done')
    emit('complete', { ...result, metadata, fileName: file.name, fileSize: file.size })
  } catch (error) {
    discard(fileId)
    fileId = null
    if (version === generation) { setPhase('error'); emit('error', error || createStorageUploadError()) }
  } finally {
    uploading.value = false
    controller = null
    emit('uploading-change', false)
    if (input.value) input.value.value = ''
  }
}
onBeforeUnmount(() => { if (uploading.value) cancel() })
defineExpose({ open, cancel, discardReady })
</script>
