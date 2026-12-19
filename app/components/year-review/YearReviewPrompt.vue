<template>
  <aside v-if="eligible" class="review-entry" :aria-label="locale.reportTitle">
    <div class="entry-symbol" aria-hidden="true"><Icon name="music" :size="21" /></div>
    <div class="entry-copy">
      <span class="entry-label">{{ locale.hintLabel }}</span>
      <p>{{ title }}</p>
    </div>
    <NuxtLink to="/year-review" class="entry-link" @click="dismiss(true)">
      {{ locale.hintView }}<Icon name="arrow-right" :size="17" aria-hidden="true" />
    </NuxtLink>
  </aside>

  <Teleport to="body">
    <Transition name="review-prompt">
      <div v-if="show" class="review-overlay" @click.self="dismiss()" @keydown="handleKeydown">
        <section
          ref="dialogRef"
          class="review-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="year-review-prompt-title"
          aria-describedby="year-review-prompt-description"
          data-year-review-dialog
          tabindex="-1"
        >
          <button class="review-close" type="button" :aria-label="common.close" @click="dismiss()">
            <Icon name="x" :size="20" />
          </button>
          <header class="review-hero">
            <span class="review-label"><Icon name="music" :size="15" />{{ locale.hintLabel }}</span>
            <div class="review-year" aria-hidden="true">{{ year }}</div>
            <div class="review-wave" aria-hidden="true">
              <span v-for="i in 17" :key="i" :style="{ height: `${12 + ((i * 13) % 39)}px` }" />
            </div>
          </header>
          <div class="review-content">
            <h2 id="year-review-prompt-title">{{ title }}</h2>
            <p id="year-review-prompt-description" class="review-description">
              {{ locale.hintDescription }}
            </p>
            <div class="review-features">
              <span><Icon name="music" :size="16" />{{ locale.requests }}</span>
              <span><Icon name="check" :size="16" />{{ locale.played }}</span>
              <span><Icon name="heart" :size="16" />{{ locale.votes }}</span>
            </div>
            <NuxtLink
              ref="viewLinkRef"
              to="/year-review"
              class="review-view"
              @click="dismiss(true)"
            >
              {{ locale.hintView }}<Icon name="arrow-right" :size="18" aria-hidden="true" />
            </NuxtLink>
            <button class="review-later" type="button" @click="dismiss()">
              {{ locale.hintLater }}
            </button>
            <button class="review-dismiss" type="button" @click="dismiss(true)">
              {{ locale.hintDismiss }}
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '~/components/UI/Icon.vue'
import { useImportantNotification } from '~/composables/useImportantNotification'
import { useLegalConsentPrompt } from '~/composables/useLegalConsentPrompt'
import { useLocaleText } from '~/composables/useLocaleText'
import { getSyncedDate } from '~/composables/useSyncedTime'
import { getBeijingDateString } from '~/utils/timeUtils'
import { useLocale } from '~/utils/locale'

const props = defineProps({
  userId: { type: Number, default: null },
  ready: { type: Boolean, default: false },
  blocked: { type: Boolean, default: false }
})
const { yearReview: locale, common } = useLocale()
const { format } = useLocaleText(locale)
const { notification, loading, closing } = useImportantNotification()
const { visible: legalVisible } = useLegalConsentPrompt()
const mounted = ref(false)
const date = ref('')
const show = ref(false)
const otherDialog = ref(false)
const dialogRef = ref(null)
const viewLinkRef = ref(null)
const year = computed(() => Number(date.value.slice(0, 4)))
const title = computed(() => format(locale.value.hintTitle, '', year.value))
const eligible = computed(() => mounted.value && props.ready && props.userId > 0)
const blocked = computed(
  () =>
    props.blocked ||
    otherDialog.value ||
    !!notification.value ||
    loading.value ||
    closing.value ||
    legalVisible.value
)
const key = computed(() => `voicehub_year_review_hint:${props.userId}:${year.value}`)
const dismissed = new Set()
let observer = null
let clock = null
let promptTimer = null
let previousFocus = null
let previousOverflow = null

const restorePage = () => {
  if (previousOverflow === null) return
  document.body.style.overflow = previousOverflow
  previousOverflow = null
  if (previousFocus?.isConnected) previousFocus.focus()
  previousFocus = null
}

const cancelPrompt = () => {
  clearTimeout(promptTimer)
  promptTimer = null
}

const hasDismissed = () => {
  if (dismissed.has(key.value)) return true
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      if (window[name].getItem(key.value) === 'true') return true
    } catch {
      // 单个存储不可用时继续检查另一种存储。
    }
  }
  return false
}

const syncPrompt = () => {
  cancelPrompt()
  if (!eligible.value || blocked.value || date.value.slice(5, 7) !== '12' || hasDismissed()) {
    show.value = false
    return
  }
  if (show.value) return
  promptTimer = setTimeout(() => {
    promptTimer = null
    if (eligible.value && !blocked.value && !hasDismissed()) show.value = true
  }, 400)
}

const dismiss = (forYear = false) => {
  if (!eligible.value) return
  dismissed.add(key.value)
  for (const name of forYear ? ['sessionStorage', 'localStorage'] : ['sessionStorage']) {
    try {
      window[name].setItem(key.value, 'true')
    } catch {
      // 存储不可用时保留本次页面的关闭状态。
    }
  }
  cancelPrompt()
  show.value = false
}

const updateDate = () => {
  if (document.visibilityState === 'hidden') return
  date.value = getBeijingDateString(getSyncedDate())
}

