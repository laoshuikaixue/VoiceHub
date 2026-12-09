<template>
  <div class="max-w-[1400px] mx-auto space-y-6 pb-20 px-2">
    <!-- 顶部标题与操作 -->
    <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
      <div>
        <h2 class="text-2xl font-black text-text-primary tracking-tight">{{ locale.title }}</h2>
        <p class="text-xs text-text-tertiary mt-1">{{ locale.desc }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          ref="addRoleButton"
          type="button"
          class="flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl bg-bg-secondary border border-border-secondary text-text-secondary hover:text-text-primary hover:bg-bg-tertiary transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          :disabled="!loaded || saving || !can('priv:role-template')"
          @click="openAddRole"
        >
          <Plus :size="14" />
          {{ locale.addRole }}
        </button>
        <button
          type="button"
          class="flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl bg-bg-secondary border border-border-secondary text-text-secondary hover:text-text-primary hover:bg-bg-tertiary transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          :disabled="!loaded || saving"
          @click="resetToDefault"
        >
          <RotateCcw :size="14" />
          {{ locale.resetDefault }}
        </button>
        <button
          class="flex items-center gap-2 px-5 py-2.5 bg-primary-hover hover:bg-primary text-text-primary text-xs font-black rounded-xl shadow-lg transition-all active:scale-95 disabled:opacity-50"
          :disabled="!loaded || saving || !dirty"
          @click="save"
        >
          <AppSpinner v-if="saving" :size="14" :border-width="2" color="white" />
          <Save v-else :size="14" />
          {{ saving ? locale.saving : locale.save }}
        </button>
      </div>
    </div>

    <div v-if="!loaded" class="py-20 flex justify-center">
      <AppSpinner :size="32" :label="locale.loading" />
    </div>

    <template v-else>
      <!-- 概览指标 -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          v-for="metric in metrics"
          :key="metric.label"
          class="bg-bg-secondary-30 border border-border-secondary rounded-2xl px-5 py-4"
        >
          <p class="text-[10px] font-bold text-text-disabled uppercase tracking-[0.16em]">
            {{ metric.label }}
          </p>
          <p class="text-2xl font-black text-text-primary mt-1.5">{{ metric.value }}</p>
        </div>
      </div>

      <div class="overflow-x-auto bg-bg-secondary rounded-2xl border border-border-tertiary">
        <table class="w-full text-left border-collapse min-w-[1080px]">
          <thead>
            <tr class="border-b border-border-secondary">
              <th class="px-4 py-3 text-[10px] font-black text-text-disabled uppercase tracking-wider">
                {{ locale.code }}
              </th>
              <th class="px-4 py-3 text-[10px] font-black text-text-disabled uppercase tracking-wider">
                {{ locale.description }}
              </th>
              <th class="px-2 py-3 text-[10px] font-black text-text-disabled uppercase tracking-wider text-right">
                {{ locale.holders }}
              </th>
              <th
                v-for="role in roles"
                :key="role"
                class="px-2 py-3 text-[10px] font-black text-text-disabled uppercase tracking-wider text-center"
              >
                <div>{{ roleLabel(role) }}</div>
                <div class="mt-0.5 font-bold normal-case tracking-normal text-text-tertiary">
                  {{ matrix.holdersByRole[role] || 0 }}
                  <span v-if="dirtyRoles.includes(role)" class="text-warning">·</span>
                </div>
              </th>
            </tr>
          </thead>

          <tbody v-for="group in matrix.groups" :key="group.domain">
            <tr class="bg-bg-tertiary-30">
              <td
                :colspan="3 + roles.length"
                class="px-4 py-2 text-[10px] font-black text-text-secondary uppercase tracking-[0.14em]"
              >
                {{ domainLabel(group.domain) }}
              </td>
            </tr>
            <tr
              v-for="code in group.codes"
              :key="code"
              class="border-b border-border-secondary-50 hover:bg-bg-tertiary-30 transition-colors"
            >
              <td class="px-4 py-2">
                <div class="flex items-center gap-2">
                  <span class="text-[11px] font-bold text-text-primary">{{ code }}</span>
                  <span
                    v-if="isProtected(code)"
                    class="px-1.5 py-0.5 rounded text-[9px] font-black bg-warning-10 text-warning"
                  >
                    {{ locale.protectedBadge }}
                  </span>
                  <span
                    v-if="differsFromDefault(code)"
                    class="w-1.5 h-1.5 rounded-full bg-primary"
                    :title="locale.changed"
                  />
                </div>
              </td>
              <td class="px-4 py-2 text-[11px] text-text-tertiary leading-relaxed">
                {{ codeDescription(code) }}
              </td>
              <td class="px-2 py-2 text-right">
                <button
                  type="button"
                  class="text-[11px] font-bold rounded-lg px-2 py-1 transition-colors"
                  :class="holderUsers(code).length
                    ? 'text-primary hover:bg-primary-10 cursor-pointer'
                    : 'text-text-tertiary cursor-default'"
                  :disabled="!holderUsers(code).length"
                  :aria-label="holderButtonLabel(code)"
                  @click="openHolderPopover(code, $event)"
                >
                  {{ holderUsers(code).length }}
                </button>
              </td>
              <td v-for="role in roles" :key="role" class="px-2 py-2 text-center">
                <label class="inline-flex items-center justify-center cursor-pointer">
                  <input
                    type="checkbox"
                    class="w-3.5 h-3.5 rounded border-border-secondary bg-bg-secondary cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    :checked="holds(role, code)"
                    :disabled="saving || !can(code)"
                    @change="toggle(role, code)"
                  >
                </label>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="text-[11px] text-text-tertiary">{{ locale.superAdminNote }}</p>
    </template>

    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-150 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-100 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="holderPopover"
          ref="holderPopoverEl"
          class="fixed z-[70] w-[320px] max-w-[calc(100vw-1rem)] max-h-[70vh] overflow-y-auto rounded-2xl border border-border-secondary bg-bg-secondary shadow-2xl"
          :style="{ top: `${holderPopover.top}px`, left: `${holderPopover.left}px` }"
          role="dialog"
          :aria-label="locale.holderPopoverTitle"
        >
          <div class="sticky top-0 flex items-start justify-between gap-3 px-4 py-3 border-b border-border-secondary-50 bg-bg-secondary">
            <div class="min-w-0">
              <p class="text-[11px] font-black text-text-primary break-all">{{ holderPopover.code }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">
                {{ codeDescription(holderPopover.code) }}
              </p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="px-2 py-0.5 rounded-full bg-primary-10 text-primary text-[10px] font-black">
                {{ holderPopover.users.length }}
              </span>
              <button
                type="button"
                class="p-1 rounded-lg text-text-tertiary hover:text-text-primary hover:bg-bg-tertiary transition-colors"
                :aria-label="common.close"
                @click="closeHolderPopover"
              >
                <X :size="14" />
              </button>
            </div>
          </div>

          <ul v-if="holderPopover.users.length" class="divide-y divide-border-secondary-50">
            <li
              v-for="user in holderPopover.users"
              :key="user.id"
              class="flex items-start gap-3 px-4 py-2.5"
            >
              <div class="w-7 h-7 shrink-0 rounded-full bg-bg-tertiary flex items-center justify-center text-[10px] font-black text-text-secondary">
                {{ holderInitial(user) }}
              </div>
              <div class="min-w-0 flex-1">
                <p class="text-[11px] font-bold text-text-primary break-all">{{ holderDisplayName(user) }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5 break-all">
                  @{{ user.username || user.id }} · {{ roleLabel(user.role) }}
                </p>
              </div>
            </li>
          </ul>
          <p v-else class="px-4 py-5 text-[11px] text-text-tertiary text-center">
            {{ locale.holderEmpty }}
          </p>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="opacity-0 scale-95"
        enter-to-class="opacity-100 scale-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="opacity-100 scale-100"
        leave-to-class="opacity-0 scale-95"
      >
        <div
          v-if="showAddRole"
          class="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-bg-primary-80 backdrop-blur-sm"
          @click.self="closeAddRole"
          @keydown.esc.stop.prevent="closeAddRole"
          @keydown.tab="trapRoleDialogFocus"
        >
          <form
            ref="roleDialog"
            class="w-full max-w-md rounded-2xl border border-border-secondary bg-bg-secondary shadow-2xl overflow-hidden"
            role="dialog"
            aria-modal="true"
            :aria-labelledby="roleDialogTitleId"
            @submit.prevent="addRole"
          >
            <div class="flex items-center justify-between gap-4 px-6 py-5 border-b border-border-secondary-50">
              <h3 :id="roleDialogTitleId" class="text-lg font-black text-text-primary">
                {{ locale.addRole }}
              </h3>
              <button
                type="button"
                class="flex items-center justify-center rounded-xl p-2 bg-bg-tertiary-50 hover:bg-bg-tertiary text-text-tertiary hover:text-text-primary transition-all"
                :aria-label="common.close"
                @click="closeAddRole"
              >
                <X :size="18" />
              </button>
            </div>
            <div class="px-6 py-5 space-y-2">
              <InputField
                ref="roleInput"
                v-model="newRoleKey"
                :label="locale.roleName"
                :placeholder="locale.roleKeyPlaceholder"
                :error="roleErrorKey ? locale[roleErrorKey] : ''"
                :aria-describedby="roleHintId"
                maxlength="32"
                autocomplete="off"
                autocapitalize="characters"
                :spellcheck="false"
                @update:model-value="roleErrorKey = ''"
              />
              <p :id="roleHintId" class="text-[11px] text-text-tertiary leading-relaxed">
                {{ locale.roleNameHint }}
              </p>
            </div>
            <div class="flex justify-end gap-2 px-6 py-4 border-t border-border-secondary-50">
              <button
                type="button"
                class="px-4 py-2.5 rounded-xl bg-bg-tertiary hover:bg-bg-quaternary text-text-secondary text-xs font-bold transition-all"
                @click="closeAddRole"
              >
                {{ common.cancel }}
              </button>
              <button
                type="submit"
                class="px-5 py-2.5 rounded-xl bg-primary-hover hover:bg-primary text-text-primary text-xs font-black transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                :disabled="!newRoleKey.trim() || saving || !can('priv:role-template')"
              >
                {{ common.confirm }}
              </button>
            </div>
          </form>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { Plus, RotateCcw, Save, X } from '@lucide/vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import InputField from '~/components/UI/Common/InputField.vue'
import { useToast } from '~/composables/useToast'
import { useLocale } from '~/utils/locale'
import { useLocaleText, useServerErrors } from '~/composables/useLocaleText'
import { hasPermission, isValidRoleKey, toggleExplicitPermission } from '~/utils/admin-permissions'
import { usePermissions } from '~/composables/usePermissions'
import { useAuth } from '~/composables/useAuth'

const { admin, common } = useLocale()
const locale = computed(() => admin.value?.permissionMatrix || {})
const { msg: getLocaleMessage } = useLocaleText(locale)
const { showToast } = useToast()
const { can } = usePermissions()
const { refreshUser } = useAuth()
const { localize: localizeServerError } = useServerErrors()

const roles = ref([])
const matrix = ref({
  roles: [],
  groups: [],
  templates: {},
  defaults: {},
  codeHolders: {},
  codeHolderUsers: {},
  holdersByRole: {},
  protectedCodes: [],
  customizedRoles: [],
  explicitGrantUsers: 0,
  holderTotal: 0
})
const saved = ref({})
const draft = ref({})
const loaded = ref(false)
const saving = ref(false)
const newRoleKey = ref('')
const showAddRole = ref(false)
const roleErrorKey = ref('')
const roleInput = ref(null)
const roleDialog = ref(null)
const addRoleButton = ref(null)
const roleDialogTitleId = useId()
const roleHintId = useId()
const holderPopover = ref(null)
const holderPopoverEl = ref(null)
let detachHolderListeners = () => {}

const roleLabels = computed(() => admin.value?.sidebar?.roles || {})

const roleLabel = (role) => roleLabels.value[role] || role

const domainLabel = (domain) =>
  locale.value?.domains?.[domain] || getLocaleMessage('domainFallback', domain)

const codeDescription = (code) => locale.value?.codeDescriptions?.[code] || ''

const holderUsers = (code) => matrix.value.codeHolderUsers?.[code] || []

const holderDisplayName = (user) => user.name?.trim() || user.username || `#${user.id}`

const holderInitial = (user) => holderDisplayName(user).slice(0, 1).toUpperCase()

const holderButtonLabel = (code) =>
  getLocaleMessage('holderButtonLabel', code, holderUsers(code).length)

const closeHolderPopover = () => {
  holderPopover.value = null
  detachHolderListeners()
  detachHolderListeners = () => {}
}

const openHolderPopover = (code, event) => {
  const users = holderUsers(code)
  if (!users.length) return
  detachHolderListeners()
  const width = 320
  const margin = 8
  const anchor = event.currentTarget
  const rect = anchor.getBoundingClientRect()
  const estimatedHeight = Math.min(users.length * 56 + 76, window.innerHeight * 0.7)
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))
  const top = rect.bottom + margin + estimatedHeight > window.innerHeight - margin
    ? Math.max(margin, rect.top - estimatedHeight - margin)
    : rect.bottom + margin
  holderPopover.value = { code, users, top, left }

  const onPointerDown = (e) => {
    if (holderPopoverEl.value?.contains(e.target) || e.target === anchor) return
    closeHolderPopover()
  }
  const onKeydown = (e) => {
    if (e.key === 'Escape') closeHolderPopover()
  }
  const onScroll = (e) => {
    if (e.target instanceof Node && holderPopoverEl.value?.contains(e.target)) return
    closeHolderPopover()
  }
  document.addEventListener('mousedown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', closeHolderPopover)
  detachHolderListeners = () => {
    document.removeEventListener('mousedown', onPointerDown)
    document.removeEventListener('keydown', onKeydown)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', closeHolderPopover)
  }
}

const isProtected = (code) => matrix.value.protectedCodes.includes(code)

const holds = (role, code) => hasPermission(draft.value[role] || [], code)

const differsFromDefault = (code) =>
  matrix.value.roles.some(
    (role) =>
      hasPermission(matrix.value.templates[role] || [], code) !==
      hasPermission(matrix.value.defaults[role] || [], code)
  )

const dirtyRoles = computed(() =>
  matrix.value.roles.filter(
    (role) => !Object.prototype.hasOwnProperty.call(saved.value, role) ||
      (draft.value[role] || []).join(',') !== (saved.value[role] || []).join(',')
  )
)
const dirty = computed(() => dirtyRoles.value.length > 0)

const openAddRole = async () => {
  if (!loaded.value || saving.value || !can('priv:role-template')) return
  newRoleKey.value = ''
  roleErrorKey.value = ''
  showAddRole.value = true
  await nextTick()
  roleInput.value?.focus()
}

const closeAddRole = async () => {
  showAddRole.value = false
  await nextTick()
  addRoleButton.value?.focus()
}

const trapRoleDialogFocus = (event) => {
  const controls = roleDialog.value?.querySelectorAll('button:not(:disabled), input:not(:disabled)')
  if (!controls?.length) return
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (event.shiftKey && event.target === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && event.target === last) {
    event.preventDefault()
    first.focus()
  }
}

const addRole = () => {
  if (!showAddRole.value || saving.value || !can('priv:role-template')) return
  const role = newRoleKey.value.trim().toUpperCase()
  if (!isValidRoleKey(role)) {
    roleErrorKey.value = 'invalidRoleKey'
    return
  }
  if (roles.value.includes(role)) {
    roleErrorKey.value = 'roleExists'
    return
  }
  roles.value = [...roles.value, role]
  matrix.value.roles = roles.value
  matrix.value.templates[role] = []
  matrix.value.defaults[role] = []
  draft.value[role] = []
  newRoleKey.value = ''
  closeAddRole()
}

const metrics = computed(() => [
  { label: locale.value.activeHolders, value: matrix.value.holderTotal },
  { label: locale.value.explicitGrantUsers, value: matrix.value.explicitGrantUsers },
  { label: locale.value.customizedRoles, value: matrix.value.customizedRoles.length },
  { label: locale.value.unsavedRoles, value: dirtyRoles.value.length }
])

const toggle = (role, code) => {
  if (!can(code)) return
  draft.value[role] = toggleExplicitPermission([], draft.value[role] || [], code)
}

const resetToDefault = () => {
  draft.value = Object.fromEntries(
    matrix.value.roles.map((role) => [role, [...(matrix.value.defaults[role] || [])]])
  )
  showToast(getLocaleMessage('resetHint'), 'info')
}

const applyMatrix = (payload) => {
  matrix.value = payload
  roles.value = payload.roles
  saved.value = Object.fromEntries(payload.roles.map((role) => [role, [...payload.templates[role]]]))
  draft.value = Object.fromEntries(payload.roles.map((role) => [role, [...payload.templates[role]]]))
  loaded.value = true
}

const reload = async () => {
  try {
    const res = await $fetch('/api/admin/permissions/matrix')
    applyMatrix(res.matrix)
  } catch (error) {
    showToast(localizeServerError(error, getLocaleMessage('loadFailed')), 'error')
  }
}

const save = async () => {
  saving.value = true
  try {
    const res = await $fetch('/api/admin/permissions/matrix', {
      method: 'PUT',
      body: { templates: draft.value }
    })
    applyMatrix(res.matrix)
    await refreshUser()
    showToast(getLocaleMessage('saved'), 'success')
  } catch (error) {
    showToast(localizeServerError(error, getLocaleMessage('saveFailed')), 'error')
    // 安全阀拒绝后回到服务端现状，避免界面停留在不可提交的草稿
    await reload()
  } finally {
    saving.value = false
  }
}

onMounted(reload)
onBeforeUnmount(closeHolderPopover)
</script>
