<template>
  <div class="broadcast space-y-4">
    <audio ref="audio" preload="auto" @playing="onPlaying" @waiting="setBuffering(true)" @pause="setBuffering(false); media.sync()" @timeupdate="media.sync"
      @durationchange="media.sync" @ended="advance('completed')" @error="mediaError" />

    <h2 class="text-2xl font-black text-text-primary tracking-tight">{{ t('title') }}</h2>

    <section class="broadcast-panel clock-row">
      <div>
        <p class="text-sm text-text-tertiary">{{ t('serverTime') }} · UTC+08:00</p>
        <p class="server-clock tabular-nums">
          <span v-if="clockStatus === 'connected' && clock">{{ formatDateTime(new Date(clock), 'HH:mm:ss') }}</span>
          <span v-else class="clock-connection" :class="{ 'text-warning': clockStatus === 'disconnected' }" role="status">
            {{ t(clockStatus === 'disconnected' ? 'clockDisconnected' : 'clockConnecting') }}
          </span>
        </p>
        <p class="clock-date text-xs text-text-tertiary">{{ clockStatus === 'connected' ? today : '' }}</p>
      </div>
      <div class="duty-control">
        <div class="duty-head">
          <strong role="status" :class="armed ? 'text-success' : 'text-warning'">{{ t(armed ? 'armed' : 'disarmed') }}</strong>
          <button v-if="canControl" class="broadcast-button primary" type="button" :disabled="busy || pendingDisarm || !clock"
            @click="toggleUnattended">{{ t(armed ? 'disarm' : 'arm') }}</button>
        </div>
        <p class="duty-hint text-xs text-text-tertiary">{{ t(armed ? 'ready' : 'keepOpen') }}</p>
      </div>
    </section>
    <p v-if="pageHidden && (armed || active)" class="broadcast-alert text-xs" role="alert">{{ t('backgroundWarning') }}</p>

    <section v-if="canRemoteDisarm || canEmergencyStop" class="broadcast-panel safety-controls">
      <div v-if="canRemoteDisarm" class="flex flex-wrap items-center gap-3">
        <span class="text-xs text-text-secondary">{{ remoteUnattended ? t(remoteUnattended.online === false ? 'remoteDisconnected' : 'remoteOnline', remoteUnattended.account) : t('remoteOffline') }}</span>
        <button type="button" class="broadcast-button" :disabled="!remoteUnattended || remoteDisarming"
          @click="disarmTarget = remoteUnattended">{{ t('remoteDisarm') }}</button>
      </div>
      <button v-if="canEmergencyStop" type="button" class="emergency-stop" :disabled="emergencyPending"
        @pointerdown="startEmergencyHold" @pointerup="cancelEmergencyHold" @pointerleave="cancelEmergencyHold"
        @pointercancel="cancelEmergencyHold" @blur="cancelEmergencyHold" @contextmenu.prevent
        @keydown.space.enter.prevent="startEmergencyHold" @keyup.space.enter.prevent="cancelEmergencyHold"
        @click.prevent>
        <span class="emergency-progress" :style="{ width: emergencyProgress + '%' }" aria-hidden="true" />
        <span class="relative">{{ t(emergencyPending ? 'emergencySending' : 'emergencyStop') }}</span>
        <small class="relative">{{ t('emergencyHold') }}</small>
      </button>
    </section>

    <section class="broadcast-panel">
      <div class="section-heading"><h2>{{ t('date') }}</h2></div>
      <div class="date-controls">
        <button type="button" class="broadcast-button icon-button" :aria-label="t('earlier')" @click="scrollDates(-1)"><ChevronLeft :size="17" /></button>
        <div ref="dateStrip" class="date-strip" role="group" :aria-label="t('date')">
          <button v-for="entry in dates" :key="entry" :data-date="entry" type="button" class="date-card"
            :aria-label="entry" :aria-current="entry === today ? 'date' : undefined" :aria-pressed="date === entry"
            @click="selectDate(entry)">
            <span>{{ admin?.schedule?.weekdays?.[getBeijingWeekday(entry)] || getWeekdayLabel(getBeijingWeekday(entry)) }}</span>
            <strong>{{ entry.slice(8) }}</strong><span>{{ entry.slice(5, 7) }}</span>
          </button>
        </div>
        <button type="button" class="broadcast-button icon-button" :aria-label="t('later')" @click="scrollDates(1)"><ChevronRight :size="17" /></button>
        <button type="button" class="broadcast-button icon-button" :aria-label="t('today')" :title="t('today')" @click="selectDate(today, true)"><CircleDot :size="17" /></button>
        <AppDatePicker class="calendar-picker" :label="t('date')" :model-value="date" :clearable="false" @update:model-value="selectDate($event, true)" />
      </div>
    </section>

    <section class="broadcast-panel">
      <div class="section-heading"><h2>{{ t('slots') }}</h2><AppSpinner v-if="pending" :size="16" /></div>
      <div v-if="loadError" class="flex flex-wrap items-center gap-3" role="alert">
        <span>{{ loadError }}</span><button type="button" class="broadcast-button" @click="loadPage()">{{ t('retry') }}</button>
      </div>
      <p v-else-if="!pending && !slots.length" class="text-sm text-text-tertiary">{{ t('noSlots') }}</p>
      <div v-else class="slot-grid">
        <button v-for="slot in slots" :key="slot.id" type="button" class="slot-card" :aria-pressed="slotId === slot.id"
          @click="selectSlot(slot.id)">
          <span class="flex flex-wrap items-center justify-between gap-2">
            <strong>{{ slot.name }}</strong>
            <span class="mode" :class="slot.autoStart ? 'automatic' : 'manual'">{{ t(slot.autoStart ? 'autoMode' : 'manualMode') }}</span>
          </span>
          <span class="text-xs text-text-tertiary tabular-nums">{{ timeLabel(slot.start) }}–{{ timeLabel(slot.end) }}</span>
        </button>
      </div>
    </section>

    <section class="broadcast-panel" :aria-label="t('start')">
      <div class="transport">
        <div class="transport-info min-w-0">
          <h2>{{ current?.song.title || t('waiting') }}</h2>
          <p class="text-xs text-text-tertiary">{{ active ? `${active.slotName} · ${active.cursor + 1}/${active.entries.length} · ${status}` : selected?.name }}</p>
        </div>
        <div class="transport-progress">
          <progress :value="elapsed" :max="mediaDuration || 1" :aria-label="t('remaining')" />
          <div class="flex justify-between text-xs text-text-tertiary tabular-nums"><span>{{ formatDuration(elapsed) }}</span><span>{{ durationLabel(mediaDuration) }}</span></div>
        </div>
        <div class="transport-buttons">
          <button type="button" class="broadcast-button primary play-button" :aria-disabled="!!playBlockedReason" @click="togglePlayback">
            <Pause v-if="playing" :size="15" /><Play v-else :size="15" />{{ t(playing ? 'pause' : active ? 'resume' : resumeHere ? 'resumeRun' : 'start') }}
          </button>
          <button v-if="canControl" type="button" class="broadcast-button" :disabled="busy || !active || closing || active.cursor >= active.entries.length - 1" @click="advance('skipped')"><SkipForward :size="15" />{{ t('next') }}</button>
          <button v-if="canControl" type="button" class="broadcast-button text-error" :disabled="!active" @click="stop"><Square :size="14" />{{ t('stop') }}</button>
          <div v-if="canControl && qualityOptions.length > 1" class="quality-select">
            <CustomSelect :label="t('requestedQuality')" :options="qualityOptions" :model-value="qualityValue"
              :disabled="busy || mediaLoading || !qualitySong" @update:model-value="changeQuality" />
            <p v-if="actualQuality" class="text-xs text-text-tertiary">{{ t('actualQuality', actualQuality) }}</p>
          </div>
        </div>
      </div>
      <dl class="stats tabular-nums">
        <div><dt>{{ t('total') }}</dt><dd>{{ durationLabel(total) }}</dd></div>
        <div><dt>{{ t('remaining') }}</dt><dd>{{ durationLabel(remaining) }}</dd></div>
        <div><dt>{{ t('estimatedEnd') }}</dt><dd>{{ estimate ? formatDateTime(new Date(estimate), 'HH:mm:ss') : '—' }}</dd></div>
      </dl>
    </section>

    <div v-if="selected" class="columns">
      <section class="broadcast-panel min-w-0">
        <div class="section-heading"><h2>{{ t('playlist') }}</h2><span class="text-text-tertiary">{{ entries.length }}</span></div>
        <p v-if="!entries.length && !pending" class="text-sm text-text-tertiary">{{ t('noTracks') }}</p>
        <ol v-else class="playlist">
          <li v-for="(entry, index) in entries" :key="entry.id" :aria-current="current?.id === entry.id ? 'true' : undefined">
            <span class="text-xs text-text-tertiary tabular-nums">{{ index + 1 }}</span>
            <div class="min-w-0"><strong>{{ entry.song.title }}</strong>
              <p class="text-xs text-text-tertiary">{{ [entry.song.artist, platformLabel(entry.song.musicPlatform)].filter(Boolean).join(' · ') }}</p>
            </div>
            <span class="text-xs text-text-tertiary tabular-nums">{{ durationLabel(entry.song.durationSeconds) }}</span>
            <span class="text-xs text-right">{{ entryStatus(entry) }}</span>
          </li>
        </ol>
      </section>
      <form class="broadcast-panel preferences" @submit.prevent="save">
        <div class="section-heading"><h2>{{ t('settings') }}</h2></div>
        <div class="setting-row">
          <div><label for="broadcast-auto">{{ t('autoStart') }}</label><p id="broadcast-auto-hint">{{ t('autoHint') }}</p></div>
          <input id="broadcast-auto" v-model="draft.autoStart" class="toggle" type="checkbox" role="switch" aria-describedby="broadcast-auto-hint" :disabled="!canConfigure || saving" />
        </div>
        <div class="setting-stack">
          <CustomSelect :label="t('endPolicy')" :options="endOptions" :model-value="draft.stopAtEnd ? 'stop' : 'finish'" :disabled="!canConfigure || saving"
            @update:model-value="draft.stopAtEnd = $event === 'stop'" />
          <p>{{ t(draft.stopAtEnd ? 'stopHint' : 'finishHint') }}</p>
        </div>
        <div class="setting-row">
          <div><label for="broadcast-mark">{{ t('markPlayed') }}</label><p id="broadcast-mark-hint">{{ t(canMark ? 'markHint' : 'markDenied') }}</p></div>
          <input id="broadcast-mark" v-model="draft.markPlayed" class="toggle" type="checkbox" role="switch" aria-describedby="broadcast-mark-hint" :disabled="!canConfigure || !canMark || saving" />
        </div>
        <div v-if="canConfigure" class="flex justify-end mt-3"><button type="submit" class="broadcast-button primary" :disabled="saving || !dirty || !!loadError">{{ t('save') }}</button></div>
      </form>
    </div>
    <ConfirmDialog v-model:show="showPlayReason" :title="t('playUnavailable')" :message="playReason"
      type="info" :show-cancel="false" @confirm="showPlayReason = false" />
    <ConfirmDialog :show="!!disarmTarget" :title="t('remoteDisarm')" :loading="remoteDisarming"
      :message="disarmTarget ? t(disarmTarget.online === false ? 'remoteDisarmOfflineConfirm' : 'remoteDisarmConfirm', disarmTarget.account) : ''" type="warning"
      @close="disarmTarget = null" @confirm="remoteDisarm" />
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ChevronLeft, ChevronRight, CircleDot, Pause, Play, SkipForward, Square } from '@lucide/vue'
import AppDatePicker from '~/components/UI/Common/AppDatePicker.vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import CustomSelect from '~/components/UI/Common/CustomSelect.vue'
import ConfirmDialog from '~/components/UI/ConfirmDialog.vue'
import { useAudioPlayer } from '~/composables/useAudioPlayer'
import { useBroadcastMedia } from '~/composables/useBroadcastMedia'
import { usePermissions } from '~/composables/usePermissions'
import { applyServerTimeSample, getSyncedTimestamp } from '~/composables/useSyncedTime'
import { useLocaleText, useServerErrors } from '~/composables/useLocaleText'
import { useToast } from '~/composables/useToast'
import { useLocale } from '~/utils/locale'
import { getPlatformDisplayName } from '~/utils/platforms'
import { estimateBroadcastDuration } from '~/utils/schedule-duration'
import {
  BROADCAST_LEASE_MS, BROADCAST_POLL_MS, BROADCAST_PROGRESS_BATCH, broadcastDeadline,
  createBroadcastClockMonitor, isTransientBroadcastError
} from '~/utils/broadcast-session'
import { addDaysToString, formatDateTime, formatDuration, getBeijingDateString, getBeijingWeekday, getWeekdayLabel } from '~/utils/timeUtils'

