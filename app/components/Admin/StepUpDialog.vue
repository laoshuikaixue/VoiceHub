<template>
  <AppModal
    :show="show"
    :title="locale.title"
    :description="resolvedDesc"
    size="md"
    @close="handleCancel"
  >
    <template #icon>
      <div class="w-10 h-10 rounded-xl bg-warning-10 flex items-center justify-center text-warning shrink-0">
        <ShieldAlert :size="20" />
      </div>
    </template>

    <form id="step-up-form" class="space-y-4" @submit.prevent="submit">
              <div v-if="method === 'totp'" class="space-y-2">
                <label class="block text-xs font-bold text-text-tertiary uppercase tracking-wider ml-1">
                  {{ locale.code }}
                </label>
                <input
                  ref="codeInput"
                  v-model="code"
                  autocomplete="one-time-code"
                  class="w-full bg-bg-primary border border-border-secondary rounded-2xl px-4 py-3 text-xs focus:outline-none focus:border-primary-30 transition-all text-text-primary tracking-[0.3em] font-bold"
                  :placeholder="locale.codePlaceholder"
                  inputmode="numeric"
                  maxlength="6"
                  type="text"
                >
              </div>

              <div v-else class="space-y-2">
                <label class="block text-xs font-bold text-text-tertiary uppercase tracking-wider ml-1">
                  {{ locale.password }}
                </label>
                <input
                  ref="passwordInput"
                  v-model="password"
                  autocomplete="current-password"
                  class="w-full bg-bg-primary border border-border-secondary rounded-2xl px-4 py-3 text-xs focus:outline-none focus:border-primary-30 transition-all text-text-primary"
                  :placeholder="locale.passwordPlaceholder"
                  type="password"
                >
              </div>

              <button
                v-if="boundTotp"
                class="text-xs font-bold text-primary uppercase tracking-wider hover:underline"
                :disabled="loading"
                type="button"
                @click="toggleMethod"
              >
                {{ method === 'totp' ? locale.switchToPassword : locale.switchToTotp }}
              </button>

              <div
                v-if="error"
                class="p-3 bg-error-10 border border-error-20 rounded-xl flex items-start gap-2 text-error text-xs"
              >
                <AlertCircle :size="14" class="shrink-0 mt-0.5" />
                <span>{{ error }}</span>
              </div>

    </form>

    <template #footer>
      <div class="flex gap-3 w-full">
        <button
          class="flex-1 px-6 py-4 bg-bg-tertiary hover:bg-bg-quaternary text-text-secondary text-xs font-bold rounded-2xl transition-all uppercase tracking-wider disabled:opacity-50"
          :disabled="loading"
          type="button"
          @click="handleCancel"
        >
          {{ locale.cancel }}
        </button>
        <button
          class="flex-[2] px-6 py-4 bg-primary-hover hover:bg-primary text-white text-xs font-bold rounded-2xl transition-all uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95"
          :disabled="loading || !canSubmit"
          type="submit"
          form="step-up-form"
        >
          <AppSpinner v-if="loading" :size="16" color="white" />
          <ShieldCheck v-else :size="16" />
          {{ loading ? locale.verifying : locale.verify }}
        </button>
      </div>
    </template>
  </AppModal>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { AlertCircle, ShieldAlert, ShieldCheck } from '@lucide/vue'
import AppModal from '~/components/UI/Common/AppModal.vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import { useAuth } from '~/composables/useAuth'
import { extractErrorCode, useServerErrors } from '~/composables/useLocaleText'
import { useLocale } from '~/utils/locale'

const props = defineProps({
  show: {
    type: Boolean,
    default: false
  },
  reason: {
    type: String,
    default: 'super-admin-role'
  }
})

const emit = defineEmits(['update:show', 'verified', 'cancelled'])

const { admin } = useLocale()
const locale = computed(() => admin.value?.stepUpModal || {})
// 场景专描述缺失时回退到通用文案，避免接入新场景时描述误导
const resolvedDesc = computed(
  () => locale.value?.reasons?.[props.reason] || locale.value?.desc || ''
)
const auth = useAuth()
const { localize } = useServerErrors()

const password = ref('')
const code = ref('')
const loading = ref(false)
const error = ref('')
const passwordInput = ref(null)
const codeInput = ref(null)

// 本地登录态可能落后于实际绑定情况，仅决定默认验证方式，服务端仍会校验具体凭据
const boundTotp = ref(false)
const method = ref('password')
const canSubmit = computed(() =>
  method.value === 'totp' ? code.value.trim().length === 6 : !!password.value
)

const focusActiveInput = async () => {
  await nextTick()
  const input = method.value === 'totp' ? codeInput.value : passwordInput.value
  input?.focus?.()
}

const toggleMethod = () => {
  if (loading.value) return
  method.value = method.value === 'totp' ? 'password' : 'totp'
  error.value = ''
  focusActiveInput()
}

watch(
  () => props.show,
  (visible) => {
    if (!visible) return
    boundTotp.value = !!auth.user.value?.has2FA
    // 已绑定验证器时优先用动态验证码
    method.value = boundTotp.value ? 'totp' : 'password'
    password.value = ''
    code.value = ''
    loading.value = false
    error.value = ''
    focusActiveInput()
  }
)

const submit = async () => {
  if (loading.value || !canSubmit.value) return
  loading.value = true
  error.value = ''
  try {
    await $fetch('/api/auth/step-up', {
      method: 'POST',
      credentials: 'include',
      body: {
        reason: props.reason,
        ...(method.value === 'totp' ? { code: code.value.trim() } : { password: password.value })
      }
    })
    emit('update:show', false)
    emit('verified')
  } catch (err) {
    const errorCode = extractErrorCode(err)
    // 登录态误报已绑定验证器时改用口令验证
    if (errorCode === 'AUTH_TOTP_NOT_ENABLED') {
      boundTotp.value = false
      method.value = 'password'
      error.value = ''
      focusActiveInput()
    } else {
      error.value = localize(err)
    }
  } finally {
    loading.value = false
  }
}

const handleCancel = () => {
  if (loading.value) return
  emit('update:show', false)
  emit('cancelled')
}
</script>