const checkDialogs = () => {
  otherDialog.value = !!document.querySelector('[aria-modal="true"]:not([data-year-review-dialog])')
}

watch([eligible, blocked, key, date], syncPrompt)
watch(
  show,
  async (visible) => {
    if (!visible) {
      restorePage()
      return
    }
    previousFocus = document.activeElement
    previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    await nextTick()
    if (show.value) (viewLinkRef.value?.$el || viewLinkRef.value)?.focus()
  },
  { flush: 'post' }
)

const handleKeydown = (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    dismiss()
    return
  }
  if (event.key !== 'Tab') return
  const elements = dialogRef.value?.querySelectorAll('button, a[href]')
  if (!elements?.length) return
  const first = elements[0]
  const last = elements[elements.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  updateDate()
  checkDialogs()
  mounted.value = true
  observer = new MutationObserver(checkDialogs)
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-modal']
  })
  document.addEventListener('visibilitychange', updateDate)
  clock = setInterval(updateDate, 60_000)
})

onBeforeUnmount(() => {
  cancelPrompt()
  clearInterval(clock)
  observer?.disconnect()
  document.removeEventListener('visibilitychange', updateDate)
  restorePage()
})
</script>

<style scoped>
.review-entry {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 20px;
  padding: 16px 20px;
  border: 1px solid var(--border-secondary);
  border-radius: 18px;
  background: var(--bg-secondary);
  color: var(--text-primary);
}
.entry-symbol {
  display: grid;
  place-items: center;
  flex: 0 0 42px;
  height: 42px;
  border-radius: 13px;
  background: var(--bg-tertiary);
  color: var(--primary);
}
.entry-copy {
  min-width: 0;
  flex: 1;
}
.entry-label {
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: var(--text-tertiary);
}
.entry-copy p {
  margin: 3px 0 0;
  font-size: 14px;
  font-weight: 800;
  line-height: 1.5;
}
.entry-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 42px;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 700;
  text-decoration: none;
}
.entry-link:hover {
  background: var(--bg-quaternary);
}
.review-overlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow-y: auto;
  padding: 20px;
  background: var(--mask-50);
  backdrop-filter: blur(8px);
}
.review-dialog {
  position: relative;
  width: min(440px, 100%);
  max-height: calc(100dvh - 40px);
  overflow-y: auto;
  margin: auto;
  border: 1px solid var(--border-secondary);
  border-radius: 24px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  box-shadow: 0 24px 80px var(--mask-40);
}
.review-close {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 1px solid var(--border-secondary);
  border-radius: 12px;
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  cursor: pointer;
}
.review-close:hover {
  background: var(--bg-quaternary);
  color: var(--text-primary);
}
.review-hero {
  padding: 30px 30px 22px;
  border-bottom: 1px dashed var(--border-secondary);
  background: var(--bg-tertiary);
}
.review-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 42px);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.1em;
}
.review-year {
  margin: 14px 0 4px;
  color: var(--primary);
  font-size: clamp(64px, 20vw, 96px);
  font-weight: 900;
  letter-spacing: -0.07em;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.review-wave {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 50px;
}
.review-wave span {
  width: 5px;
  border-radius: 4px;
  background: var(--primary);
  opacity: 0.4;
}
.review-content {
  padding: 26px 30px 22px;
}
.review-content h2 {
  margin: 0;
  font-size: 23px;
  font-weight: 900;
  letter-spacing: -0.02em;
  line-height: 1.4;
}
.review-description {
  margin: 10px 0 20px;
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1.8;
}
.review-features {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 24px;
}
.review-features span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--border-secondary);
  border-radius: 10px;
  color: var(--text-secondary);
  font-size: 12px;
}
.review-view,
.review-later {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  min-height: 46px;
  padding: 12px 16px;
  border: 0;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 800;
  text-decoration: none;
  cursor: pointer;
}
.review-view {
  background: var(--primary);
  color: white;
}
.review-view:hover {
  background: var(--primary-hover);
}
.review-later {
  margin-top: 10px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
}
.review-later:hover {
  background: var(--bg-quaternary);
}
.review-dismiss {
  display: block;
  margin: 14px auto 0;
  padding: 8px;
  border: 0;
  background: transparent;
  color: var(--text-tertiary);
  font-size: 12px;
  cursor: pointer;
}
.review-dismiss:hover {
  color: var(--text-primary);
}
button:focus-visible,
a:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 3px;
}
.review-prompt-enter-active,
.review-prompt-leave-active {
  transition: opacity 0.2s ease;
}
.review-prompt-enter-active .review-dialog,
.review-prompt-leave-active .review-dialog {
  transition: transform 0.2s ease;
}
.review-prompt-enter-from,
.review-prompt-leave-to {
  opacity: 0;
}
.review-prompt-enter-from .review-dialog,
.review-prompt-leave-to .review-dialog {
  transform: translateY(12px);
}
@media (max-width: 480px) {
  .review-entry {
    flex-wrap: wrap;
    padding: 14px;
    gap: 10px;
  }
  .entry-link {
    width: 100%;
  }
  .review-hero {
    padding: 26px 22px 18px;
  }
  .review-content {
    padding: 22px;
  }
  .review-content h2 {
    font-size: 21px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .review-prompt-enter-active,
  .review-prompt-leave-active,
  .review-prompt-enter-active .review-dialog,
  .review-prompt-leave-active .review-dialog {
    transition: none;
  }
}
</style>