const { admin, currentLocale } = useLocale()
const { msg: t } = useLocaleText(computed(() => admin.value.broadcastPlayback))
const { localize } = useServerErrors()
const { showToast } = useToast()
const { can } = usePermissions()
const canControl = computed(() => can('playback:control'))
const canConfigure = computed(() => can('playback:configure'))
const canMark = computed(() => can('playback:mark-played'))
const canRemoteDisarm = computed(() => can('playback:remote-disarm'))
const canEmergencyStop = computed(() => can('playback:emergency-stop'))
const media = useBroadcastMedia()
const { element: audio, currentTime: elapsed, duration: mediaDuration, playing, loading: mediaLoading, actualQuality } = media
const publicPlayer = useAudioPlayer()

const clock = ref(null)
const clockStatus = ref('connecting')
const pageHidden = ref(false)
let clockMonitor
const today = computed(() => clock.value ? getBeijingDateString(new Date(clock.value)) : '')
const date = ref('')
const calendarAnchor = ref('')
const dateStrip = ref(null)
const dates = computed(() => calendarAnchor.value ? Array.from({ length: 61 }, (_, i) => addDaysToString(calendarAnchor.value, i - 30)) : [])
const slotId = ref(null)
const response = shallowRef(null)
const remoteUnattended = computed(() => response.value?.remoteUnattended || null)
const disarmTarget = ref(null)
const remoteDisarming = ref(false)
const emergencyPending = ref(false)
const emergencyProgress = ref(0)
const slots = computed(() => response.value?.slots || [])
const selected = computed(() => slots.value.find(slot => slot.id === slotId.value))
const entries = computed(() => response.value?.slotId === slotId.value ? response.value.entries : [])
const loadError = ref('')
const pending = ref(false)
const busy = ref(false)
const saving = ref(false)
const buffering = ref(false)
const BUFFERING_TIMEOUT_MS = 15_000
let bufferingSince = null
const armed = ref(false)
const enhancedSafety = ref(true)
const pendingDisarm = ref(false)
const continuityProgress = shallowRef(null)
const active = shallowRef(null)
const interrupted = shallowRef(null)
const resumeHere = computed(() => interrupted.value?.date === date.value && interrupted.value?.slotId === slotId.value)
const finished = ref(new Set())
const current = computed(() => active.value?.entries[active.value.cursor])
const closing = computed(() => active.value != null && clock.value >= active.value.end)
const draft = ref({})
const outcomes = ref(new Map())
const qualitySong = computed(() => current.value?.song || entries.value[0]?.song)
const qualityPlatform = computed(() => qualitySong.value?.musicId ? qualitySong.value.musicPlatform || '' : '')
const qualityOptions = computed(() => media.getQualityOptions(qualityPlatform.value))
const qualityValue = computed(() => media.getQuality(qualityPlatform.value))
const status = computed(() => t(mediaLoading.value ? 'loadingTrack' : closing.value ? 'closing' : playing.value ? 'playing' : 'paused'))
const endOptions = computed(() => [{ value: 'finish', label: t('finishAtEnd') }, { value: 'stop', label: t('stopAtEnd') }])
const showPlayReason = ref(false)
const playReason = ref('')
const playBlockedReason = computed(() => {
  if (!canControl.value) return t('playNeedsPermission')
  if (busy.value || mediaLoading.value || advanceRequest.value || stoppingRun.value) return t('playBusy')
  if (active.value) return closing.value ? t('playEnded') : ''
  if (continuityProgress.value) return t('playBusy')
  if (!clock.value) return t('playClockUnavailable')
  if (pending.value || !date.value) return t('playLoadingSchedule')
  if (loadError.value) return loadError.value
  if (date.value > today.value) return t('playFutureDate')
  if (date.value < today.value) return t('playPastDate')
  if (!selected.value) return t('noSlots')
  if (clock.value >= selected.value.end) return t('playEnded')
  if (!entries.value.length) return t('noTracks')
  return ''
})

