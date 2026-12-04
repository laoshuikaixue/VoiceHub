<template>
  <div class="max-w-[1400px] mx-auto space-y-8 pb-20 px-2">
    <!-- 页头：标题、说明与厂商文档 -->
    <div class="flex flex-col md:flex-row md:items-end justify-between gap-6">
      <div>
        <h2 class="text-2xl font-black text-text-primary tracking-tight flex items-center gap-3">
          <HardDrive :size="22" class="text-primary" />
          {{ locale.title }}
        </h2>
        <p class="text-xs text-text-tertiary mt-1">
          {{ locale.desc }}
        </p>
      </div>
      <a
        v-if="preset?.docsUrl"
        :href="preset.docsUrl"
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-2 px-4 py-2 bg-bg-tertiary border border-border-secondary hover:border-border-tertiary hover:bg-bg-quaternary text-text-secondary text-xs font-bold rounded-xl transition-all"
      >
        <ExternalLink :size="14" />
        {{ locale.docs }}
      </a>
    </div>

    <!-- 加载失败显示本地化错误；读取成功前不渲染表单 -->
    <div v-if="!loaded" class="flex flex-col items-center justify-center gap-3 py-24">
      <p v-if="loadError" role="alert" class="max-w-xl text-center text-xs text-error">
        {{ loadError }}
      </p>
      <AppSpinner v-else :size="24" :label="locale.loading" />
    </div>

    <div v-else class="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
      <!-- 存储配置表单 -->
      <fieldset
        :disabled="!canWrite"
        class="xl:col-span-8 bg-bg-secondary-30 border border-border-secondary rounded-[2rem] p-6 space-y-6"
      >
        <!-- 总开关 -->
        <div class="flex items-start justify-between gap-4">
          <div class="space-y-1">
            <h3 class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2">
              <Settings2 :size="16" class="text-primary" />
              {{ locale.enabled }}
            </h3>
            <p class="text-xs text-text-tertiary">
              {{ locale.enabledHint }}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            :aria-checked="form.storageEnabled"
            :aria-label="locale.enabled"
            class="relative w-10 h-5 rounded-full transition-colors shrink-0"
            :class="form.storageEnabled ? 'bg-primary-hover' : 'bg-bg-tertiary'"
            @click="form.storageEnabled = !form.storageEnabled"
          >
            <span
              class="absolute top-1 w-3 h-3 bg-bg-secondary rounded-full transition-all"
              :class="form.storageEnabled ? 'left-6' : 'left-1'"
            />
          </button>
        </div>

        <div class="space-y-6 border-t border-border-secondary pt-5">
          <!-- 连接：厂商、区域、端点与存储桶 -->
          <section class="space-y-4">
            <h4 :class="groupTitleClass">
              {{ locale.groupConnection }}
            </h4>

            <!-- 厂商与寻址方式 -->
            <div class="space-y-1.5">
              <span :class="labelClass">{{ locale.provider }}</span>
              <CustomSelect
                v-model="form.storageProvider"
                :options="providerOptions"
                :disabled="!canWrite"
                class="w-full"
              />
              <p :class="hintClass">
                {{ locale.providerHint }}
              </p>
              <p class="text-[10px] text-primary px-1">
                {{ addressingLabel }}
              </p>
            </div>

            <!-- 区域与 R2 账号 ID：按厂商必需的字段显示 -->
            <div v-if="showRegion || showAccountId" class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div v-if="showRegion" class="space-y-1.5">
                <span :class="labelClass">{{ locale.region }}</span>
                <CustomSelect
                  v-if="regionOptions.length"
                  v-model="form.storageRegion"
                  :options="regionOptions"
                  :disabled="!canWrite"
                  class="w-full"
                />
                <input
                  v-else
                  v-model.trim="form.storageRegion"
                  type="text"
                  :placeholder="locale.regionPlaceholder"
                  :class="inputClass"
                >
                <p :class="hintClass">
                  {{ locale.regionHint }}
                </p>
              </div>
              <div v-if="showAccountId" class="space-y-1.5">
                <span :class="labelClass">{{ locale.accountId }}</span>
                <input
                  v-model.trim="form.storageAccountId"
                  type="text"
                  autocomplete="off"
                  :placeholder="locale.accountIdPlaceholder"
                  :class="inputClass"
                >
              </div>
            </div>

            <!-- 端点地址：留空按厂商模板生成 -->
            <div class="space-y-1.5">
              <span :class="labelClass">{{ locale.endpoint }}</span>
              <input
                v-model.trim="form.storageEndpoint"
                type="text"
                autocomplete="off"
                :placeholder="endpointPlaceholder"
                :class="inputClass"
              >
              <p :class="hintClass">
                {{ locale.endpointHint }}
              </p>
            </div>

            <!-- 存储桶 -->
            <div class="space-y-1.5">
              <span :class="labelClass">{{ locale.bucket }}</span>
              <input
                v-model.trim="form.storageBucket"
                type="text"
                autocomplete="off"
                :placeholder="locale.bucketPlaceholder"
                :class="inputClass"
              >
            </div>
          </section>

          <!-- 凭据：SecretKey 只显示掩码提示，留空表示保留 -->
          <section class="space-y-4 border-t border-border-secondary pt-5">
            <h4 :class="groupTitleClass">
              {{ locale.groupCredentials }}
            </h4>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div class="space-y-1.5">
                <span :class="labelClass">{{ locale.accessKey }}</span>
                <input
                  v-model.trim="form.storageAccessKey"
                  type="text"
                  autocomplete="off"
                  :class="inputClass"
                >
              </div>
              <PasswordField
                v-model="secretKeyInput"
                variant="field"
                :label="locale.secretKey"
                :placeholder="secretConfigured ? locale.secretKeyPlaceholder : ''"
              />
            </div>
            <p :class="hintClass">
              {{ locale.secretKeyHint }}
            </p>
          </section>

          <!-- 访问方式：模式与公网访问地址 -->
          <section class="space-y-4 border-t border-border-secondary pt-5">
            <h4 :class="groupTitleClass">
              {{ locale.groupAccess }}
            </h4>
            <div class="space-y-1.5">
              <span :class="labelClass">{{ locale.accessMode }}</span>
              <CustomSelect
                v-model="form.storageAccessMode"
                :options="accessModeOptions"
                :disabled="!canWrite"
                class="w-full"
              />
              <p :class="hintClass">
                {{ locale.accessModeHint }}
              </p>
            </div>

            <!-- 公有模式的公网访问地址 -->
            <div v-if="form.storageAccessMode === 'public'" class="space-y-1.5">
              <span :class="labelClass">{{ locale.publicBaseUrl }}</span>
              <input
                v-model.trim="form.storagePublicBaseUrl"
                type="text"
                autocomplete="off"
                :placeholder="publicBaseUrlPlaceholder"
                :class="inputClass"
              >
              <p :class="hintClass">
                {{ locale.publicBaseUrlHint }}
              </p>
            </div>
          </section>

          <!-- 高级设置 -->
          <CollapsibleSection variant="card" :title="locale.advanced">
            <div class="space-y-4 pt-4">
              <div class="space-y-1.5">
                <span :class="labelClass">{{ locale.pathPrefix }}</span>
                <input
                  v-model.trim="form.storagePathPrefix"
                  type="text"
                  autocomplete="off"
                  :class="inputClass"
                >
                <p :class="hintClass">
                  {{ locale.pathPrefixHint }}
                </p>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="space-y-1.5">
                  <span :class="labelClass">{{ locale.maxFileSizeMb }}</span>
                  <input
                    v-model.number="form.storageMaxFileSizeMb"
                    type="number"
                    min="1"
                    max="5120"
                    :class="inputClass"
                  >
                </div>
                <div class="space-y-1.5">
                  <span :class="labelClass">{{ locale.allowedExtensions }}</span>
                  <input
                    v-model.trim="form.storageAllowedExtensions"
                    type="text"
                    autocomplete="off"
                    :class="inputClass"
                  >
                  <p :class="hintClass">
                    {{ locale.allowedExtensionsHint }}
                  </p>
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="space-y-1.5">
                  <span :class="labelClass">{{ locale.presignPutExpires }}</span>
                  <input
                    v-model.number="form.storagePresignPutExpiresSeconds"
                    type="number"
                    min="300"
                    max="3600"
                    :class="inputClass"
                  >
                </div>
                <div class="space-y-1.5">
                  <span :class="labelClass">{{ locale.signedUrlTtl }}</span>
                  <input
                    v-model.number="form.storageSignedUrlTtlSeconds"
                    type="number"
                    min="300"
                    max="604800"
                    :class="inputClass"
                  >
                </div>
              </div>
              <div class="flex items-start justify-between gap-4">
                <div class="space-y-1">
                  <span :class="labelClass">{{ locale.signedContentType }}</span>
                  <p :class="hintClass">
                    {{ locale.signedContentTypeHint }}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="form.storageSignedContentType"
                  :aria-label="locale.signedContentType"
                  class="relative w-10 h-5 rounded-full transition-colors shrink-0"
                  :class="form.storageSignedContentType ? 'bg-primary-hover' : 'bg-bg-tertiary'"
                  @click="form.storageSignedContentType = !form.storageSignedContentType"
                >
                  <span
                    class="absolute top-1 w-3 h-3 bg-bg-secondary rounded-full transition-all"
                    :class="form.storageSignedContentType ? 'left-6' : 'left-1'"
                  />
                </button>
              </div>
            </div>
          </CollapsibleSection>
        </div>

        <div class="flex justify-end border-t border-border-secondary pt-5">
          <button
            class="inline-flex items-center gap-2 px-6 py-2.5 bg-primary-hover hover:bg-primary text-text-primary text-xs font-black rounded-xl shadow-lg shadow-[var(--primary-glow)] transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="saving || !canWrite"
            @click="saveConfig"
          >
            <Save :size="14" />
            {{ saving ? locale.saving : locale.save }}
          </button>
        </div>
      </fieldset>

      <div class="xl:col-span-4 space-y-8">
        <!-- 一键自检 -->
        <section class="bg-bg-secondary-30 border border-border-secondary rounded-[2rem] p-6 space-y-5">
          <h3 class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2">
            <Zap :size="16" class="text-warning" />
            {{ locale.test }}
          </h3>
          <p class="text-xs text-text-tertiary">
            {{ locale.testHint }}
          </p>
          <!-- 留空 SecretKey 时服务端复用已保存密钥：目标字段须与已保存配置一致 -->
          <p v-if="secretConfigured && !secretKeyInput" class="text-[10px] text-warning leading-relaxed">
            {{ locale.testSecretReuseHint }}
          </p>
          <button
            type="button"
            class="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-bg-tertiary border border-border-secondary hover:border-border-tertiary hover:bg-bg-quaternary text-text-secondary text-xs font-bold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="testing || !canWrite"
            @click="runTest"
          >
            <AppSpinner v-if="testing" :size="14" />
            <Zap v-else :size="14" />
            {{ testing ? locale.loading : locale.test }}
          </button>
          <div v-if="testResult" class="space-y-3">
            <div
              class="flex items-center gap-2 text-xs font-black"
              :class="testResult.success ? 'text-success' : 'text-error'"
            >
              <CheckCircle v-if="testResult.success" :size="16" />
              <XCircle v-else :size="16" />
              {{ testResult.success ? locale.testPassed : locale.testFailed }}
            </div>
            <p v-if="testResult.error" class="text-[11px] text-error break-all">
              {{ testResult.error }}
            </p>
            <p v-if="testResult.degraded" class="text-[11px] text-warning break-all">
              {{ locale.testDegraded }}
            </p>
            <ul v-if="testResult.steps.length" class="space-y-2">
              <li
                v-for="step in testResult.steps"
                :key="step.id"
                class="flex items-start gap-2 p-2.5 rounded-xl border text-[11px]"
                :class="step.ok ? 'bg-success-10 border-success-20 text-success' : 'bg-error-10 border-error-20 text-error'"
              >
                <CheckCircle v-if="step.ok" :size="12" class="mt-0.5 shrink-0" />
                <XCircle v-else :size="12" class="mt-0.5 shrink-0" />
                <div class="min-w-0 space-y-0.5">
                  <p class="font-bold">
                    {{ locale.testSteps?.[step.id] || step.id }}
                  </p>
                  <p class="opacity-80 break-all">
                    {{ testStepDetail(step) }}
                  </p>
                </div>
              </li>
            </ul>
          </div>
        </section>

        <!-- 文件维护：清理任务状态与历史登记 -->
        <section class="bg-bg-secondary-30 border border-border-secondary rounded-[2rem] p-6 space-y-5">
          <h3 class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2">
            <Wrench :size="16" class="text-primary" />
            {{ locale.maintenance }}
          </h3>
          <p class="text-xs text-text-tertiary">
            {{ locale.maintenanceHint }}
          </p>
          <div class="flex flex-wrap gap-2">
            <button type="button" :class="actionClass" :disabled="maintenanceBusy" @click="runMaintenance('status')">
              <RefreshCw :size="13" /> {{ locale.cleanupRefresh }}
            </button>
            <button v-if="canWrite" type="button" :class="actionClass" :disabled="maintenanceBusy" @click="runMaintenance('cleanup')">
              <Trash2 :size="13" /> {{ locale.cleanupRun }}
            </button>
            <button v-if="canWrite" type="button" :class="actionClass" :disabled="maintenanceBusy" @click="runMaintenance('requeue')">
              <RotateCcw :size="13" /> {{ locale.cleanupRequeue }}
            </button>
            <button v-if="canWrite" type="button" :class="actionClass" :disabled="maintenanceBusy" @click="runMaintenance('backfill')">
              <History :size="13" /> {{ locale.backfill }}
            </button>
          </div>
          <div v-if="maintenanceBusy" class="flex items-center gap-2">
            <AppSpinner :size="14" />
            <span class="text-[10px] font-bold text-text-tertiary">{{ locale.loading }}</span>
          </div>
          <p v-if="maintenanceError" class="text-xs text-error break-all">
            {{ maintenanceError }}
          </p>
          <div v-if="cleanupStatus" class="space-y-3">
            <dl v-if="cleanupStatus.counts?.length" class="grid grid-cols-2 gap-2">
              <div
                v-for="item in cleanupStatus.counts"
                :key="item.status"
                class="rounded-xl border border-border-secondary bg-bg-tertiary px-3 py-2"
              >
                <dt class="text-[10px] text-text-tertiary">
                  {{ locale.cleanupStates?.[item.status] || item.status }}
                </dt>
                <dd class="text-sm font-black text-text-primary">
                  {{ item.count }}
                </dd>
              </div>
            </dl>
            <div v-if="cleanupStatus.recent?.length" class="space-y-2">
              <h4 :class="groupTitleClass">
                {{ locale.cleanupRecent }}
              </h4>
              <ul class="space-y-2">
                <li
                  v-for="job in cleanupStatus.recent"
                  :key="job.id"
                  class="rounded-xl border border-border-secondary px-3 py-2 space-y-1"
                >
                  <p class="text-[10px] font-bold text-text-secondary">
                    {{ locale.cleanupStates?.[job.status] || job.status }} · {{ formatLocale(locale.cleanupAttempts, '', job.attempts) }}
                  </p>
                  <p v-if="job.lastError" class="text-[10px] break-all" :class="job.status === 'held' ? 'text-text-tertiary' : 'text-error'">
                    {{ cleanupErrorText(job.lastError) }}
                  </p>
                </li>
              </ul>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { HardDrive, Settings2, Save, Zap, ExternalLink, CheckCircle, XCircle, Wrench, RefreshCw, RotateCcw, Trash2, History } from '@lucide/vue'
