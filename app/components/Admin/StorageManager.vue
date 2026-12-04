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
            :aria-checked="form.songStorageEnabled"
            :aria-label="locale.enabled"
            class="relative w-10 h-5 rounded-full transition-colors shrink-0"
            :class="form.songStorageEnabled ? 'bg-primary-hover' : 'bg-bg-tertiary'"
            @click="form.songStorageEnabled = !form.songStorageEnabled"
          >
            <span
              class="absolute top-1 w-3 h-3 bg-bg-secondary rounded-full transition-all"
              :class="form.songStorageEnabled ? 'left-6' : 'left-1'"
            />
          </button>
        </div>

        <div class="space-y-5 border-t border-border-secondary pt-5">
          <!-- 厂商与寻址方式 -->
          <div class="space-y-1.5">
            <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.provider }}</span>
            <CustomSelect
              v-model="form.songStorageProvider"
              :options="providerOptions"
              :disabled="!canWrite"
              class="w-full"
            />
            <p class="text-[10px] text-text-tertiary px-1">
              {{ locale.providerHint }}
            </p>
            <p class="text-[10px] text-primary px-1">
              {{ addressingLabel }}
            </p>
          </div>

          <!-- 区域与 R2 账号 ID：按厂商必需的字段显示 -->
          <div v-if="showRegion || showAccountId" class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div v-if="showRegion" class="space-y-1.5">
              <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.region }}</span>
              <CustomSelect
                v-if="regionOptions.length"
                v-model="form.songStorageRegion"
                :options="regionOptions"
                :disabled="!canWrite"
                class="w-full"
              />
              <input
                v-else
                v-model.trim="form.songStorageRegion"
                type="text"
                :placeholder="locale.regionPlaceholder"
                class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
              >
              <p class="text-[10px] text-text-tertiary px-1">
                {{ locale.regionHint }}
              </p>
            </div>
            <div v-if="showAccountId" class="space-y-1.5">
              <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.accountId }}</span>
              <input
                v-model.trim="form.songStorageAccountId"
                type="text"
                autocomplete="off"
                :placeholder="locale.accountIdPlaceholder"
                class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
              >
            </div>
          </div>

          <!-- 端点地址：留空按厂商模板生成 -->
          <div class="space-y-1.5">
            <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.endpoint }}</span>
            <input
              v-model.trim="form.songStorageEndpoint"
              type="text"
              autocomplete="off"
              :placeholder="endpointPlaceholder"
              class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
            >
            <p class="text-[10px] text-text-tertiary px-1">
              {{ locale.endpointHint }}
            </p>
          </div>

          <!-- 存储桶 -->
          <div class="space-y-1.5">
            <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.bucket }}</span>
            <input
              v-model.trim="form.songStorageBucket"
              type="text"
              autocomplete="off"
              :placeholder="locale.bucketPlaceholder"
              class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
            >
          </div>

          <!-- 凭据：SecretKey 只显示掩码提示，留空表示保留 -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div class="space-y-1.5">
              <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.accessKey }}</span>
              <input
                v-model.trim="form.songStorageAccessKey"
                type="text"
                autocomplete="off"
                class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
              >
            </div>
            <div class="space-y-1.5">
              <PasswordField
                v-model="secretKeyInput"
                :label="locale.secretKey"
                :placeholder="secretConfigured ? locale.secretKeyPlaceholder : ''"
              />
              <p class="text-[10px] text-text-tertiary px-1">
                {{ locale.secretKeyHint }}
              </p>
            </div>
          </div>

          <!-- 访问模式 -->
          <div class="space-y-1.5">
            <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.accessMode }}</span>
            <CustomSelect
              v-model="form.songStorageAccessMode"
              :options="accessModeOptions"
              :disabled="!canWrite"
              class="w-full"
            />
            <p class="text-[10px] text-text-tertiary px-1">
              {{ locale.accessModeHint }}
            </p>
          </div>

          <!-- 公有模式的公网访问地址 -->
          <div v-if="form.songStorageAccessMode === 'public'" class="space-y-1.5">
            <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.publicBaseUrl }}</span>
            <input
              v-model.trim="form.songStoragePublicBaseUrl"
              type="text"
              autocomplete="off"
              :placeholder="publicBaseUrlPlaceholder"
              class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
            >
            <p class="text-[10px] text-text-tertiary px-1">
              {{ locale.publicBaseUrlHint }}
            </p>
          </div>

          <!-- 高级设置 -->
          <CollapsibleSection :title="locale.advanced">
            <div class="space-y-4 pt-4">
              <div class="space-y-1.5">
                <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.pathPrefix }}</span>
                <input
                  v-model.trim="form.songStoragePathPrefix"
                  type="text"
                  autocomplete="off"
                  class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
                >
                <p class="text-[10px] text-text-tertiary px-1">
                  {{ locale.pathPrefixHint }}
                </p>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="space-y-1.5">
                  <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.maxFileSizeMb }}</span>
                  <input
                    v-model.number="form.songStorageMaxFileSizeMb"
                    type="number"
                    min="1"
                    max="5120"
                    class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
                  >
                </div>
                <div class="space-y-1.5">
                  <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.allowedExtensions }}</span>
                  <input
                    v-model.trim="form.songStorageAllowedExtensions"
                    type="text"
                    autocomplete="off"
                    class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
                  >
                  <p class="text-[10px] text-text-tertiary px-1">
                    {{ locale.allowedExtensionsHint }}
                  </p>
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="space-y-1.5">
                  <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.presignPutExpires }}</span>
                  <input
                    v-model.number="form.songStoragePresignPutExpiresSeconds"
                    type="number"
                    min="300"
                    max="3600"
                    class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
                  >
                </div>
                <div class="space-y-1.5">
                  <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.signedUrlTtl }}</span>
                  <input
                    v-model.number="form.songStorageSignedUrlTtlSeconds"
                    type="number"
                    min="300"
                    max="604800"
                    class="w-full bg-bg-tertiary border border-border-secondary rounded-xl px-4 py-2.5 text-xs text-text-primary placeholder-text-disabled focus:outline-none focus:border-border-tertiary"
                  >
                </div>
              </div>
              <div class="flex items-start justify-between gap-4">
                <div class="space-y-1">
                  <span class="block text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.signedContentType }}</span>
                  <p class="text-[10px] text-text-tertiary px-1">
                    {{ locale.signedContentTypeHint }}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="form.songStorageSignedContentType"
                  :aria-label="locale.signedContentType"
                  class="relative w-10 h-5 rounded-full transition-colors shrink-0"
                  :class="form.songStorageSignedContentType ? 'bg-primary-hover' : 'bg-bg-tertiary'"
                  @click="form.songStorageSignedContentType = !form.songStorageSignedContentType"
                >
                  <span
                    class="absolute top-1 w-3 h-3 bg-bg-secondary rounded-full transition-all"
                    :class="form.songStorageSignedContentType ? 'left-6' : 'left-1'"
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

      <!-- 一键自检 -->
      <section class="xl:col-span-4 bg-bg-secondary-30 border border-border-secondary rounded-[2rem] p-6 space-y-5">
        <h3 class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2">
          <Zap :size="16" class="text-warning" />
          {{ locale.test }}
        </h3>
        <p class="text-xs text-text-tertiary">
          {{ locale.testHint }}
        </p>
        <!-- 留空 SecretKey 时服务端复用已保存密钥：目标字段须与已保存配置一致 -->
        <p v-if="secretConfigured && !secretKeyInput" class="text-[10px] text-warning leading-relaxed">
          {{ locale.secretKeyPlaceholder }}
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
        <div class="space-y-3 border-t border-border-secondary pt-4">
          <h3 class="text-sm font-bold text-text-primary">{{ locale.maintenance }}</h3>
          <p class="text-xs text-text-tertiary">{{ locale.maintenanceHint }}</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="px-3 py-2 rounded-lg bg-bg-tertiary hover:bg-bg-quaternary text-xs" :disabled="maintenanceBusy" @click="runMaintenance('status')">{{ locale.cleanupRefresh }}</button>
            <button v-if="canWrite" type="button" class="px-3 py-2 rounded-lg bg-bg-tertiary hover:bg-bg-quaternary text-xs" :disabled="maintenanceBusy" @click="runMaintenance('cleanup')">{{ locale.cleanupRun }}</button>
            <button v-if="canWrite" type="button" class="px-3 py-2 rounded-lg bg-bg-tertiary hover:bg-bg-quaternary text-xs" :disabled="maintenanceBusy" @click="runMaintenance('backfill')">{{ locale.backfill }}</button>
          </div>
          <AppSpinner v-if="maintenanceBusy" :size="16" />
          <p v-if="maintenanceError" class="text-xs text-error">{{ maintenanceError }}</p>
          <ul v-if="cleanupStatus" class="text-xs text-text-secondary space-y-1">
            <li v-for="item in cleanupStatus.counts" :key="item.status">{{ locale.cleanupStates?.[item.status] }}: {{ item.count }}</li>
          </ul>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { HardDrive, Settings2, Save, Zap, ExternalLink, CheckCircle, XCircle } from '@lucide/vue'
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
    if (operation === 'cleanup') await $fetch('/api/admin/storage/cleanup/drain', { method: 'POST' })
    if (operation === 'backfill') await $fetch('/api/admin/storage/backfill', { method: 'POST' })
    cleanupStatus.value = await $fetch('/api/admin/storage/cleanup')
    if (operation !== 'status') showToast(locale.value.maintenanceDone, 'success')
  } catch (error) {
    maintenanceError.value = localizeServerError(error, locale.value.loadFailed)
  } finally { maintenanceBusy.value = false }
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
  songStorageEnabled: false,
  songStorageProvider: 'custom-s3',
  songStorageAccessMode: 'public',
  songStorageAccountId: '',
  songStorageEndpoint: '',
  songStorageRegion: '',
  songStorageBucket: '',
  songStorageAccessKey: '',
  songStoragePublicBaseUrl: '',
  songStoragePathPrefix: 'songs',
  songStorageMaxFileSizeMb: 100,
  songStorageAllowedExtensions: 'mp3,m4a,flac,wav,ogg,aac',
  songStoragePresignPutExpiresSeconds: 900,
  songStorageSignedUrlTtlSeconds: 43200,
  songStorageSignedContentType: true
})
const form = ref(createDefaultForm())