function explainPlayback(message) {
  playReason.value = message
  showPlayReason.value = true
}

let device, tickTimer, syncTimer, pageTimer, requestId = 0, leaseDeadline = 0, signalDeadline = 0, disposed = false
let lastLeaseTimestamp = 0
let chain = Promise.resolve()
let syncPending = false
let clockProbePending = false
let ending = false
const advanceRequest = shallowRef(null)
let pendingAdvance = null
let heardEntry = null
let mediaRetryKey = null
const stoppingRun = ref(null)
let emergencyStoppedRun = null
let emergencyFrame = 0
const EMERGENCY_HOLD_MS = 2000
let cutoffRun = null
let localEndedRun = null
let controlEpoch = 0

function platformLabel(platform) { return platform ? getPlatformDisplayName(platform, null, currentLocale.value) : '' }
function timeLabel(timestamp) { return formatDateTime(new Date(timestamp), 'HH:mm') }
function durationLabel(seconds) { return seconds == null ? '—' : formatDuration(seconds) }
function entryStatus(entry) {
  if (current.value?.id === entry.id) return status.value
  const outcome = outcomes.value.get(entry.id)
  if (outcome && !(outcome === 'completed' && entry.song.played)) return t(outcome)
  return entry.song.played ? t('marked') : ''
}