import CustomSelect from '~/components/UI/Common/CustomSelect.vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import PasswordField from '~/components/UI/Common/PasswordField.vue'
import CollapsibleSection from '~/components/UI/Common/CollapsibleSection.vue'
import { usePermissions } from '~/composables/usePermissions'
import { useToast } from '~/composables/useToast'
import { useLocale } from '~/utils/locale'
import { useLocaleText, useServerErrors } from '~/composables/useLocaleText'
import {
  STORAGE_PROVIDER_DISPLAY,
  getStorageProviderDisplay,
  previewStorageEndpoint,
  previewStoragePublicBaseUrl
} from '~/utils/storageProviders'

const { can } = usePermissions()
const { showToast } = useToast()
const { admin } = useLocale()
const { localize: localizeServerError } = useServerErrors()
const locale = computed(() => admin.value?.storageManager || {})
const { format: formatLocale } = useLocaleText(locale)

// 输入控件统一外观：占位与标签使用可读文字层级，避免灰底灰字
const inputClass = 'w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary-30 transition-colors'
const labelClass = 'block text-[10px] font-black text-text-secondary uppercase tracking-widest px-1'
const hintClass = 'text-[10px] text-text-tertiary px-1'
const groupTitleClass = 'text-[11px] font-black text-text-secondary uppercase tracking-widest'
const actionClass = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-bg-tertiary hover:bg-bg-quaternary border border-border-secondary text-text-secondary text-xs font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed'

