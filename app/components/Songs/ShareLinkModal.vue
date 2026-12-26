<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="show"
        class="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-bg-primary-80 backdrop-blur-sm"
        @click="handleClose"
      >
        <div
          class="w-full max-w-lg bg-bg-secondary border border-border-secondary rounded-xl shadow-2xl overflow-hidden"
          @click.stop
        >
          <div class="px-6 py-5 border-b border-border-secondary-50 flex items-center justify-between">
            <h3 class="text-lg font-bold text-text-primary">{{ locale.shareLinkTitle }}</h3>
            <button
              class="text-text-tertiary hover:text-text-secondary transition-colors"
              type="button"
              :aria-label="locale.shareLink"
              @click="handleClose"
            >
              <Icon :size="20" name="close" />
            </button>
          </div>

          <div class="p-6 space-y-4">
            <p class="text-sm text-text-secondary">{{ locale.shareLinkHint }}</p>
            <textarea
              v-model="text"
              class="w-full min-h-[120px] resize-y rounded-lg border border-border-secondary bg-bg-tertiary px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
              :placeholder="locale.shareLinkPlaceholder"
              :disabled="resolving"
              maxlength="500"
            />
            <p v-if="errorMessage" class="text-sm text-error">{{ errorMessage }}</p>

            <div class="flex justify-end gap-2 pt-1">
              <button
                class="px-4 py-2 rounded-lg bg-bg-tertiary text-text-secondary hover:bg-bg-quaternary transition-colors text-sm font-medium disabled:opacity-40"
                type="button"
                :disabled="resolving"
                @click="handleClose"
              >
                {{ locale.cancel }}
              </button>
              <button
                class="px-4 py-2 rounded-lg bg-primary text-white hover:bg-primary-hover transition-colors text-sm font-medium disabled:opacity-40 inline-flex items-center gap-2"
                type="button"
                :disabled="resolving || !text.trim()"
                @click="handleResolve"
              >
                <AppSpinner v-if="resolving" :size="16" color="white" />
                {{ resolving ? locale.shareLinkResolving : locale.shareLinkConfirm }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import Icon from '~/components/UI/Icon.vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import { useLocale } from '~/utils/locale'

const props = defineProps({
  show: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['close', 'resolved'])

const { songs: songsLocale } = useLocale()
const locale = computed(() => useSafeLocale(songsLocale.value?.requestForm || {}))
const { localize } = useServerErrors()

const text = ref('')
const resolving = ref(false)
const errorMessage = ref('')

watch(
  () => props.show,
  (visible) => {
    if (!visible) {
      errorMessage.value = ''
      resolving.value = false
    }
  }
)

const handleClose = () => {
  if (resolving.value) return
  errorMessage.value = ''
  emit('close')
}

const handleResolve = async () => {
  const value = text.value.trim()
  if (!value) {
    errorMessage.value = locale.value.shareLinkEmpty
    return
  }

  resolving.value = true
  errorMessage.value = ''
  try {
    const response = await $fetch('/api/music/resolve-share', {
      method: 'POST',
      body: { text: value }
    })
    emit('resolved', { platform: response.platform, result: response.result })
    text.value = ''
    emit('close')
  } catch (err) {
    errorMessage.value = localize(err)
  } finally {
    resolving.value = false
  }
}
</script>