const total = computed(() => {
  const summary = active.value?.duration || response.value?.duration
  return summary && !summary.unknown ? summary.seconds : null
})
const viewedRun = computed(() => `${date.value}/${slotId.value}`)
const planned = computed(() => !active.value && !finished.value.has(viewedRun.value) && armed.value && selected.value?.autoStart && date.value === today.value && clock.value < selected.value.start)
const estimateFrom = computed(() => active.value ? clock.value : planned.value ? selected.value.start : null)
const remaining = computed(() => {
  if (!active.value) {
    if (finished.value.has(viewedRun.value) || date.value === today.value && clock.value >= selected.value?.end) return entries.value.length ? 0 : null
    if (!planned.value) return total.value
  }
  const source = active.value || selected.value
  const trackDurations = active.value
    ? active.value.entries.slice(active.value.cursor).map((entry, index) => index === 0 ? mediaDuration.value ?? entry.song.durationSeconds : entry.song.durationSeconds)
    : entries.value.map(entry => entry.song.durationSeconds)
  return estimateBroadcastDuration(trackDurations, active.value ? elapsed.value : 0, (source.end - estimateFrom.value) / 1000,
    closing.value, source.stopAtEnd)
})
const estimate = ref(null)
watch([() => active.value?.id, () => active.value?.cursor, () => active.value?.end, () => active.value?.stopAtEnd,
  () => active.value?.duration?.seconds, () => planned.value ? selected.value?.start : null,
  () => planned.value ? selected.value?.end : null, () => planned.value ? total.value : null,
  mediaDuration, playing, buffering, planned, closing], () => {
  if (!active.value && !planned.value) { estimate.value = null; return }
  if (active.value && (!playing.value || buffering.value)) return
  estimate.value = remaining.value != null && estimateFrom.value != null ? estimateFrom.value + remaining.value * 1000 : null
})

function policyPatch() {
  if (!selected.value) return {}
  return Object.fromEntries(['autoStart', 'stopAtEnd', ...(canMark.value ? ['markPlayed'] : [])]
    .filter(key => selected.value[key] !== draft.value[key]).map(key => [key, draft.value[key]]))
}
const dirty = computed(() => Object.keys(policyPatch()).length > 0)
function setDraft(slot, patch = {}) {
  draft.value = { autoStart: slot?.autoStart, stopAtEnd: slot?.stopAtEnd, markPlayed: slot?.markPlayed, ...patch }
}

function applyClock(timestamp, began) {
  applyServerTimeSample(timestamp, began)
  clock.value = getSyncedTimestamp()
}

function acceptConnectionSample(timestamp, began) {
  if (!Number.isFinite(timestamp)) {
    clockMonitor?.fail()
    return
  }
  applyClock(timestamp, began)
  if (clockMonitor) clockStatus.value = clockMonitor.confirm(performance.now())
}

async function loadPage(background = false) {
  if (!date.value || (background && (pending.value || saving.value))) return
  const serial = ++requestId
  const began = Date.now()
  if (!background) pending.value = true
  try {
    const data = await $fetch('/api/admin/playback', { query: { date: date.value, slotId: slotId.value ?? undefined }, timeout: 5000 })
    if (serial !== requestId || disposed) return
    const patch = !saving.value && data.slotId === selected.value?.id ? policyPatch() : {}
    applyClock(data.timestamp, began)
    response.value = data
    slotId.value = data.slotId
    setDraft(selected.value, patch)
    loadError.value = ''
  } catch (err) {
    if (serial !== requestId || disposed) return
    if (background && response.value && isTransientBroadcastError(err?.statusCode ?? err?.response?.status)) return
    response.value = null
    loadError.value = localize(err)
  } finally {
    if (serial === requestId) pending.value = false
  }
}

async function selectDate(value, center = false) {
  if (!value) return
  if (!dates.value.includes(value)) calendarAnchor.value = value
  if (date.value !== value) {
    date.value = value
    response.value = null
    loadPage()
  }
  if (center) {
    await nextTick()
    const strip = dateStrip.value
    const card = strip?.querySelector(`[data-date="${value}"]`)
    if (card) strip.scrollLeft += card.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - card.offsetWidth) / 2
  }
}

function scrollDates(direction) {
  const strip = dateStrip.value
  strip?.scrollBy({ left: direction * strip.clientWidth, behavior: 'smooth' })
}

function selectSlot(id) {
  if (id === slotId.value) return
  slotId.value = id
  setDraft(selected.value)
  loadPage()
}

function clearActive() {
  if (active.value) finished.value.add(`${active.value.date}/${active.value.slotId}`)
  media.reset()
  setBuffering(false)
  active.value = null
  pendingAdvance = null
  advanceRequest.value = null
  heardEntry = null
  mediaRetryKey = null
}

function loseControl(recoverable = false) {
  const run = active.value
  if (recoverable && run && !closing.value && run.id !== stoppingRun.value && run.id !== emergencyStoppedRun) {
    interrupted.value = {
      id: run.id, slotId: run.slotId, date: run.date,
      lastEntryId: pendingAdvance?.entry.id ?? (heardEntry === current.value?.id ? heardEntry : null)
    }
  } else if (!recoverable) interrupted.value = null
  if (active.value || armed.value) showToast(t('connectionLost'), 'warning')
  controlEpoch++
  clearActive()
  armed.value = false
  pendingDisarm.value = false
  continuityProgress.value = null
  stoppingRun.value = null
  localEndedRun = null
  leaseDeadline = 0
  signalDeadline = 0
  lastLeaseTimestamp = 0
}