const canWrite = computed(() => can('storage:write'))
const loaded = ref(false)
const loadError = ref('')
const saving = ref(false)
const testing = ref(false)
// 已保存密钥只用于判断“已配置”，不进入表单：避免把掩码回传覆盖真实密钥
const secretConfigured = ref(false)
const secretKeyInput = ref('')
const testResult = ref(null)
const maintenanceBusy = ref(false)
const maintenanceError = ref('')
const cleanupStatus = ref(null)
const runMaintenance = async operation => {
  if (!can('storage:read') || maintenanceBusy.value || (operation !== 'status' && !canWrite.value)) return
  maintenanceBusy.value = true
  maintenanceError.value = ''
  try {
    let result = null
    if (operation === 'cleanup') result = await $fetch('/api/admin/storage/cleanup/drain', { method: 'POST' })
    if (operation === 'requeue') await $fetch('/api/admin/storage/cleanup/requeue', { method: 'POST' })
    if (operation === 'backfill') await $fetch('/api/admin/storage/backfill', { method: 'POST' })
    cleanupStatus.value = await $fetch('/api/admin/storage/cleanup')
    if (result) showToast(formatLocale(locale.value.cleanupResult, '', result.completed || 0, result.failed || 0, result.held || 0), result.failed ? 'warning' : 'success')
    else if (operation !== 'status') showToast(locale.value.maintenanceDone, 'success')
  } catch (error) {
    maintenanceError.value = localizeServerError(error, locale.value.loadFailed)
  } finally { maintenanceBusy.value = false }
}

