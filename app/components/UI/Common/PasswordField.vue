<template>
  <div class="space-y-1.5">
    <label :class="labelClass">{{ label }}</label>
    <div class="relative">
      <input
        :value="modelValue"
        :type="show ? 'text' : 'password'"
        :placeholder="placeholder"
        :class="inputClass"
        @input="$emit('update:modelValue', $event.target.value)"
      >
      <button
        type="button"
        :class="toggleClass"
        @click="show = !show"
      >
        <EyeOff v-if="show" class="w-4 h-4" />
        <Eye v-else class="w-4 h-4" />
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'

const props = defineProps({
  label: { type: String, required: true },
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  // field 与所在页面的普通输入框保持同一外观，panel 保留原有面板样式
  variant: { type: String, default: 'panel' }
})

defineEmits(['update:modelValue'])

const show = ref(false)
const isField = computed(() => props.variant === 'field')
const labelClass = computed(() => (isField.value
  ? 'block text-[10px] font-black text-text-secondary uppercase tracking-widest px-1'
  : 'text-[10px] font-black text-text-disabled uppercase tracking-widest'))
const inputClass = computed(() => (isField.value
  ? 'w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 pr-10 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary-30 transition-colors'
  : 'w-full bg-panel-bg-darkest border border-panel-bg-dark rounded-xl px-4 py-2.5 pr-10 text-sm text-text-primary-light focus:outline-none focus:border-primary-30 placeholder:text-text-disabled'))
const toggleClass = computed(() => (isField.value
  ? 'absolute right-3 top-1/2 -translate-y-1/2 text-text-tertiary hover:text-text-secondary transition-colors'
  : 'absolute right-3 top-1/2 -translate-y-1/2 text-text-disabled hover:text-text-muted transition-colors'))
</script>
