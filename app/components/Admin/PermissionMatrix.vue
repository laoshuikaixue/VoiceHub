<template>
  <div class="max-w-[1400px] mx-auto space-y-6 pb-20 px-2">
    <!-- 顶部标题与操作 -->
    <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
      <div>
        <h2 class="text-2xl font-bold text-text-primary tracking-tight">{{ locale.title }}</h2>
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
          class="flex items-center gap-2 px-5 py-2.5 bg-primary-hover hover:bg-primary text-text-primary text-xs font-bold rounded-xl shadow-lg transition-all active:scale-95 disabled:opacity-50"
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
          <p class="text-xs font-bold text-text-disabled uppercase tracking-[0.16em]">
            {{ metric.label }}
          </p>
          <p class="text-2xl font-bold text-text-primary mt-1.5">{{ metric.value }}</p>
        </div>
      </div>

      <div class="overflow-x-auto bg-bg-secondary rounded-2xl border border-border-tertiary">
        <table class="w-full text-left border-collapse min-w-[900px]">
          <thead>
            <tr class="border-b border-border-secondary">
              <th class="px-4 py-3 text-xs font-bold text-text-disabled uppercase tracking-wider">
                {{ locale.code }}
              </th>
              <th class="px-2 py-3 text-xs font-bold text-text-disabled uppercase tracking-wider text-right">
                {{ locale.holders }}
              </th>
              <th
                v-for="role in roles"
                :key="role"
                class="px-2 py-3 text-xs font-bold text-text-disabled uppercase tracking-wider text-center"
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
                :colspan="2 + roles.length"
                class="px-4 py-2 text-xs font-bold text-text-secondary uppercase tracking-[0.14em]"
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
                  <span class="text-xs font-bold text-text-primary">{{ code }}</span>
                  <span
                    v-if="isProtected(code)"
                    class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-warning-10 text-warning"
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
              <td class="px-2 py-2 text-right text-xs font-bold text-text-tertiary">
                {{ matrix.codeHolders[code] || 0 }}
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

      <p class="text-xs text-text-tertiary">{{ locale.superAdminNote }}</p>
    </template>

    <AppModal
      :show="showAddRole"
      :title="locale.addRole"
      size="md"
      @close="closeAddRole"
    >
      <form id="role-form" class="space-y-2" @submit.prevent="addRole">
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
        <p :id="roleHintId" class="text-xs text-text-tertiary leading-relaxed">
          {{ locale.roleNameHint }}
        </p>
      </form>

      <template #footer>
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="px-4 py-2.5 rounded-xl bg-bg-tertiary hover:bg-bg-quaternary text-text-secondary text-xs font-bold transition-all"
            @click="closeAddRole"
          >
            {{ common.cancel }}
          </button>
          <button
            type="submit"
            form="role-form"
            class="px-5 py-2.5 rounded-xl bg-primary-hover hover:bg-primary text-text-primary text-xs font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="!newRoleKey.trim() || saving || !can('priv:role-template')"
          >
            {{ common.confirm }}
          </button>
        </div>
      </template>
    </AppModal>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, useId } from 'vue'
import { Plus, RotateCcw, Save } from '@lucide/vue'
import AppModal from '~/components/UI/Common/AppModal.vue'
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
const addRoleButton = ref(null)
const roleHintId = useId()

const roleLabels = computed(() => admin.value?.sidebar?.roles || {})

const roleLabel = (role) => roleLabels.value[role] || role

const domainLabel = (domain) =>
  locale.value?.domains?.[domain] || getLocaleMessage('domainFallback', domain)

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
</script>
