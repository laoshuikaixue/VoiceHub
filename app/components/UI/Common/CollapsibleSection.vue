<template>
  <div :class="containerClass">
    <button
      :class="triggerClass"
      @click="open = !open"
    >
      <span :class="titleClass">{{ title }}</span>
      <ChevronDown :class="['w-4 h-4 text-text-tertiary transition-transform duration-200', open && 'rotate-180']" />
    </button>
    <div v-show="open" class="px-5 pb-5">
      <slot />
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ChevronDown } from '@lucide/vue'

const props = defineProps({
  title: { type: String, required: true },
  // card 与所在页面的卡片边框和文字层级一致，panel 保留原有面板样式
  variant: { type: String, default: 'panel' }
})

const open = ref(false)
const isCard = computed(() => props.variant === 'card')
const containerClass = computed(() => (isCard.value
  ? 'border border-border-secondary rounded-2xl overflow-hidden'
  : 'border border-panel-bg-dark rounded-2xl overflow-hidden'))
const triggerClass = computed(() => (isCard.value
  ? 'w-full flex items-center justify-between px-5 py-4 hover:bg-bg-tertiary transition-colors'
  : 'w-full flex items-center justify-between px-5 py-4 hover:bg-panel-bg-darkest-50 transition-colors'))
const titleClass = computed(() => (isCard.value
  ? 'text-xs font-black text-text-secondary uppercase tracking-widest'
  : 'text-xs font-black text-text-muted uppercase tracking-widest'))
</script>