// 清理任务原因码本地化，未知码原样显示
const cleanupErrorText = (code) => {
  const value = String(code || '')
  const status = /^http_(\d+)$/.exec(value)?.[1]
  if (status) return formatLocale(locale.value.cleanupErrors?.http, '', status)
  return locale.value.cleanupErrors?.[value] || value
}

// 自检步骤正文按失败原因码本地化；成功步骤只显示「通过」，避免英文界面出现中文
const testStepDetail = (step) => {
  if (step.ok) return locale.value.testStepOk || ''
  const template = locale.value.testStepResults?.[step.code]
  if (!template) return step.message || ''
  const label = locale.value.testSteps?.[step.id] || step.id
  const params = step.code === 'httpFailure'
    ? [label, ...(step.params || [])]
    : step.code === 'networkFailure'
      ? [label, ...(step.params || [])]
      : [...(step.params || [])]
  return formatLocale(template, '', ...params)
}

const createDefaultForm = () => ({
  storageEnabled: false,
  storageProvider: 'custom-s3',
  storageAccessMode: 'public',
  storageAccountId: '',
  storageEndpoint: '',
  storageRegion: '',
  storageBucket: '',
  storageAccessKey: '',
  storagePublicBaseUrl: '',
  storagePathPrefix: 'songs',
  storageMaxFileSizeMb: 100,
  storageAllowedExtensions: 'mp3,m4a,flac,wav,ogg,aac',
  storagePresignPutExpiresSeconds: 900,
  storageSignedUrlTtlSeconds: 43200,
  storageSignedContentType: true
})
const form = ref(createDefaultForm())