const providerOptions = computed(() => STORAGE_PROVIDER_DISPLAY.map((provider) => ({
  value: provider.key,
  label: locale.value.providers?.[provider.key] || provider.key
})))
const preset = computed(() => getStorageProviderDisplay(form.value.songStorageProvider))
const addressingLabel = computed(() => (preset.value?.addressing === 'virtual'
  ? locale.value.addressingVirtual
  : locale.value.addressingPath) || '')
// R2 签名区域固定 auto，不展示区域；其它厂商按签名区域规则或必需字段显示
const showRegion = computed(() => Boolean(preset.value)
  && (preset.value.signingRegionRule === 'region' || preset.value.requiredFields.includes('region')))
const showAccountId = computed(() => Boolean(preset.value?.requiredFields.includes('accountId')))
const regionOptions = computed(() => (preset.value?.regions || []).map((region) => ({ value: region.id, label: region.label })))
const endpointPlaceholder = computed(() => previewStorageEndpoint(form.value.songStorageProvider, {
  region: form.value.songStorageRegion,
  accountId: form.value.songStorageAccountId
}) || locale.value.endpointPlaceholder || '')
const publicBaseUrlPlaceholder = computed(() => previewStoragePublicBaseUrl(form.value.songStorageProvider, {
  region: form.value.songStorageRegion,
  bucket: form.value.songStorageBucket
}) || locale.value.publicBaseUrlPlaceholder || '')
const accessModeOptions = computed(() => [
  { value: 'public', label: locale.value.publicMode || 'public' },
  { value: 'private', label: locale.value.privateMode || 'private' }
])

