<template>
  <input ref="input" type="file" class="hidden" :accept="accept" :disabled="disabled || uploading" @change="selectFile">
  <slot :open="open" :cancel="cancel" :uploading="uploading" :progress="progress" />
</template>

<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps({
  endpoint: { type: String, required: true },
  accept: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  boundId: { type: String, default: null },
  validate: { type: Function, required: true }
})
const emit = defineEmits(['complete', 'error', 'uploading-change', 'progress'])
const input = ref(null)
const uploading = ref(false)
const progress = ref(0)
let controller = null
let xhr = null
let generation = 0
let fileId = null
let pendingReady = null
// 已被业务保存引用的成品不能再随取消或移除删除。
let committed = null
watch(() => props.boundId, (id) => { if (id && id === pendingReady) committed = id })
const fail = () => Object.assign(new Error('文件上传失败'), { data: { code: 'STORAGE_OPERATION_FAILED' } })
const discard = (id) => {
  if (id) void $fetch(`${props.endpoint}/${id}`, { method: 'DELETE', retry: 0 }).catch(() => {})
}
const cancel = () => {
  generation++
  controller?.abort()
  xhr?.abort()
  discard(fileId)
  fileId = null
}
const open = () => { if (!props.disabled && !uploading.value) input.value?.click() }
const discardReady = () => {
  const id = pendingReady
  pendingReady = null
  if (id && id !== props.boundId && id !== committed) discard(id)
}
const put = (signed, file) => new Promise((resolve, reject) => {
  const request = new XMLHttpRequest()
  xhr = request
  request.open('PUT', signed.uploadUrl)
  request.timeout = 15 * 60 * 1000
  for (const [name, value] of Object.entries(signed.headers || {})) request.setRequestHeader(name, String(value))
  request.upload.onprogress = event => {
    if (!event.lengthComputable) return
    progress.value = Math.min(99, Math.round(event.loaded / event.total * 100))
    emit('progress', progress.value)
  }
  request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : reject(fail())
  request.onerror = request.ontimeout = request.onabort = () => reject(fail())
  request.send(file)
})
const selectFile = async event => {
  const file = event.target.files?.[0]
  if (!file || uploading.value || props.disabled) return
  const version = ++generation
  controller = new AbortController()
  uploading.value = true
  progress.value = 0
  emit('uploading-change', true)
  try {
    const metadata = await props.validate(file, controller.signal)
    if (version !== generation || metadata === false) return
    const signed = await $fetch(props.endpoint, { method: 'POST', signal: controller.signal,
      body: { fileName: file.name, fileSize: file.size }, retry: 0 })
    fileId = signed.fileId
    if (!fileId || !signed.uploadUrl) throw fail()
    await put(signed, file)
    if (version !== generation) return
    const result = await $fetch(`${props.endpoint}/${fileId}/complete`, { method: 'POST', signal: controller.signal, retry: 0 })
    if (version !== generation) return
    // 上一次未绑定的成品交由服务端过期清理，避免删除已保存歌曲的文件。
    pendingReady = result.fileId
    fileId = null
    progress.value = 100
    emit('progress', 100)
    emit('complete', { ...result, metadata })
  } catch (error) {
    discard(fileId)
    fileId = null
    if (version === generation) emit('error', error)
  } finally {
    uploading.value = false
    xhr = null
    controller = null
    emit('uploading-change', false)
    if (input.value) input.value.value = ''
  }
}
onBeforeUnmount(() => { if (uploading.value) cancel() })
defineExpose({ open, cancel, discardReady })
</script>