const providerOptions = computed(() => STORAGE_PROVIDER_DISPLAY.map((provider) => ({
  value: provider.key,
  label: locale.value.providers?.[provider.key] || provider.key
})))
const preset = computed(() => getStorageProviderDisplay(form.value.storageProvider))
const addressingLabel = computed(() => (preset.value?.addressing === 'virtual'
  ? locale.value.addressingVirtual
  : locale.value.addressingPath) || '')
// R2 签名区域固定 auto，不展示区域；其它厂商按签名区域规则或必需字段显示
const showRegion = computed(() => Boolean(preset.value)
  && (preset.value.signingRegionRule === 'region' || preset.value.requiredFields.includes('region')))
const showAccountId = computed(() => Boolean(preset.value?.requiredFields.includes('accountId')))
const regionOptions = computed(() => (preset.value?.regions || []).map((region) => ({ value: region.id, label: region.label })))
const endpointPlaceholder = computed(() => previewStorageEndpoint(form.value.storageProvider, {
  region: form.value.storageRegion,
  accountId: form.value.storageAccountId
}) || locale.value.endpointPlaceholder || '')
const publicBaseUrlPlaceholder = computed(() => previewStoragePublicBaseUrl(form.value.storageProvider, {
  region: form.value.storageRegion,
  bucket: form.value.storageBucket
}) || locale.value.publicBaseUrlPlaceholder || '')
const accessModeOptions = computed(() => [
  { value: 'public', label: locale.value.publicMode || 'public' },
  { value: 'private', label: locale.value.privateMode || 'private' }
])