// 厂商必需字段映射到表单字段；密钥按“新输入或已配置”判断，避免误报缺失
const requiredFieldFormKeys = {
  accountId: 'songStorageAccountId',
  endpoint: 'songStorageEndpoint',
  region: 'songStorageRegion',
  bucket: 'songStorageBucket',
  accessKey: 'songStorageAccessKey',
  secretKey: 'songStorageSecretKey',
  publicBaseUrl: 'songStoragePublicBaseUrl'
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
  if (current.songStorageAccessMode === 'public'
    && !preset.value?.publicUrlTemplate
    && !String(current.songStoragePublicBaseUrl || '').trim()) {
    missing.push(locale.value.publicBaseUrl)
  }
  return missing
})

const toIntegerOr = (value, fallback) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}
const readText = (value) => String(value ?? '').trim()

// 保存只提交 16 个 songStorage* 字段；SecretKey 仅在新输入时提交
const buildSettingsBody = () => {
  const current = form.value
  const body = {
    songStorageEnabled: Boolean(current.songStorageEnabled),
    songStorageProvider: current.songStorageProvider,
    songStorageAccessMode: current.songStorageAccessMode === 'private' ? 'private' : 'public',
    songStorageAccountId: readText(current.songStorageAccountId),
    songStorageEndpoint: readText(current.songStorageEndpoint),
    songStorageRegion: readText(current.songStorageRegion),
    songStorageBucket: readText(current.songStorageBucket),
    songStorageAccessKey: readText(current.songStorageAccessKey),
    songStoragePublicBaseUrl: readText(current.songStoragePublicBaseUrl),
    songStoragePathPrefix: readText(current.songStoragePathPrefix),
    songStorageMaxFileSizeMb: toIntegerOr(current.songStorageMaxFileSizeMb, 100),
    songStorageAllowedExtensions: readText(current.songStorageAllowedExtensions),
    songStoragePresignPutExpiresSeconds: toIntegerOr(current.songStoragePresignPutExpiresSeconds, 900),
    songStorageSignedUrlTtlSeconds: toIntegerOr(current.songStorageSignedUrlTtlSeconds, 43200),
    songStorageSignedContentType: Boolean(current.songStorageSignedContentType)
  }
  if (secretKeyInput.value) body.songStorageSecretKey = secretKeyInput.value
  return body
}

