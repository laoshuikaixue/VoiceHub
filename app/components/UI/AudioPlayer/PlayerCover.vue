<template>
  <div class="decoded-cover">
    <slot v-if="!displayed" />
    <img
      v-for="layer in layers"
      :key="layer.id"
      :src="layer.src"
      :alt="layer.id === displayed?.id ? layer.alt : ''"
      :aria-hidden="layer.id !== displayed?.id"
      :class="{ 'cover-pending': layer.id !== displayed?.id }"
      class="cover-picture"
      decoding="async"
      referrerpolicy="no-referrer"
      @load="handleLoad($event, layer)"
      @error="handleError(layer)"
    />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'

const props = defineProps({
  src: { type: String, default: '' },
  fallbackSrc: { type: String, default: '' },
  alt: { type: String, default: '' },
  active: { type: Boolean, default: true },
  retryOnce: { type: Boolean, default: false }
})

const displayed = shallowRef(null)
const incoming = shallowRef(null)
const pageVisible = ref(false)
const layers = computed(() => [displayed.value, incoming.value].filter(Boolean))
const enabled = computed(() => props.active && pageVisible.value)
const candidates = computed(() => [...new Set([props.src, props.fallbackSrc].filter(Boolean))])
const LOAD_TIMEOUT_MS = 10000
let sequence = 0
let timer
let disposed = false

const cancelPending = () => {
  clearTimeout(timer)
  incoming.value = null
}

const startCandidate = (index, retried = false) => {
  cancelPending()
  const src = candidates.value[index]
  if (!src) {
    displayed.value = null
    return
  }
  const layer = { id: ++sequence, src, alt: props.alt, index, retried }
  incoming.value = layer
  timer = setTimeout(() => handleError(layer), LOAD_TIMEOUT_MS)
}

const isCurrent = (layer) => !disposed && enabled.value && incoming.value?.id === layer.id

const handleError = (layer) => {
  if (isCurrent(layer)) {
    if (props.retryOnce && !layer.retried) startCandidate(layer.index, true)
    else startCandidate(layer.index + 1, layer.retried)
  } else if (displayed.value?.id === layer.id) displayed.value = null
}

const handleLoad = async (event, layer) => {
  if (!isCurrent(layer)) return
  const image = event.currentTarget
  try {
    if (typeof image.decode === 'function') await image.decode()
    if (!isCurrent(layer) || !image.isConnected || image.getAttribute('src') !== layer.src) return
    if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) {
      handleError(layer)
      return
    }
    clearTimeout(timer)
    // 保留同一 DOM 节点，避免解码完成后重新创建图片。
    displayed.value = layer
    incoming.value = null
  } catch {
    if (isCurrent(layer)) handleError(layer)
  }
}

watch([candidates, enabled, () => props.alt], () => {
  cancelPending()
  if (!candidates.value.length) {
    displayed.value = null
    return
  }
  if (!enabled.value) {
    if (!candidates.value.includes(displayed.value?.src)) displayed.value = null
    return
  }
  if (displayed.value?.src === candidates.value[0]) {
    displayed.value = { ...displayed.value, alt: props.alt }
    return
  }
  startCandidate(0)
}, { immediate: true, flush: 'sync' })

const syncVisibility = () => { pageVisible.value = document.visibilityState !== 'hidden' }
onMounted(() => {
  syncVisibility()
  document.addEventListener('visibilitychange', syncVisibility)
})
onBeforeUnmount(() => {
  disposed = true
  cancelPending()
  displayed.value = null
  document.removeEventListener('visibilitychange', syncVisibility)
})
</script>

<style scoped>
.decoded-cover {
  display: block;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: inherit;
}

.cover-picture {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cover-pending {
  opacity: 0;
  pointer-events: none;
}
</style>
