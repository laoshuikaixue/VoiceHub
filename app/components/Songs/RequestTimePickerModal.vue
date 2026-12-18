<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="show"
        class="fixed inset-0 z-[130] flex items-end justify-center bg-bg-primary-80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-time-picker-title"
        @click.self="handleClose"
      >
        <div
          class="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-border-secondary bg-bg-secondary shadow-2xl sm:max-h-[85vh] sm:max-w-2xl sm:rounded-3xl"
        >
          <div class="flex items-start justify-between gap-4 px-4 pb-4 pt-5 sm:px-7 sm:pt-7">
            <div class="min-w-0">
              <h3 id="request-time-picker-title" class="text-lg font-bold tracking-tight text-text-primary">
                {{ text.title }}
              </h3>
              <p class="mt-1 text-xs leading-relaxed text-text-tertiary">{{ text.subtitle }}</p>
            </div>
            <button
              type="button"
              class="shrink-0 rounded-lg p-1.5 text-text-tertiary transition-colors hover:bg-bg-tertiary hover:text-text-primary"
              :aria-label="text.close"
              @click="handleClose"
            >
              <Icon name="close" :size="18" />
            </button>
          </div>

          <div
            class="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-5 sm:px-7 sm:pb-6"
            role="radiogroup"
            :aria-label="text.title"
          >
            <!-- 自动分配 -->
            <button
              type="button"
              role="radio"
              :aria-checked="selectedId === null"
              :disabled="!canAutoAssign"
              :class="autoAssignClass"
              @click="choose(null)"
            >
              <span
                :class="[
                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                  selectedId === null
                    ? 'border-primary bg-primary'
                    : 'border-border-secondary bg-bg-primary'
                ]"
              >
                <Icon v-if="selectedId === null" name="check" :size="10" class="text-text-primary" />
              </span>
              <span class="min-w-0 flex-1 text-left">
                <span class="block text-sm font-bold text-text-primary">{{ text.autoAssignTitle }}</span>
                <span class="mt-0.5 block text-xs leading-relaxed text-text-tertiary">
                  {{ autoAssignHint }}
                </span>
              </span>
            </button>

            <!-- 全部有效投稿计划 -->
            <ul v-if="evaluation.slots.length > 0" class="m-0 list-none space-y-2.5 p-0">
              <li v-for="item in evaluation.slots" :key="item.slot.id">
                <div :class="slotCardClass(item)">
                  <div class="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                    <button
                      v-if="item.selectable"
                      type="button"
                      role="radio"
                      :aria-checked="selectedId === item.slot.id"
                      class="flex min-w-0 flex-1 items-start gap-3 text-left"
                      @click="choose(item.slot.id)"
                    >
                      <span
                        :class="[
                          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                          selectedId === item.slot.id
                            ? 'border-primary bg-primary'
                            : 'border-border-secondary bg-bg-primary'
                        ]"
                      >
                        <Icon
                          v-if="selectedId === item.slot.id"
                          name="check"
                          :size="10"
                          class="text-text-primary"
                        />
                      </span>
                      <span class="min-w-0 flex-1 text-left">
                        <span class="block break-words text-sm font-bold leading-snug text-text-primary">{{
                          item.slot.name
                        }}</span>
                        <span
                          class="mt-1 flex items-start gap-1.5 text-[11px] font-medium leading-relaxed text-text-tertiary"
                        >
                          <Icon name="clock" :size="12" class="mt-0.5 shrink-0" />
                          <span class="min-w-0 break-words">{{ formatRange(item.slot) }}</span>
                        </span>
                        <span
                          v-if="item.slot.description"
                          class="mt-1 block text-[11px] leading-relaxed text-text-tertiary"
                        >
                          {{ item.slot.description }}
                        </span>
                      </span>
                    </button>
                    <div v-else class="flex min-w-0 flex-1 items-start gap-3">
                      <span
                        class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 border-border-secondary bg-bg-primary"
                      />
                      <span class="min-w-0 flex-1 text-left">
                        <span class="block break-words text-sm font-bold leading-snug text-text-primary">{{
                          item.slot.name
                        }}</span>
                        <span
                          class="mt-1 flex items-start gap-1.5 text-[11px] font-medium leading-relaxed text-text-tertiary"
                        >
                          <Icon name="clock" :size="12" class="mt-0.5 shrink-0" />
                          <span class="min-w-0 break-words">{{ formatRange(item.slot) }}</span>
                        </span>
                        <span
                          v-if="item.slot.description"
                          class="mt-1 block text-[11px] leading-relaxed text-text-tertiary"
                        >
                          {{ item.slot.description }}
                        </span>
                      </span>
                    </div>

                    <div class="flex flex-wrap items-center gap-1.5 sm:flex-none sm:flex-col sm:items-end sm:gap-0 sm:text-right">
                      <div class="text-xs font-bold text-text-primary">
                        {{ formatQuota(item.slot) }}
                      </div>
                      <div class="flex flex-wrap gap-1 sm:mt-1 sm:justify-end">
                        <span
                          class="rounded border border-border-secondary bg-bg-tertiary px-1.5 py-0.5 text-[9px] font-black text-text-tertiary"
                        >
                          {{ text.priorityLabel(item.priority) }}
                        </span>
                        <span
                          class="rounded border border-border-secondary bg-bg-tertiary px-1.5 py-0.5 text-[9px] font-black text-text-tertiary"
                        >
                          {{ acceptModeLabel(item.acceptMode) }}
                        </span>
                      </div>
                    </div>
                  </div>

                  <!-- 不可选原因与引导 -->
                  <div
                    v-if="item.status !== 'selectable'"
                    class="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border-secondary-50 pt-2.5"
                  >
                    <span
                      :class="[
                        'text-[11px] font-bold',
                        item.status === 'full' ? 'text-error' : 'text-text-tertiary'
                      ]"
                    >
                      {{ statusLabel(item) }}
                    </span>
                    <template v-if="item.status === 'accept_mismatch'">
                      <button
                        v-if="mismatchAction(item) === 'use-card-code'"
                        type="button"
                        class="rounded-lg bg-primary-10 px-3 py-1.5 text-[11px] font-bold text-primary transition-colors hover:bg-primary-20"
                        @click.stop="emit('use-card-code')"
                      >
                        {{ text.useCardCode }}
                      </button>
                      <button
                        v-else-if="mismatchAction(item) === 'clear-card-code'"
                        type="button"
                        class="rounded-lg bg-bg-tertiary px-3 py-1.5 text-[11px] font-bold text-text-secondary transition-colors hover:text-text-primary"
                        @click.stop="emit('clear-card-code')"
                      >
                        {{ text.clearCardCode }}
                      </button>
                      <span v-else class="text-[11px] text-text-disabled">
                        {{ mismatchHint(item) }}
                      </span>
                    </template>
                  </div>
                  <div
                    v-else-if="selectedId === item.slot.id"
                    class="mt-2.5 border-t border-border-secondary-50 pt-2.5 text-[11px] font-bold text-primary"
                  >
                    {{ text.selected }}
                  </div>
                </div>
              </li>
            </ul>

            <p v-else class="py-6 text-center text-xs text-text-tertiary">{{ text.noSlots }}</p>

            <p class="px-1 text-[11px] leading-relaxed text-text-disabled">{{ text.pickHint }}</p>
          </div>

          <div
            class="flex items-center justify-end border-t border-border-secondary-50 bg-bg-secondary-50 px-4 py-3.5 sm:px-7 sm:py-4"
          >
            <button
              type="button"
              class="rounded-lg px-6 py-2.5 text-xs font-bold text-text-tertiary transition-colors hover:text-text-primary"
              @click="handleClose"
            >
              {{ text.close }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted } from 'vue'