// 自检端点接收配置字段（非 songStorage* 前缀），未保存也可直接测试
const buildTestBody = () => {
  const current = form.value
  const body = {
    provider: current.songStorageProvider,
    accessMode: current.songStorageAccessMode === 'private' ? 'private' : 'public',
    accountId: readText(current.songStorageAccountId),
    endpoint: readText(current.songStorageEndpoint),
    region: readText(current.songStorageRegion),
    bucket: readText(current.songStorageBucket),
    accessKey: readText(current.songStorageAccessKey),
    publicBaseUrl: readText(current.songStoragePublicBaseUrl),
    pathPrefix: readText(current.songStoragePathPrefix),
    signedContentType: Boolean(current.songStorageSignedContentType)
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
      songStorageEnabled: response.songStorageEnabled === true,
      songStorageProvider: response.songStorageProvider || 'custom-s3',
      songStorageAccessMode: response.songStorageAccessMode === 'private' ? 'private' : 'public',
      songStorageAccountId: response.songStorageAccountId || '',
      songStorageEndpoint: response.songStorageEndpoint || '',
      songStorageRegion: response.songStorageRegion || '',
      songStorageBucket: response.songStorageBucket || '',
      songStorageAccessKey: response.songStorageAccessKey || '',
      songStoragePublicBaseUrl: response.songStoragePublicBaseUrl || '',
      songStoragePathPrefix: response.songStoragePathPrefix || 'songs',
      songStorageMaxFileSizeMb: toIntegerOr(response.songStorageMaxFileSizeMb, 100),
      songStorageAllowedExtensions: response.songStorageAllowedExtensions || '',
      songStoragePresignPutExpiresSeconds: toIntegerOr(response.songStoragePresignPutExpiresSeconds, 900),
      songStorageSignedUrlTtlSeconds: toIntegerOr(response.songStorageSignedUrlTtlSeconds, 43200),
      songStorageSignedContentType: response.songStorageSignedContentType !== false
    }
    secretConfigured.value = Boolean(response.songStorageSecretKey)
    secretKeyInput.value = ''
    loaded.value = true
  } catch (error) {
    loadError.value = localizeServerError(error, locale.value.loadFailed)
  }
}

const saveConfig = async () => {
  if (!canWrite.value) return
  // 未启用时允许保存空配置（仅关闭开关），启用后才要求厂商必需字段完整
  const missing = form.value.songStorageEnabled ? missingFields.value : []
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