function onPlaying() {
  heardEntry = current.value?.id ?? null
  setBuffering(false)
  media.sync()
}

async function loadTrack(entry, position) {
  const run = active.value?.id
  if (!entry || closing.value || cutoffRun === run) return
  setBuffering(false)
  if (position === undefined) media.reset()
  const result = await media.load(entry.song, undefined, position)
  if (active.value?.id !== run || current.value?.id !== entry.id) return
  if (result === 'blocked') {
    setBuffering(false)
    showToast(t('autoplayBlocked'), 'warning')
  }
  if (result === 'failed') await retryTrack()
}

function renewLease(data, began) {
  if (!data.expiresAt || data.timestamp < lastLeaseTimestamp) return
  lastLeaseTimestamp = data.timestamp
  leaseDeadline = broadcastDeadline(performance.now(), performance.now() - began, data.timestamp, data.expiresAt)
}

function applyControl(data, action, began, wallTime) {
  enhancedSafety.value = data.enhancedSafety !== false
  if (action === 'sync') acceptConnectionSample(data.timestamp, wallTime)
  if (data.leaseLost) {
    if (active.value || armed.value) loseControl(data.leaseLost === 'expired')
    else continuityProgress.value = null
    return
  }
  if (action !== 'sync') applyClock(data.timestamp, wallTime)
  renewLease(data, began)
  signalDeadline = broadcastDeadline(performance.now(), performance.now() - began, data.timestamp, data.timestamp + BROADCAST_LEASE_MS)
  armed.value = data.armed && !pendingDisarm.value
  if (['start', 'resume', 'arm'].includes(action)) interrupted.value = null
  if (action === 'arm' && data.armed) showToast(t('leavePageWarning'), 'warning')
  if (!data.active) {
    localEndedRun = null
    if (active.value && action === 'sync' && !pendingAdvance) showToast(t('leaseEnded'), 'info')
    if (active.value) clearActive()
    return
  }
  if (data.active.id === stoppingRun.value || data.active.id === emergencyStoppedRun || data.active.id === localEndedRun) return
  localEndedRun = null
  const previous = active.value
  const cursor = previous?.id === data.active.id ? Math.max(previous.cursor, data.active.cursor) : data.active.cursor
  const changed = previous?.id !== data.active.id || previous.cursor !== cursor
  active.value = { ...data.active, cursor }
  if (previous?.id !== data.active.id) {
    outcomes.value.clear()
    publicPlayer.pauseSong()
    if (action === 'sync') {
      slotId.value = data.active.slotId
      selectDate(data.active.date, true)
      loadPage()
    }
  }
  if (changed && action !== 'advance') {
    if (pendingAdvance && previous?.id === data.active.id) {
      const { entry, result } = pendingAdvance
      outcomes.value.set(entry.id, result === 'completed'
        ? data.active.entries.find(item => item.id === entry.id)?.song.played ? 'marked' : 'completed'
        : 'skipped')
    }
    pendingAdvance = null
    advanceRequest.value = null
    heardEntry = null
    void loadTrack(current.value)
  }
}

function command(input, quiet = false) {
  if (!canControl.value || !device || disposed) return Promise.resolve(null)
  if (!quiet) busy.value = true
  const epoch = controlEpoch
  const task = chain.then(async () => {
    if (disposed || epoch !== controlEpoch) return null
    const began = performance.now()
    const wallTime = Date.now()
    try {
      const sync = input.action === 'sync'
      const pendingProgress = sync ? continuityProgress.value : null
      const tracks = pendingProgress?.tracks.slice(0, BROADCAST_PROGRESS_BATCH)
      const body = sync ? {
        device, endIfIdle: !playing.value && !mediaLoading.value && !pendingAdvance,
        ...(tracks ? { progress: { run: pendingProgress.run, tracks, more: tracks.length < pendingProgress.tracks.length } } : {})
      } : { device, ...input }
      const data = await $fetch(sync ? '/api/admin/playback/sync' : '/api/admin/playback/control', { method: 'POST', body, timeout: 3000, retry: 0 })
      if (disposed || epoch !== controlEpoch) return null
      tick()
      if (epoch !== controlEpoch) return null
      if (tracks && continuityProgress.value?.run === pendingProgress.run) {
        const remaining = continuityProgress.value.tracks.slice(tracks.length)
        continuityProgress.value = remaining.length && data.active?.id === pendingProgress.run
          ? { run: pendingProgress.run, tracks: remaining } : null
        if (!data.leaseLost && tracks.some(track => track.result === 'completed')) void loadPage(true)
      }
      applyControl(data, input.action, began, wallTime)
      return data
    } catch (err) {
      if (disposed || epoch !== controlEpoch) return null
      if (input.action === 'sync') clockMonitor?.fail()
      const status = err?.statusCode ?? err?.response?.status
      if (status === 401 || status === 403) loseControl()
      if (input.action === 'start' || input.action === 'resume') explainPlayback(localize(err))
      else if (!quiet || !isTransientBroadcastError(status) && input.action === 'advance' && status !== 409) showToast(localize(err), 'error')
      return null
    }
  })
  chain = task
  return task.finally(() => { if (!quiet) busy.value = false })
}

function shouldSyncBroadcast() {
  return canControl.value && (armed.value || active.value || stoppingRun.value || pendingDisarm.value || continuityProgress.value || localEndedRun)
}

async function probeBroadcastClock() {
  if (clockProbePending) return
  clockProbePending = true
  const began = Date.now()
  try {
    const data = await $fetch('/api/admin/playback', { query: { probe: 'clock' }, timeout: 3000, retry: 0 })
    if (!disposed && !shouldSyncBroadcast()) acceptConnectionSample(data.timestamp, began)
  } catch {
    if (!disposed && !shouldSyncBroadcast()) clockMonitor?.fail()
  } finally { clockProbePending = false }
}