import Icon from '~/components/UI/Icon.vue'
import {
  evaluateRequestTimeSlots,
  normalizeRequestTimeAcceptMode
} from '~/utils/requestTime'

const props = defineProps({
  show: { type: Boolean, default: false },
  slots: { type: Array, default: () => [] },
  submissionKind: { type: String, default: 'NORMAL' },
  selectedId: { type: Number, default: null },
  cardCodeEnabled: { type: Boolean, default: false },
  requireCardCode: { type: Boolean, default: false },
  text: { type: Object, required: true }
})

const emit = defineEmits(['update:show', 'select', 'use-card-code', 'clear-card-code'])

const evaluation = computed(() => evaluateRequestTimeSlots(props.slots || [], props.submissionKind))

const canAutoAssign = computed(() => evaluation.value.selectableSlots.length > 0)

const autoAssignHint = computed(() => {
  const count = evaluation.value.selectableSlots.length
  if (count === 0) return props.text.autoAssignUnavailable
  return props.text.autoAssignHint(count)
})

const autoAssignClass = computed(() => [
  'flex w-full items-start gap-3 rounded-2xl border px-4 py-3 text-left transition-all',
  !canAutoAssign.value
    ? 'cursor-not-allowed border-border-secondary-50 bg-bg-secondary-40 opacity-60'
    : props.selectedId === null
      ? 'border-primary-40 bg-primary-10'
      : 'border-border-secondary bg-bg-primary hover:border-primary-30'
])