// 厂商必需字段映射到表单字段；密钥按“新输入或已配置”判断，避免误报缺失
const requiredFieldFormKeys = {
  accountId: 'storageAccountId',
  endpoint: 'storageEndpoint',
  region: 'storageRegion',
  bucket: 'storageBucket',
  accessKey: 'storageAccessKey',
  secretKey: 'storageSecretKey',
  publicBaseUrl: 'storagePublicBaseUrl'
}
const missingFields = computed(() => {
  const current = form.value
  const missing = []
  for (const field of preset.value?.requiredFields || []) {
    if (field === 'secretKey') {
      if (!secretKeyInput.value && !secretConfigured.value) missing.push(locale.value.secretKey)
      continue
    }
    const value = String(current[requiredFieldFormKeys[field]] ?? '').trim()
    if (!value) missing.push(locale.value[field])
  }
  // 公有模式必须能解析出公网访问地址：厂商有模板时可留空
  if (current.storageAccessMode === 'public'
    && !preset.value?.publicUrlTemplate
    && !String(current.storagePublicBaseUrl || '').trim()) {
    missing.push(locale.value.publicBaseUrl)
  }
  return missing
})

const toIntegerOr = (value, fallback) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}
const readText = (value) => String(value ?? '').trim()

// 保存只提交 16 个 storage* 字段；SecretKey 仅在新输入时提交
const buildSettingsBody = () => {
  const current = form.value
  const body = {
    storageEnabled: Boolean(current.storageEnabled),
    storageProvider: current.storageProvider,
    storageAccessMode: current.storageAccessMode === 'private' ? 'private' : 'public',
    storageAccountId: readText(current.storageAccountId),
    storageEndpoint: readText(current.storageEndpoint),
    storageRegion: readText(current.storageRegion),
    storageBucket: readText(current.storageBucket),
    storageAccessKey: readText(current.storageAccessKey),
    storagePublicBaseUrl: readText(current.storagePublicBaseUrl),
    storagePathPrefix: readText(current.storagePathPrefix),
    storageMaxFileSizeMb: toIntegerOr(current.storageMaxFileSizeMb, 100),
    storageAllowedExtensions: readText(current.storageAllowedExtensions),
    storagePresignPutExpiresSeconds: toIntegerOr(current.storagePresignPutExpiresSeconds, 900),
    storageSignedUrlTtlSeconds: toIntegerOr(current.storageSignedUrlTtlSeconds, 43200),
    storageSignedContentType: Boolean(current.storageSignedContentType)
  }
  if (secretKeyInput.value) body.storageSecretKey = secretKeyInput.value
  return body
}