async function refreshSignal() {
  if (disposed) return
  if (!shouldSyncBroadcast()) {
    await probeBroadcastClock()
    return
  }
  if (syncPending) return
  syncPending = true
  try {
    if (pendingDisarm.value) {
      const data = await command({ action: 'disarm' }, true)
      if (!data) return
      pendingDisarm.value = false
    }
    if (stoppingRun.value && continuityProgress.value) {
      await command({ action: 'sync' }, true)
      if (continuityProgress.value) return
    }
    const stopped = stoppingRun.value
    if (stopped) {
      const data = await command({ action: 'stop', run: stopped }, true)
      if (data && stoppingRun.value === stopped) stoppingRun.value = null
    }
    const data = await command({ action: 'sync' }, true)
    if (stoppingRun.value && data && data.active?.id !== stoppingRun.value) stoppingRun.value = null
    if (data?.active && pendingAdvance) await flushAdvance()
  } finally { syncPending = false }
}

function toggleUnattended() {
  if (armed.value && !enhancedSafety.value) {
    pendingDisarm.value = true
    armed.value = false
    void refreshSignal()
  } else {
    void command({ action: armed.value ? 'disarm' : 'arm' })
  }
}

async function remoteDisarm() {
  const target = disarmTarget.value
  if (!target || !canRemoteDisarm.value || remoteDisarming.value) return
  remoteDisarming.value = true
  try {
    await $fetch('/api/admin/playback/remote', { method: 'POST', body: { action: 'disarm', target: target.target }, timeout: 5000 })
    showToast(t(target.online === false ? 'remoteDisarmQueued' : 'remoteDisarmed'), 'success')
  } catch (error) {
    showToast(localize(error), 'error')
  } finally {
    remoteDisarming.value = false
    disarmTarget.value = null
    void loadPage(true)
  }
}

function cancelEmergencyHold() {
  cancelAnimationFrame(emergencyFrame)
  emergencyFrame = 0
  emergencyProgress.value = 0
}

function startEmergencyHold(event) {
  if (!canEmergencyStop.value || emergencyPending.value || emergencyFrame || event.repeat ||
      (event.type === 'pointerdown' && (!event.isPrimary || event.button !== 0))) return
  const startedAt = performance.now()
  const update = () => {
    const elapsedMs = performance.now() - startedAt
    emergencyProgress.value = Math.min(100, 100 * elapsedMs / EMERGENCY_HOLD_MS)
    if (elapsedMs < EMERGENCY_HOLD_MS) emergencyFrame = requestAnimationFrame(update)
    else {
      cancelEmergencyHold()
      void emergencyStop()
    }
  }
  emergencyFrame = requestAnimationFrame(update)
}

async function emergencyStop() {
  if (!canEmergencyStop.value || emergencyPending.value) return
  emergencyPending.value = true
  try {
    const { runId } = await $fetch('/api/admin/playback/remote', { method: 'POST', body: { action: 'emergency-stop' }, timeout: 5000 })
    if (runId) {
      emergencyStoppedRun = runId
      if (active.value?.id === runId) clearActive()
      if (interrupted.value?.id === runId) interrupted.value = null
    }
    showToast(t(runId ? 'emergencyIssued' : 'emergencyNothingPlaying'), 'warning')
  } catch (error) {
    showToast(localize(error), 'error')
  } finally {
    emergencyPending.value = false
    void loadPage(true)
  }
}

function handleVisibilityChange() {
  pageHidden.value = document.hidden
  if (pageHidden.value) {
    cancelEmergencyHold()
    if (armed.value || active.value) showToast(t('backgroundWarning'), 'warning')
  } else {
    tick()
    void refreshSignal()
  }
}

async function save() {
  if (!canConfigure.value || saving.value || !dirty.value) return
  saving.value = true
  const target = slotId.value
  try {
    await $fetch(`/api/admin/playback/${target}`, { method: 'PUT', body: policyPatch(), timeout: 5000 })
    if (disposed) return
    if (active.value || armed.value) await refreshSignal()
    await loadPage()
    showToast(t('saved'), 'success')
  } catch (err) { showToast(localize(err), 'error') }
  finally { saving.value = false }
}

async function togglePlayback() {
  if (playBlockedReason.value) return explainPlayback(playBlockedReason.value)
  if (!active.value) {
    const checkpoint = resumeHere.value ? interrupted.value : null
    media.prepare(entries.value.map(entry => entry.song))
    if (checkpoint) await command({ action: 'resume', run: checkpoint.id, lastEntryId: checkpoint.lastEntryId })
    else await command({ action: 'start', slotId: slotId.value })
  } else if (!closing.value && !audio.value.paused) audio.value.pause()
  else if (!closing.value) {
    const run = active.value.id
    const entryId = current.value?.id
    try { await audio.value.play() } catch (error) {
      if (active.value?.id !== run || current.value?.id !== entryId || error?.name === 'AbortError') return
      if (error?.name === 'NotAllowedError') showToast(t('autoplayBlocked'), 'warning')
      else await retryTrack()
    }
  }
}

function stop() {
  const run = active.value?.id
  if (!run || !canControl.value) return
  stoppingRun.value = run
  interrupted.value = null
  clearActive()
  void refreshSignal()
}

async function advance(result) {
  const run = active.value?.id
  const entry = current.value
  if (!run || !entry || ending || pendingAdvance || !canControl.value || (result === 'skipped' && closing.value)) return
  if (result === 'completed' && !audio.value?.ended) return
  if (!enhancedSafety.value) {
    advanceLocally(entry, result)
    return
  }
  pendingAdvance = { run, entry, result }
  advanceRequest.value = pendingAdvance
  setBuffering(false)
  media.reset()
  await flushAdvance()
}