const slotCardClass = (item) => [
  'rounded-2xl border px-3.5 py-3 transition-all sm:px-4',
  item.selectable
    ? props.selectedId === item.slot.id
      ? 'border-primary-40 bg-primary-10'
      : 'cursor-pointer border-border-secondary bg-bg-primary hover:border-primary-30'
    : 'border-border-secondary-50 bg-bg-secondary-40 opacity-75'
]

const acceptModeLabel = (mode) => {
  const normalized = normalizeRequestTimeAcceptMode(mode)
  if (normalized === 'NORMAL') return props.text.acceptNormal
  if (normalized === 'CARD_CODE') return props.text.acceptCardCode
  return props.text.acceptAny
}

const formatRange = (slot) => {
  const format = (value) => {
    if (!value) return props.text.unlimited
    const text = String(value).replace('T', ' ')
    return text.length > 16 ? text.slice(0, 16) : text
  }
  return `${format(slot.startTime)} ~ ${format(slot.endTime)}`
}

const formatQuota = (slot) => {
  const expected = Number(slot.expected) || 0
  const accepted = Number(slot.accepted) || 0
  if (expected <= 0) return props.text.unlimited
  return props.text.quota(accepted, expected)
}

const statusLabel = (item) => {
  if (item.status === 'full') return props.text.statusFull
  if (item.status === 'lower_priority') return props.text.statusLowerPriority
  if (item.status === 'accept_mismatch') {
    return normalizeRequestTimeAcceptMode(item.acceptMode) === 'CARD_CODE'
      ? props.text.mismatchCardCodeOnly
      : props.text.mismatchNormalOnly
  }
  return props.text.statusSelectable
}

const mismatchAction = (item) => {
  if (item.status !== 'accept_mismatch') return ''
  const mode = normalizeRequestTimeAcceptMode(item.acceptMode)
  if (props.submissionKind === 'NORMAL' && mode === 'CARD_CODE' && props.cardCodeEnabled) {
    return 'use-card-code'
  }
  if (props.submissionKind === 'CARD_CODE' && mode === 'NORMAL' && !props.requireCardCode) {
    return 'clear-card-code'
  }
  return ''
}

const mismatchHint = (item) => {
  const mode = normalizeRequestTimeAcceptMode(item.acceptMode)
  if (props.submissionKind === 'NORMAL' && mode === 'CARD_CODE') {
    return props.text.cardCodeUnavailable
  }
  if (props.submissionKind === 'CARD_CODE' && mode === 'NORMAL') {
    return props.text.cardCodeRequiredCannotClear
  }
  return ''
}

const choose = (id) => {
  if (id !== null && !evaluation.value.selectableSlots.some((item) => item.slot.id === id)) {
    return
  }
  emit('select', id)
  emit('update:show', false)
}

const handleClose = () => {
  emit('update:show', false)
}

const handleKeydown = (event) => {
  if (event.key === 'Escape' && props.show) {
    handleClose()
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown))
</script>