// 自检端点接收配置字段（非 storage* 前缀），未保存也可直接测试
const buildTestBody = () => {
  const current = form.value
  const body = {
    provider: current.storageProvider,
    accessMode: current.storageAccessMode === 'private' ? 'private' : 'public',
    accountId: readText(current.storageAccountId),
    endpoint: readText(current.storageEndpoint),
    region: readText(current.storageRegion),
    bucket: readText(current.storageBucket),
    accessKey: readText(current.storageAccessKey),
    publicBaseUrl: readText(current.storagePublicBaseUrl),
    pathPrefix: readText(current.storagePathPrefix),
    signedContentType: Boolean(current.storageSignedContentType)
  }
  if (secretKeyInput.value) body.secretKey = secretKeyInput.value
  return body
}

const loadConfig = async () => {
  loadError.value = ''
  if (!can('storage:read')) {
    loadError.value = locale.value.noPermission || ''
    return
  }
  try {
    const response = await $fetch('/api/admin/system-settings/storage')
    form.value = {
      storageEnabled: response.storageEnabled === true,
      storageProvider: response.storageProvider || 'custom-s3',
      storageAccessMode: response.storageAccessMode === 'private' ? 'private' : 'public',
      storageAccountId: response.storageAccountId || '',
      storageEndpoint: response.storageEndpoint || '',
      storageRegion: response.storageRegion || '',
      storageBucket: response.storageBucket || '',
      storageAccessKey: response.storageAccessKey || '',
      storagePublicBaseUrl: response.storagePublicBaseUrl || '',
      storagePathPrefix: response.storagePathPrefix || 'songs',
      storageMaxFileSizeMb: toIntegerOr(response.storageMaxFileSizeMb, 100),
      storageAllowedExtensions: response.storageAllowedExtensions || '',
      storagePresignPutExpiresSeconds: toIntegerOr(response.storagePresignPutExpiresSeconds, 900),
      storageSignedUrlTtlSeconds: toIntegerOr(response.storageSignedUrlTtlSeconds, 43200),
      storageSignedContentType: response.storageSignedContentType !== false
    }
    secretConfigured.value = Boolean(response.storageSecretKey)
    secretKeyInput.value = ''
    loaded.value = true
  } catch (error) {
    loadError.value = localizeServerError(error, locale.value.loadFailed)
  }
}

const saveConfig = async () => {
  if (!canWrite.value) return
  // 未启用时允许保存空配置（仅关闭开关），启用后才要求厂商必需字段完整
  const missing = form.value.storageEnabled ? missingFields.value : []
  if (missing.length) {
    showToast(formatLocale(locale.value.configIncomplete, '', missing.join(' / ')), 'error')
    return
  }
  saving.value = true
  try {
    await $fetch('/api/admin/system-settings/storage', { method: 'POST', body: buildSettingsBody() })
    showToast(locale.value.saved, 'success')
    await loadConfig()
  } catch (error) {
    showToast(localizeServerError(error, locale.value.saveFailed), 'error')
  } finally {
    saving.value = false
  }
}

const runTest = async () => {
  if (!canWrite.value) return
  testing.value = true
  testResult.value = null
  const missing = missingFields.value
  if (missing.length) {
    testResult.value = {
      success: false,
      steps: [],
      error: formatLocale(locale.value.configIncomplete, '', missing.join(' / '))
    }
    testing.value = false
    return
  }
  try {
    const response = await $fetch('/api/admin/storage/test', { method: 'POST', body: buildTestBody() })
    testResult.value = {
      success: response?.success === true,
      degraded: response?.degraded === true,
      steps: Array.isArray(response?.steps) ? response.steps : [],
      error: ''
    }
    if (testResult.value.success) showToast(locale.value.testPassed, 'success')
  } catch (error) {
    testResult.value = {
      success: false,
      steps: [],
      error: localizeServerError(error, locale.value.testFailed)
    }
  } finally {
    testing.value = false
  }
}

onMounted(() => {
  loadConfig()
})
</script>