function advanceLocally(entry, result) {
  const run = active.value
  const previous = continuityProgress.value
  const tracks = previous?.run === run.id ? previous.tracks : []
  continuityProgress.value = { run: run.id, tracks: [...tracks, { entryId: entry.id, result }] }
  outcomes.value.set(entry.id, result === 'completed' ? 'completed' : 'skipped')
  const next = !closing.value && run.entries[run.cursor + 1]
  if (result === 'skipped') showToast(t('skipToast', entry.song.title), 'info')
  if (result === 'failed') showToast(t(next ? 'sourceSkipped' : 'sourceEnded', entry.song.title), 'warning')
  if (next) {
    heardEntry = null
    active.value = { ...run, cursor: run.cursor + 1 }
    void loadTrack(next)
  } else {
    localEndedRun = run.id
    clearActive()
  }
  void refreshSignal()
}

async function flushAdvance() {
  const item = pendingAdvance
  if (!item || ending) return
  const { run, entry, result } = item
  ending = true
  try {
    const response = await command({ action: 'advance', run, entryId: entry.id, result }, true)
    if (!response) return
    pendingAdvance = null
    advanceRequest.value = null
    outcomes.value.set(entry.id, result === 'completed' ? (response.marked || entry.song.played ? 'marked' : 'completed') : 'skipped')
    if (result === 'skipped') showToast(t('skipToast', entry.song.title), 'info')
    if (result === 'failed') showToast(t(response.active ? 'sourceSkipped' : 'sourceEnded', entry.song.title), 'warning')
    void loadPage(true)
  } finally {
    ending = false
    // 下一首可能立即取链失败，须等上一首的切换请求结束后再开始加载。
    const next = current.value
    if (active.value?.id === run && next && next.id !== entry.id && !closing.value) {
      heardEntry = null
      void loadTrack(next)
    }
  }
}

async function changeQuality(value) {
  if (!canControl.value || !qualitySong.value || mediaLoading.value || !qualityOptions.value.some(option => option.value === value)) return
  if (!current.value) { media.saveQuality(qualityPlatform.value, value); return }
  const { id: run } = active.value
  const entry = current.value
  const result = await media.load(entry.song, value)
  if (active.value?.id !== run || current.value?.id !== entry.id) return
  if (result === 'quality-failed') showToast(t('qualityFailed'), 'error')
  if (result === 'failed') await retryTrack()
}

function mediaError() {
  if (!current.value || mediaLoading.value || !audio.value?.getAttribute('src')) return
  void retryTrack()
}

async function retryTrack() {
  const entry = current.value
  if (!entry || pendingAdvance) return
  if (closing.value) return advance('failed')
  const key = `${active.value.id}/${entry.id}`
  if (mediaRetryKey === key) return advance('failed')
  mediaRetryKey = key
  const position = audio.value?.currentTime ?? 0
  await loadTrack(entry, position)
}

function setBuffering(waiting) {
  buffering.value = waiting
  bufferingSince = waiting ? (bufferingSince ?? performance.now()) : null
  media.suspendPrefetch(waiting)
}

function tick() {
  if (clockMonitor) clockStatus.value = clockMonitor.status(performance.now())
  if (clock.value != null) clock.value = getSyncedTimestamp()
  if (enhancedSafety.value && (armed.value || active.value) && ((leaseDeadline && performance.now() >= leaseDeadline) ||
      (signalDeadline && performance.now() >= signalDeadline))) loseControl(true)
  if (active.value && active.value.id !== cutoffRun && closing.value && !ending && (active.value.stopAtEnd || !playing.value)) {
    cutoffRun = active.value.id
    if (!enhancedSafety.value) {
      localEndedRun = cutoffRun
      clearActive()
    } else {
      media.reset()
      setBuffering(false)
    }
    void refreshSignal()
  } else if (active.value && audio.value?.getAttribute('src') && bufferingSince !== null && performance.now() - bufferingSince >= BUFFERING_TIMEOUT_MS) {
    void retryTrack()
  }
}

function release() {
  cancelEmergencyHold()
  controlEpoch++
  if (device && (armed.value || active.value || pendingDisarm.value || stoppingRun.value || continuityProgress.value)) {
    void $fetch('/api/admin/playback/control', { method: 'POST', body: { device, action: 'release' }, keepalive: true }).catch(() => {})
  }
  clearActive()
  media.prepare([])
  armed.value = false
  pendingDisarm.value = false
  continuityProgress.value = null
  localEndedRun = null
  interrupted.value = null
  stoppingRun.value = null
}

watch(canControl, allowed => { if (!allowed) release() })
watch(canEmergencyStop, allowed => { if (!allowed) cancelEmergencyHold() })
watch([active, entries, planned], () => {
  const songs = active.value
    ? active.value.entries.slice(active.value.cursor + 1).map(entry => entry.song)
    : planned.value ? entries.value.map(entry => entry.song) : []
  media.prepare(songs, current.value?.song)
})

onMounted(async () => {
  // getRandomValues 也支持通过内网 HTTP 打开的播出设备。
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
  device = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  clockMonitor = createBroadcastClockMonitor(performance.now())
  pageHidden.value = document.hidden
  tickTimer = setInterval(tick, 200)
  syncTimer = setInterval(refreshSignal, BROADCAST_POLL_MS)
  pageTimer = setInterval(() => loadPage(true), 8000)
  window.addEventListener('pagehide', release)
  window.addEventListener('blur', cancelEmergencyHold)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  await refreshSignal()
  if (!disposed) await selectDate(today.value || getBeijingDateString(), true)
})

onBeforeUnmount(() => {
  disposed = true
  clearInterval(tickTimer); clearInterval(syncTimer); clearInterval(pageTimer)
  window.removeEventListener('pagehide', release)
  window.removeEventListener('blur', cancelEmergencyHold)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  release()
})
</script>

<style scoped>
.broadcast-panel { border: 1px solid var(--border-secondary); background: var(--bg-secondary-40); border-radius: var(--radius-2xl); padding: 15px 16px; box-shadow: var(--shadow-md); }
.section-heading h2, .transport-info h2 { font-size: 1.125rem; font-weight: 700; }
.broadcast-alert { border: 1px solid var(--warning-border); background: var(--warning-10); color: var(--color-warning); border-radius: var(--radius-xl); padding: 8px 12px; }
.clock-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(14rem, 20rem); align-items: center; gap: 16px; }
.safety-controls { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px 20px; }
.emergency-stop { position: relative; overflow: hidden; isolation: isolate; display: inline-flex; flex: none; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px; padding: 8px 14px; min-height: 38px; border-radius: 8px; background: #b91c1c; color: white; font-weight: 750; touch-action: none; user-select: none; }
.emergency-stop:disabled { opacity: .65; cursor: wait; }
.emergency-stop small { font-size: .7rem; font-weight: 550; }
.emergency-progress { position: absolute; inset: 0 auto 0 0; background: #7f1d1d; }
.server-clock { display: flex; align-items: center; min-height: 1.15em; color: var(--text-primary); font-size: clamp(2rem, 5vw, 3rem); font-weight: 750; line-height: 1.15; }
.clock-connection { font-size: 1rem; line-height: 1.4; }
.clock-date { min-height: 1rem; }
.duty-control { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.duty-head { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.duty-hint { text-align: right; }
.section-heading, .date-controls, .transport-buttons { display: flex; align-items: center; gap: 8px; }
.section-heading { justify-content: space-between; margin-bottom: 10px; }
.broadcast-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--border-secondary); background: var(--bg-tertiary); font-size: .8rem; font-weight: 650; }
.broadcast-button:hover:enabled { background: var(--bg-quaternary); }
.broadcast-button.primary, .date-card[aria-pressed='true'] { background: var(--primary-hover); color: white; }
.broadcast-button.primary:hover:enabled { background: var(--primary); }
.broadcast-button:disabled, .broadcast-button[aria-disabled='true'], .toggle:disabled { opacity: .5; cursor: default; }
.icon-button { width: 32px; padding: 0; flex: none; }
.date-strip { flex: 1; min-width: 0; display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
.date-strip::-webkit-scrollbar { display: none; }
.date-card { display: flex; flex-direction: column; align-items: center; justify-content: center; flex: 0 0 58px; height: 60px; padding: 3px; border: 1px solid var(--border-secondary); border-radius: 8px; background: var(--bg-tertiary); font-size: .7rem; }
.date-card strong { font-size: 1.05rem; }
.calendar-picker { flex: 0 0 8.2rem; }
.slot-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(10rem, 100%), 1fr)); gap: 8px; }
.slot-card { background: var(--bg-tertiary); border: 1px solid var(--border-secondary); border-radius: 10px; padding: 10px; text-align: left; }
.slot-card[aria-pressed='true'], .playlist li[aria-current='true'] { background: var(--primary-light); border-color: var(--primary-border); }
.mode { font-size: .95rem; font-weight: 800; color: var(--mode); border: 1px solid color-mix(in srgb, var(--mode) 55%, var(--border-secondary)); border-radius: 6px; background: color-mix(in srgb, var(--mode) 13%, var(--bg-secondary)); padding: 1px 6px; white-space: nowrap; }
.automatic { --mode: #ad1832; }
.manual { --mode: #1d4ed8; }
:global([data-theme='ClassicDark']) .automatic { --mode: #fda4af; }
:global([data-theme='ClassicDark']) .manual { --mode: #85b2ff; }
.transport { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'info actions' 'progress progress'; align-items: center; gap: 10px 12px; }
.transport-info { grid-area: info; }
.transport-progress { grid-area: progress; }
.transport-buttons { grid-area: actions; flex-wrap: wrap; justify-content: flex-end; }
.play-button { min-width: 135px; white-space: nowrap; }
.quality-select { width: 9rem; }
progress { display: block; width: 100%; height: 7px; accent-color: var(--primary); }
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding-top: 10px; margin-top: 12px; border-top: 1px solid var(--border-secondary); }
.stats div + div { border-left: 1px solid var(--border-secondary); padding-left: 10px; }
.stats dt, .preferences p { color: var(--text-tertiary); font-size: .75rem; }
.stats dd { font-weight: 700; }
.columns { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(235px, 1fr); align-items: start; gap: 14px; }
.playlist { list-style: none; margin: 0; padding: 0; max-height: min(56vh, 560px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.playlist li { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto minmax(38px, auto); align-items: center; gap: 8px; padding: 9px 4px; border-bottom: 1px solid var(--border-secondary); }
.playlist li:last-child { border-bottom: 0; }
.setting-row, .setting-stack { padding: 11px 0; border-bottom: 1px solid var(--border-secondary); }
.setting-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.setting-row label { font-weight: 650; }
.preferences p { margin-top: 4px; }
.toggle { appearance: none; flex: none; position: relative; width: 36px; height: 20px; border-radius: 999px; border: 1px solid var(--border-tertiary); background: var(--bg-quaternary); }
.toggle::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--text-secondary); }
.toggle:checked { background: var(--primary-hover); }
.toggle:checked::after { left: 18px; background: white; }
@media (max-width: 1024px) { .columns { grid-template-columns: 1fr; } }
@media (max-width: 900px) { .transport { grid-template-columns: 1fr; grid-template-areas: 'info' 'progress' 'actions'; } .transport-buttons { justify-content: flex-start; } }
@media (max-width: 850px) { .clock-row { grid-template-columns: 1fr; } .duty-control { align-items: flex-start; } .duty-head { justify-content: flex-start; } .duty-hint { text-align: left; } }
@media (max-width: 500px) {
  .calendar-picker { flex-basis: 6.5rem; } .date-controls { gap: 4px; } .date-card { flex-basis: 44px; }
  .stats { grid-template-columns: 1fr; gap: 0; }
  .stats div + div { border-left: 0; padding-left: 0; border-top: 1px solid var(--border-secondary); padding-top: 8px; margin-top: 8px; }
}
</style>
