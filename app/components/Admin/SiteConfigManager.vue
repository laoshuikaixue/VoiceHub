<template>
  <div class="max-w-[1200px] mx-auto space-y-6 pb-24 px-2">
    <!-- 顶部标题栏 -->
    <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
      <div>
        <h2 class="text-2xl font-black text-text-primary tracking-tight">{{ locale.pageTitle }}</h2>
        <p class="text-xs text-text-tertiary mt-1 font-medium">
          {{ locale.pageDescription }}
        </p>
      </div>
      <div class="flex gap-3">
        <button
          :disabled="loading || saving || uploadingImage"
          class="flex items-center gap-2 px-5 py-2 bg-bg-secondary border border-border-secondary hover:border-border-tertiary text-text-tertiary text-xs font-bold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          @click="resetForm"
        >
          <RotateCcw :size="14" /> {{ locale.reset }}
        </button>
        <button
          :disabled="loading || saving || uploadingImage || !configLoaded || !can('system-settings:write')"
          class="flex items-center gap-2 px-8 py-2 bg-primary-hover hover:bg-primary text-text-primary text-xs font-black rounded-xl shadow-lg shadow-[var(--primary-glow)] transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
          @click="saveConfig"
        >
          <template v-if="saving">
            <AppSpinner :size="14" color="white" />
            {{ locale.saving }}
          </template>
          <template v-else-if="saveSuccess"> <CheckCircle2 :size="14" /> {{ locale.saved }} </template>
          <template v-else> <Save :size="14" /> {{ locale.saveConfig }} </template>
        </button>
      </div>
    </div>

    <div v-if="loading" class="flex flex-col items-center justify-center py-20">
      <AppSpinner :size="32" class="mb-4" />
      <p class="text-text-tertiary text-sm">{{ locale.loading }}</p>
    </div>

    <fieldset v-else :disabled="!can('system-settings:write') || !configLoaded" class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <!-- 基础信息 -->
      <section v-if="canManageSensitiveSettings" :class="cardClass">
        <h3
          class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-border-secondary pb-4"
        >
          <Globe :size="16" class="text-primary" /> {{ locale.basicInfo }}
        </h3>
        <div class="space-y-4">
          <div>
            <label :class="labelClass">{{ locale.siteTitle }}</label>
            <input
              v-model="formData.siteTitle"
              type="text"
              :placeholder="locale.siteTitlePlaceholder"
              :class="inputClass"
            />
          </div>
          <div v-if="canManageOrganizationLabels" class="space-y-2">
            <p :class="labelClass">{{ locale.organizationLabel }}</p>
            <label for="organization-label-zh" class="block text-xs text-text-secondary">{{ locale.organizationLabelZh }}</label>
            <input id="organization-label-zh" v-model="formData.organizationLabelZh" type="text"
              :class="inputClass" :maxlength="ORGANIZATION_LABEL_MAX_LENGTH" :placeholder="defaultOrganizationLabels.zh" />
            <label for="organization-label-en" class="block text-xs text-text-secondary">{{ locale.organizationLabelEn }}</label>
            <input id="organization-label-en" v-model="formData.organizationLabelEn" type="text"
              :class="inputClass" :maxlength="ORGANIZATION_LABEL_MAX_LENGTH" :placeholder="defaultOrganizationLabels.en" />
            <p class="text-xs text-text-tertiary">{{ locale.organizationLabelHint }}</p>
          </div>
          <div>
            <label :class="labelClass">{{ locale.icpNumber }}</label>
            <input
              v-model="formData.icpNumber"
              type="text"
              :placeholder="locale.icpPlaceholder"
              :class="inputClass"
            />
          </div>
          <div>
            <label :class="labelClass">{{ locale.gonganNumber }}</label>
            <input
              v-model="formData.gonganNumber"
              type="text"
              :placeholder="locale.gonganPlaceholder"
              :class="inputClass"
            />
          </div>
          <div class="pt-2">
            <div
              class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl"
            >
              <div>
                <p class="text-xs font-bold text-text-primary">{{ locale.showBeianIcon }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.showBeianIconDesc }}</p>
              </div>
              <input
                v-model="formData.showBeianIcon"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>
          </div>
          <div>
            <label :class="labelClass">{{ locale.siteDescription }}</label>
            <textarea
              v-model="formData.siteDescription"
              :rows="3"
              :placeholder="locale.siteDescriptionPlaceholder"
              :class="[inputClass, 'resize-none']"
            />
          </div>
          <div class="pt-2">
            <div
              class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl"
            >
              <div>
                <p class="text-xs font-bold text-text-primary">{{ locale.statisticsCodeEnabled }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.statisticsCodeEnabledDesc }}</p>
              </div>
              <input
                v-model="formData.statisticsCodeEnabled"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>
          </div>
          <div>
            <label :class="labelClass">{{ locale.statisticsCode }}</label>
            <textarea
              v-model="formData.statisticsCode"
              :rows="5"
              :placeholder="locale.statisticsCodePlaceholder"
              :class="[inputClass, 'font-mono text-xs resize-y']"
              :disabled="!formData.statisticsCodeEnabled"
            />
            <p class="text-[10px] text-text-tertiary mt-1 leading-relaxed">{{ locale.statisticsCodeHint }}</p>
          </div>
        </div>
      </section>

      <!-- 视觉识别 -->
      <section v-if="canManageSensitiveSettings" :class="cardClass">
        <h3
          class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-border-secondary pb-4"
        >
          <ImageIcon :size="16" class="text-info" /> {{ locale.visualIdentity }}
        </h3>
        <div class="space-y-4">
          <div>
            <label :class="labelClass">{{ locale.siteLogoUrl }}</label>
            <ImageUploadInput
              v-model="formData.siteLogoUrl"
              :upload-enabled="imageStorageEnabled"
              :disabled="loading || saving || !configLoaded || !can('system-settings:write')"
              :placeholder="locale.siteLogoPlaceholder"
              :input-class="inputClass"
              @busy-change="imageUploadStates.siteLogoUrl = $event"
            />
          </div>
          <div>
            <label :class="labelClass">{{ locale.schoolLogoHome }}</label>
            <ImageUploadInput
              v-model="formData.schoolLogoHomeDarkUrl"
              :upload-enabled="imageStorageEnabled"
              :disabled="loading || saving || !configLoaded || !can('system-settings:write')"
              :placeholder="locale.schoolLogoHomePlaceholder"
              :input-class="inputClass"
              @busy-change="imageUploadStates.schoolLogoHomeDarkUrl = $event"
            />
          </div>
          <div>
            <label :class="labelClass">{{ locale.schoolLogoHomeLight }}</label>
            <ImageUploadInput
              v-model="formData.schoolLogoHomeLightUrl"
              :upload-enabled="imageStorageEnabled"
              :placeholder="locale.schoolLogoHomeLightPlaceholder"
              :input-class="[inputClass, 'disabled:cursor-not-allowed disabled:opacity-50']"
              :disabled="loading || saving || !configLoaded || !can('system-settings:write') || !String(formData.schoolLogoHomeDarkUrl || '').trim()"
              @busy-change="imageUploadStates.schoolLogoHomeLightUrl = $event"
            />
          </div>
          <div>
            <label :class="labelClass">{{ locale.schoolLogoPrint }}</label>
            <ImageUploadInput
              v-model="formData.schoolLogoPrintUrl"
              :upload-enabled="imageStorageEnabled"
              :disabled="loading || saving || !configLoaded || !can('system-settings:write')"
              :placeholder="locale.schoolLogoPrintPlaceholder"
              :input-class="inputClass"
              @busy-change="imageUploadStates.schoolLogoPrintUrl = $event"
            />
          </div>
        </div>
      </section>

      <!-- 主题设置 -->
      <section v-if="canManageSensitiveSettings" :class="cardClass">
        <h3 class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-border-secondary pb-4">
          <Palette :size="16" class="text-primary" /> {{ locale.themeSettings }}
        </h3>
        <div class="space-y-3">
          <p class="text-[10px] text-text-tertiary">{{ locale.themeSettingsDesc }}</p>
          <div
            v-for="option in themeOptions"
            :key="option.value"
            class="flex items-center gap-3 rounded-xl border border-border-secondary bg-bg-primary-50 p-3"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-xs font-bold text-text-primary">{{ option.label }}</p>
              <p v-if="option.value === 'System'" class="mt-0.5 text-[10px] text-text-tertiary">
                {{ locale.systemThemeHint }}
              </p>
            </div>
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors"
              :class="formData.defaultTheme === option.value
                ? 'border-warning bg-warning-10 text-warning'
                : 'border-border-secondary text-text-disabled hover:border-warning-30 hover:text-warning'"
              :aria-label="locale.setDefaultTheme"
              :aria-pressed="formData.defaultTheme === option.value"
              @click="setDefaultTheme(option.value)"
            >
              <Star :size="15" :fill="formData.defaultTheme === option.value ? 'currentColor' : 'none'" />
            </button>
            <button
              type="button"
              class="relative h-6 w-12 shrink-0 rounded-full transition-colors"
              :class="themeToggleClass(option.value)"
              :aria-label="formData.enabledThemes.includes(option.value) ? locale.disableTheme : locale.enableTheme"
              :aria-pressed="formData.enabledThemes.includes(option.value)"
              :disabled="isThemeToggleLocked(option.value)"
              @click="toggleTheme(option.value)"
            >
              <span
                class="absolute left-1 top-1 h-4 w-4 rounded-full bg-white shadow transition-transform"
                :class="formData.enabledThemes.includes(option.value) ? 'translate-x-6' : 'translate-x-0'"
              />
            </button>
          </div>
          <p class="text-[10px] text-text-tertiary">{{ locale.defaultThemeDesc }}</p>
        </div>
      </section>

      <!-- 自定义样式 -->
      <section v-if="canManageSensitiveSettings" :class="cardClass">
        <h3
          class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-border-secondary pb-4"
        >
          <Brush :size="16" class="text-primary" /> {{ locale.customCssSection }}
        </h3>
        <div class="space-y-4">
          <div class="pt-2">
            <div
              class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl"
            >
              <div>
                <p class="text-xs font-bold text-text-primary">{{ locale.customCssEnabled }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.customCssEnabledDesc }}</p>
              </div>
              <input
                v-model="formData.customCssEnabled"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>
          </div>
          <div>
            <label :class="labelClass">{{ locale.customCss }}</label>
            <textarea
              v-model="formData.customCss"
              :rows="8"
              :placeholder="locale.customCssPlaceholder"
              :class="[inputClass, 'font-mono text-xs resize-y']"
              :disabled="!formData.customCssEnabled"
              :maxlength="CUSTOM_CSS_MAX_LENGTH"
            />
            <div class="flex items-start justify-between gap-3">
              <p class="text-[10px] text-text-tertiary mt-1 leading-relaxed">{{ locale.customCssHint }}</p>
              <p
                class="text-[10px] font-mono shrink-0 whitespace-nowrap mt-1"
                :class="customCssLength >= CUSTOM_CSS_MAX_LENGTH ? 'text-warning' : 'text-text-tertiary'"
              >
                {{ customCssLength }} / {{ CUSTOM_CSS_MAX_LENGTH }}
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- 投稿逻辑设置 -->
      <section :class="cardClass">
        <h3
          class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-border-secondary pb-4"
        >
          <Settings2 :size="16" class="text-warning" /> {{ locale.submissionLogic }}
        </h3>
        <div class="space-y-6">
          <div
            class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl"
          >
            <div>
              <p class="text-xs font-bold text-text-primary">{{ locale.enableCollaborative }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.enableCollaborativeDesc }}</p>
            </div>
            <input
              v-model="formData.enableCollaborativeSubmission"
              type="checkbox"
              class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
            />
          </div>

          <div class="rounded-xl border border-border-secondary bg-bg-primary-50">
            <div class="flex items-center justify-between p-3">
              <div class="pr-4">
                <p class="text-xs font-bold text-text-primary">{{ locale.enableRemarks }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.enableRemarksDesc }}</p>
              </div>
              <input
                v-model="formData.enableSubmissionRemarks"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>

            <div
              v-if="formData.enableSubmissionRemarks && canManageSensitiveSettings"
              class="ml-4 mr-2 mb-2 pl-4 border-l border-border-secondary space-y-2 transition-opacity"
            >
              <div
                class="flex items-center justify-between p-3 bg-bg-primary border border-border-secondary rounded-xl"
              >
                <div class="pr-4">
                  <p class="text-xs font-bold text-text-primary">{{ locale.submissionNoteRequiresApproval }}</p>
                  <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.submissionNoteRequiresApprovalDesc }}</p>
                </div>
                <input
                  v-model="formData.submissionNoteRequiresApproval"
                  type="checkbox"
                  :disabled="!formData.enableSubmissionRemarks"
                  class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          <div class="rounded-xl border border-border-secondary bg-bg-primary-50">
            <div class="flex items-center justify-between p-3">
              <div class="pr-4">
                <p class="text-xs font-bold text-text-primary">{{ locale.enableCardCodeRequests }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.enableCardCodeRequestsDesc }}</p>
              </div>
              <input
                v-model="formData.enableCardCodeRequests"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>

            <div
              v-if="formData.enableCardCodeRequests"
              class="ml-4 mr-2 mb-2 pl-4 border-l border-border-secondary space-y-2 transition-opacity"
            >
              <div
                class="flex items-center justify-between p-3 bg-bg-primary border border-border-secondary rounded-xl"
              >
                <div class="pr-4">
                  <p class="text-xs font-bold text-text-primary">{{ locale.requireCardCodeForRequests }}</p>
                  <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.requireCardCodeForRequestsDesc }}</p>
                </div>
                <input
                  v-model="formData.requireCardCodeForRequests"
                  type="checkbox"
                  :disabled="!formData.enableCardCodeRequests"
                  class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              <div
                v-if="formData.enableSubmissionLimit"
                class="flex items-center justify-between p-3 bg-bg-primary border border-border-secondary rounded-xl transition-opacity"
              >
                <div class="pr-4">
                  <p class="text-xs font-bold text-text-primary">{{ locale.enableCardCodeLimitBypass }}</p>
                  <p class="text-[10px] text-text-tertiary mt-0.5">
                    {{ locale.enableCardCodeLimitBypassDesc }}
                  </p>
                </div>
                <input
                  v-model="formData.enableCardCodeLimitBypass"
                  type="checkbox"
                  :disabled="!formData.enableCardCodeRequests || !formData.enableSubmissionLimit"
                  class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          <div
            class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl"
          >
            <div>
              <p class="text-xs font-bold text-text-primary">{{ locale.enableReplay }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.enableReplayDesc }}</p>
            </div>
            <input
              v-model="formData.enableReplayRequests"
              type="checkbox"
              class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
            />
          </div>

          <div class="rounded-xl border border-border-secondary bg-bg-primary-50">
            <div
              class="flex items-center justify-between p-3"
            >
              <div class="pr-4">
                <p class="text-xs font-bold text-text-primary">{{ locale.enableLimit }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5">{{ locale.enableLimitDesc }}</p>
              </div>
              <input
                v-model="formData.enableSubmissionLimit"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>

            <div
              v-if="formData.enableSubmissionLimit"
              class="ml-4 mr-2 mb-2 pl-4 border-l border-border-secondary space-y-2 transition-opacity"
            >
              <div class="grid grid-cols-3 gap-2 p-1 bg-bg-primary border border-border-secondary rounded-xl">
                <button
                  :class="[
                    'py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all',
                    activeLimitTab === 'daily'
                      ? 'bg-bg-tertiary text-primary shadow-sm'
                      : 'text-text-disabled hover:text-text-tertiary'
                  ]"
                  :disabled="!formData.enableSubmissionLimit"
                  @click="handleLimitTypeChange('daily')"
                >
                  {{ locale.dailyLimit }}
                </button>
                <button
                  :class="[
                    'py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all',
                    activeLimitTab === 'weekly'
                      ? 'bg-bg-tertiary text-primary shadow-sm'
                      : 'text-text-disabled hover:text-text-tertiary'
                  ]"
                  :disabled="!formData.enableSubmissionLimit"
                  @click="handleLimitTypeChange('weekly')"
                >
                  {{ locale.weeklyLimit }}
                </button>
                <button
                  :class="[
                    'py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all',
                    activeLimitTab === 'monthly'
                      ? 'bg-bg-tertiary text-primary shadow-sm'
                      : 'text-text-disabled hover:text-text-tertiary'
                  ]"
                  :disabled="!formData.enableSubmissionLimit"
                  @click="handleLimitTypeChange('monthly')"
                >
                  {{ locale.monthlyLimit }}
                </button>
              </div>

              <div>
                <label :class="labelClass">{{ currentLimitLabel }}</label>
                <div class="relative">
                  <input
                    v-model.number="currentLimitValue"
                    type="number"
                    min="0"
                    :disabled="!formData.enableSubmissionLimit"
                    :class="[inputClass, 'disabled:cursor-not-allowed disabled:opacity-50']"
                  />
                  <span
                    class="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-black text-text-secondary uppercase"
                    >{{ locale.limitUnit }}</span
                  >
                </div>
              </div>
            </div>
          </div>

          <div class="rounded-xl border border-border-secondary bg-bg-primary-50">
            <div class="flex items-center justify-between p-3">
              <div class="pr-4">
                <p class="text-xs font-bold text-text-primary">{{ locale.enableGlobalLimit }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5">
                  {{ locale.enableGlobalLimitDesc }}
                </p>
              </div>
              <input
                v-model="formData.enableGlobalSubmissionLimit"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>

            <div
              v-if="formData.enableGlobalSubmissionLimit"
              class="ml-4 mr-2 mb-2 pl-4 border-l border-border-secondary space-y-3"
            >
              <div v-for="period in globalLimitPeriods" :key="period.key">
                <label :class="labelClass">{{ locale[period.labelKey] }}</label>
                <div class="relative">
                  <input
                    v-model.number="formData[period.key]"
                    type="number"
                    min="0"
                    :placeholder="locale.globalLimitUnlimited"
                    :class="[inputClass, 'placeholder:text-text-disabled']"
                  />
                  <span
                    class="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-black text-text-secondary uppercase"
                    >{{ locale.globalLimitUnit }}</span
                  >
                </div>
              </div>
              <p class="text-[10px] text-text-tertiary leading-relaxed">
                {{ locale.globalLimitHint }}
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- 排期可见范围设置 -->
      <section :class="cardClass">
        <h3
          class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-border-secondary pb-4"
        >
          <CalendarRange :size="16" class="text-warning" /> {{ locale.scheduleVisibility }}
        </h3>
        <div class="space-y-4">
          <div class="p-4 bg-bg-primary-50 border border-border-secondary rounded-xl space-y-4">
            <p class="text-[10px] text-text-tertiary leading-relaxed">
              {{ locale.scheduleVisibilityDesc }}
            </p>

            <div class="space-y-3">
              <div class="flex items-center gap-3 p-3 bg-bg-primary border border-border-secondary rounded-xl">
                <label class="flex items-center gap-2 shrink-0 cursor-pointer">
                  <span class="text-xs font-bold text-text-primary">{{ locale.daysBeforeEnabled }}</span>
                  <span
                    :class="[
                      'relative inline-flex h-5 w-10 items-center rounded-full transition-colors',
                      formData.scheduleDaysBeforeEnabled ? 'bg-primary' : 'bg-bg-tertiary'
                    ]"
                  >
                    <input v-model="formData.scheduleDaysBeforeEnabled" type="checkbox" class="sr-only" />
                    <span
                      :class="[
                        'absolute top-1 h-3 w-3 rounded-full bg-bg-secondary transition-all',
                        formData.scheduleDaysBeforeEnabled ? 'left-6' : 'left-1'
                      ]"
                    />
                  </span>
                </label>
                <div class="relative flex-1">
                  <input
                    v-model.number="formData.scheduleDaysBefore"
                    :disabled="!formData.scheduleDaysBeforeEnabled"
                    type="number"
                    min="1"
                    max="730"
                    :class="inputClass"
                  />
                  <span class="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-black text-text-secondary uppercase">{{ locale.daysUnit }}</span>
                </div>
              </div>
              <p class="text-[10px] text-text-tertiary px-1">{{ locale.daysBeforeEnabledDesc }}</p>

              <div class="flex items-center gap-3 p-3 bg-bg-primary border border-border-secondary rounded-xl">
                <label class="flex items-center gap-2 shrink-0 cursor-pointer">
                  <span class="text-xs font-bold text-text-primary">{{ locale.daysAfterEnabled }}</span>
                  <span
                    :class="[
                      'relative inline-flex h-5 w-10 items-center rounded-full transition-colors',
                      formData.scheduleDaysAfterEnabled ? 'bg-primary' : 'bg-bg-tertiary'
                    ]"
                  >
                    <input v-model="formData.scheduleDaysAfterEnabled" type="checkbox" class="sr-only" />
                    <span
                      :class="[
                        'absolute top-1 h-3 w-3 rounded-full bg-bg-secondary transition-all',
                        formData.scheduleDaysAfterEnabled ? 'left-6' : 'left-1'
                      ]"
                    />
                  </span>
                </label>
                <div class="relative flex-1">
                  <input
                    v-model.number="formData.scheduleDaysAfter"
                    :disabled="!formData.scheduleDaysAfterEnabled"
                    type="number"
                    min="1"
                    max="730"
                    :class="inputClass"
                  />
                  <span class="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-black text-text-secondary uppercase">{{ locale.daysUnit }}</span>
                </div>
              </div>
              <p class="text-[10px] text-text-tertiary px-1">{{ locale.daysAfterEnabledDesc }}</p>
            </div>
          </div>
        </div>
      </section>

      <!-- 安全与隐私设置 -->
      <section v-if="canManageSensitiveSettings" :class="cardClass">
        <h3
          class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2 border-b border-border-secondary pb-4"
        >
          <Shield :size="16" class="text-error" /> {{ locale.securityPrivacy }}
        </h3>
        <div class="space-y-4">
          <label class="flex items-center justify-between gap-4 p-3 rounded-xl border border-border-secondary bg-bg-primary-50">
            <span>
              <span class="block text-xs font-bold text-text-primary">{{ locale.broadcastEnhancedSafety }}</span>
              <span class="block text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.broadcastEnhancedSafetyDesc }}</span>
            </span>
            <input type="checkbox" role="switch" :checked="formData.broadcastEnhancedSafety"
              :disabled="!configLoaded || !can('system-settings:write')"
              class="w-5 h-5 shrink-0 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              @click.prevent="broadcastSafetyChoice = !formData.broadcastEnhancedSafety" />
          </label>
          <div class="rounded-xl border border-border-secondary bg-bg-primary-50">
            <div class="flex items-center justify-between p-3">
              <div class="pr-4">
                <p class="text-xs font-bold text-text-primary">{{ locale.captchaEnabled }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.captchaEnabledDesc }}</p>
              </div>
              <input
                id="captcha-enabled"
                v-model="formData.captchaEnabled"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>

            <div
              v-if="formData.captchaEnabled"
              class="ml-4 mr-2 mb-2 pl-4 border-l border-border-secondary space-y-2 transition-opacity"
            >
              <div class="p-3 bg-bg-primary border border-border-secondary rounded-xl space-y-3">
                <!-- 验证码类型选择 -->
                <div>
                  <label class="block text-xs font-bold text-text-tertiary mb-2">{{ locale.captchaType }}</label>
                  <div class="flex gap-4">
                    <label class="flex items-center gap-2 cursor-pointer">
                      <input
                        v-model="formData.captchaProvider"
                        type="radio"
                        value="graphic"
                        :disabled="!formData.captchaEnabled"
                        class="w-4 h-4 rounded-full border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span class="text-sm text-text-secondary">{{ locale.captchaGraphic }}</span>
                    </label>
                    <label class="flex items-center gap-2 cursor-pointer">
                      <input
                        v-model="formData.captchaProvider"
                        type="radio"
                        value="turnstile"
                        :disabled="!formData.captchaEnabled"
                        class="w-4 h-4 rounded-full border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span class="text-sm text-text-secondary">{{ locale.captchaTurnstile }}</span>
                    </label>
                    <label class="flex items-center gap-2 cursor-pointer">
                      <input
                        v-model="formData.captchaProvider"
                        type="radio"
                        value="esa"
                        :disabled="!formData.captchaEnabled"
                        class="w-4 h-4 rounded-full border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span class="text-sm text-text-secondary">{{ locale.captchaEsa }}</span>
                    </label>
                  </div>
                </div>

                <!-- 图形验证码配置 -->
                <div v-if="formData.captchaProvider === 'graphic'">
                  <label class="block text-xs font-bold text-text-tertiary mb-2">{{ locale.captchaMaxFailures }}</label>
                  <input
                    v-model.number="formData.captchaMaxFailures"
                    type="number"
                    min="0"
                    :disabled="!formData.captchaEnabled"
                    :placeholder="locale.captchaMaxFailuresPlaceholder"
                    class="w-full max-w-[200px] bg-bg-secondary border border-border-secondary rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-disabled focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <p class="text-[10px] text-text-tertiary mt-1">
                    {{ locale.captchaMaxFailuresDesc }}
                  </p>
                </div>

                <!-- Turnstile 配置 -->
                <div v-if="formData.captchaProvider === 'turnstile'" class="space-y-3">
                  <div>
                    <label class="block text-xs font-bold text-text-tertiary mb-2">{{ locale.turnstileSiteKey }}</label>
                    <input
                      v-model="formData.turnstileSiteKey"
                      type="text"
                      :disabled="!formData.captchaEnabled"
                      :placeholder="locale.turnstileSiteKeyPlaceholder"
                      class="w-full bg-bg-secondary border border-border-secondary rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-disabled focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-text-tertiary mb-2">{{ locale.turnstileSecretKey }}</label>
                    <input
                      v-model="formData.turnstileSecretKey"
                      autocomplete="new-password"
                      type="password"
                      :disabled="!formData.captchaEnabled"
                      :placeholder="locale.turnstileSecretKeyPlaceholder"
                      class="w-full bg-bg-secondary border border-border-secondary rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-disabled focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all disabled:cursor-not-allowed disabled:opacity-50"
                    />
                    <p class="text-[10px] text-text-tertiary mt-1">
                      {{ locale.turnstileSecretKeyDesc }}
                    </p>
                  </div>
                </div>

                <!-- 阿里云 ESA AI 验证码配置 -->
                <div v-if="formData.captchaProvider === 'esa'" class="space-y-3">
                  <div>
                    <label class="block text-xs font-bold text-text-tertiary mb-2">{{ locale.esaCaptchaPrefix }}</label>
                    <input
                      v-model="formData.esaCaptchaPrefix"
                      type="text"
                      :disabled="!formData.captchaEnabled"
                      :placeholder="locale.esaCaptchaPrefixPlaceholder"
                      class="w-full bg-bg-secondary border border-border-secondary rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-disabled focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <div class="flex items-center justify-between gap-2 mb-2">
                      <label class="block text-xs font-bold text-text-tertiary">{{ locale.esaCaptchaScenes }}</label>
                      <button
                        type="button"
                        class="legal-add-button disabled:opacity-50 disabled:cursor-not-allowed"
                        :disabled="!formData.captchaEnabled"
                        @click="addEsaCaptchaScene"
                      >
                        <Plus :size="12" /> {{ locale.esaCaptchaAddScene }}
                      </button>
                    </div>
                    <div class="space-y-2">
                      <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                        <span class="text-[10px] font-black text-text-disabled uppercase tracking-widest">{{ locale.esaCaptchaHost }}</span>
                        <span class="text-[10px] font-black text-text-disabled uppercase tracking-widest">{{ locale.esaCaptchaSceneId }}</span>
                        <span aria-hidden="true" />
                      </div>
                      <div
                        v-for="(scene, index) in formData.esaCaptchaScenes"
                        :key="index"
                        class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2"
                      >
                        <input
                          v-model="scene.host"
                          type="text"
                          :disabled="!formData.captchaEnabled"
                          :placeholder="locale.esaCaptchaHostPlaceholder"
                          :class="esaSceneInputClass"
                        />
                        <input
                          v-model="scene.sceneId"
                          type="text"
                          :disabled="!formData.captchaEnabled"
                          :class="esaSceneInputClass"
                        />
                        <button
                          type="button"
                          class="legal-delete-button disabled:opacity-50 disabled:cursor-not-allowed"
                          :disabled="!formData.captchaEnabled"
                          :aria-label="locale.delete"
                          @click="removeEsaCaptchaScene(index)"
                        >
                          <Trash2 :size="16" />
                        </button>
                      </div>
                    </div>
                    <!-- 域名路径供管理员粘到 ESA 控制台「需验签的接口」，不需协议与域名 -->
                    <p class="text-[10px] text-text-tertiary leading-relaxed mt-2">
                      {{ locale.esaCaptchaScenesDesc }}
                    </p>
                    <code class="block mt-1 text-[10px] text-text-tertiary">{{ ESA_CAPTCHA_VERIFY_PATH }}</code>
                    <p v-if="esaCaptchaStaleDetected" class="text-[10px] text-warning leading-relaxed mt-2">
                      {{ locale.esaCaptchaStaleNotice }}
                    </p>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-text-tertiary mb-2">{{ locale.esaCaptchaRegion }}</label>
                    <div class="flex gap-4">
                      <label class="flex items-center gap-2 cursor-pointer">
                        <input
                          v-model="formData.esaCaptchaRegion"
                          type="radio"
                          value="cn"
                          :disabled="!formData.captchaEnabled"
                          class="w-4 h-4 rounded-full border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                        />
                        <span class="text-sm text-text-secondary">{{ locale.esaCaptchaRegionCn }}</span>
                      </label>
                      <label class="flex items-center gap-2 cursor-pointer">
                        <input
                          v-model="formData.esaCaptchaRegion"
                          type="radio"
                          value="sgp"
                          :disabled="!formData.captchaEnabled"
                          class="w-4 h-4 rounded-full border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                        />
                        <span class="text-sm text-text-secondary">{{ locale.esaCaptchaRegionSgp }}</span>
                      </label>
                    </div>
                  </div>
                  <p class="text-[10px] text-text-tertiary leading-relaxed">
                    {{ locale.esaCaptchaDesc }}
                  </p>

                  <!-- ESA 连通性测试：走一次真实人机验证，确认规则、公共接口与凭证签发是否可用 -->
                  <div class="pt-1">
                    <label class="block text-xs font-bold text-text-tertiary">{{ locale.esaCaptchaTest }}</label>
                    <p class="text-[10px] text-text-tertiary leading-relaxed mt-1">{{ locale.esaCaptchaTestDesc }}</p>
                    <p v-if="esaTestUnsaved" class="text-[10px] text-warning leading-relaxed mt-1">{{ locale.esaCaptchaTestUnsaved }}</p>

                    <div
                      v-if="!esaTestReady"
                      class="mt-2 flex items-start gap-2 rounded-lg border border-border-secondary bg-bg-secondary px-3 py-2"
                    >
                      <AlertCircle :size="14" class="mt-0.5 shrink-0 text-text-tertiary" />
                      <span class="text-[10px] text-text-tertiary leading-relaxed">{{ locale.esaCaptchaTestNotReady }}</span>
                    </div>

                    <template v-else>
                      <button
                        id="esa-test-button"
                        type="button"
                        class="mt-2 inline-flex items-center gap-2 rounded-lg border border-border-secondary bg-bg-secondary px-3 py-2 text-xs font-bold text-text-primary transition-all hover:border-primary"
                        @click="onEsaTestButtonClick"
                      >
                        <Shield :size="14" /> {{ locale.esaCaptchaTestButton }}
                      </button>
                      <EsaCaptchaWidget
                        :key="esaTestSceneId"
                        ref="esaTestRef"
                        v-model="esaTestVerifyParam"
                        :scene-id="esaTestSceneId"
                        button-selector="#esa-test-button"
                        @verified="runEsaCaptchaTest"
                        @failed="handleEsaTestFailed"
                        @load-error="handleEsaTestLoadError"
                      />
                    </template>

                    <div
                      v-if="esaTestState !== 'idle'"
                      class="mt-2 flex items-start gap-2 rounded-lg border border-border-secondary bg-bg-secondary px-3 py-2"
                      :class="esaTestStateClass"
                    >
                      <AppSpinner v-if="esaTestState === 'waiting' || esaTestState === 'testing'" :size="14" class="mt-0.5 shrink-0" />
                      <CircleCheck v-else-if="esaTestState === 'success'" :size="14" class="mt-0.5 shrink-0" />
                      <AlertCircle v-else :size="14" class="mt-0.5 shrink-0" />
                      <span class="text-[10px] leading-relaxed">{{ esaTestDetail }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl">
            <div class="pr-4">
              <p class="text-xs font-bold text-text-primary">{{ locale.forcePasswordChangeOnFirstLogin }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.forcePasswordChangeOnFirstLoginDesc }}</p>
            </div>
            <input
              id="force-password-change-first-login"
              v-model="formData.forcePasswordChangeOnFirstLogin"
              type="checkbox"
              class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
            />
          </div>

          <!-- 允许注册开关 -->
          <div class="rounded-xl border border-border-secondary bg-bg-primary-50">
            <div class="flex items-center justify-between p-3">
              <div class="pr-4">
                <p class="text-xs font-bold text-text-primary">{{ locale.allowRegister }}</p>
                <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.allowRegisterDesc }}</p>
              </div>
              <input
                id="allow-register"
                v-model="formData.allowRegister"
                type="checkbox"
                class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
              />
            </div>

            <div
              v-if="formData.allowRegister || formData.allowOAuthRegistration"
              class="ml-4 mr-2 mb-2 pl-4 border-l border-border-secondary space-y-2 transition-opacity"
            >
              <div
                v-if="formData.allowRegister"
                class="flex items-center justify-between p-3 bg-bg-primary border border-border-secondary rounded-xl"
              >
                <div class="pr-4">
                  <p class="text-xs font-bold text-text-primary">{{ locale.registerRequiresApproval }}</p>
                  <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.registerRequiresApprovalDesc }}</p>
                </div>
                <input
                  id="register-requires-approval"
                  v-model="formData.registerRequiresApproval"
                  type="checkbox"
                  :disabled="!formData.allowRegister"
                  class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              <div class="flex items-center justify-between p-3 bg-bg-primary border border-border-secondary rounded-xl">
                <div class="pr-4">
                  <p class="text-xs font-bold text-text-primary">{{ locale.registerEmailRequired }}</p>
                  <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.registerEmailRequiredDesc }}</p>
                  <p v-if="!formData.smtpEnabled" class="text-[10px] text-warning mt-1 leading-relaxed">{{ locale.registerEmailSmtpRequired }}</p>
                </div>
                <input
                  id="register-email-required"
                  v-model="formData.registerEmailRequired"
                  type="checkbox"
                  :disabled="(!formData.allowRegister && !formData.allowOAuthRegistration) || !formData.smtpEnabled"
                  class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              <div class="flex items-center justify-between p-3 bg-bg-primary border border-border-secondary rounded-xl">
                <div class="pr-4">
                  <p class="text-xs font-bold text-text-primary">{{ locale.registerRequiresGradeClass }}</p>
                  <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.registerRequiresGradeClassDesc }}</p>
                </div>
                <input
                  id="register-requires-grade-class"
                  v-model="formData.registerRequiresGradeClass"
                  type="checkbox"
                  :disabled="!formData.allowRegister && !formData.allowOAuthRegistration"
                  class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer disabled:cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl">
            <div class="pr-4">
              <p class="text-xs font-bold text-text-primary">{{ locale.showBlacklistKeywords }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.showBlacklistKeywordsDesc }}</p>
            </div>
            <input
              id="show-keywords"
              v-model="formData.showBlacklistKeywords"
              type="checkbox"
              class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
            />
          </div>

          <div class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl">
            <div class="pr-4">
              <p class="text-xs font-bold text-text-primary">{{ locale.hideStudentInfo }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.hideStudentInfoDesc }}</p>
            </div>
            <input
              id="hide-students"
              v-model="formData.hideStudentInfo"
              type="checkbox"
              class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
            />
          </div>

          <div class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl">
            <div class="pr-4">
              <p class="text-xs font-bold text-text-primary">{{ locale.allowAnonymousSubmission }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">{{ locale.allowAnonymousSubmissionDesc }}</p>
            </div>
            <input
              id="allow-anonymous-submission"
              v-model="formData.allowAnonymousSubmission"
              type="checkbox"
              class="w-5 h-5 rounded border-border-secondary bg-bg-secondary cursor-pointer"
            />
          </div>

          <div class="flex items-center justify-between p-3 bg-bg-primary-50 border border-border-secondary rounded-xl">
            <div class="pr-4">
              <p class="text-xs font-bold text-text-primary">{{ locale.telemetryEnabled }}</p>
              <p class="text-[10px] text-text-tertiary mt-0.5 leading-relaxed">
                {{ locale.telemetryEnabledDesc }} <strong class="text-text-tertiary">{{ locale.telemetryPrivacy }}</strong>
              </p>
            </div>
            <input
              id="telemetry-enabled"
              v-model="formData.telemetryEnabled"
              type="checkbox"
              class="w-5 h-5 shrink-0 rounded border-border-secondary bg-bg-secondary cursor-pointer"
            />
          </div>

          <div
            class="p-4 bg-primary-5 border border-primary-10 rounded-xl flex items-start gap-3"
          >
            <AlertCircle class="text-primary shrink-0 mt-0.5" :size="14" />
            <p class="text-[10px] text-text-tertiary leading-normal">
              {{ locale.configWarning }}
            </p>
          </div>
        </div>
      </section>

      <!-- 投稿须知 -->
      <section
        v-if="canManageSensitiveSettings"
        class="lg:col-span-2 bg-bg-secondary-40 border border-border-secondary rounded-2xl p-6 space-y-6"
      >
        <div class="flex items-center justify-between border-b border-border-secondary pb-4">
          <h3
            class="text-sm font-black text-text-primary uppercase tracking-widest flex items-center gap-2"
          >
            <FileText :size="16" class="text-success" /> {{ locale.submissionGuidelines }}
          </h3>
          <div class="flex gap-1 bg-bg-primary rounded-lg p-1">
            <button
              :class="[
                'px-3 py-1.5 text-[10px] font-bold rounded-md transition-all uppercase tracking-wider',
                editMode === 'edit'
                  ? 'bg-primary-hover text-text-primary shadow-sm'
                  : 'text-text-tertiary hover:text-text-secondary'
              ]"
              @click="editMode = 'edit'"
            >
              {{ locale.guidelinesEdit }}
            </button>
            <button
              :class="[
                'px-3 py-1.5 text-[10px] font-bold rounded-md transition-all uppercase tracking-wider',
                editMode === 'preview'
                  ? 'bg-primary-hover text-text-primary shadow-sm'
                  : 'text-text-tertiary hover:text-text-secondary'
              ]"
              @click="editMode = 'preview'"
            >
              {{ locale.guidelinesPreview }}
            </button>
          </div>
        </div>
        <textarea
          v-if="editMode === 'edit'"
          v-model="formData.submissionGuidelines"
          :rows="6"
          :placeholder="locale.guidelinesPlaceholder"
          :class="[inputClass, 'font-mono text-xs leading-relaxed min-h-[150px]']"
        />
        <div
          v-else
          class="guidelines-preview markdown-body w-full bg-bg-primary border border-border-secondary rounded-xl px-4 py-3 text-sm text-text-secondary leading-relaxed min-h-[150px] max-h-[400px] overflow-y-auto"
          v-html="renderedPreview"
        />
      </section>

      <!-- 登录条款确认 -->
      <section v-if="canManageSensitiveSettings" class="lg:col-span-2 legal-consent-panel">
        <div class="legal-consent-header">
          <div class="legal-consent-heading">
            <h3 class="text-sm font-black text-text-primary flex items-center gap-2"><FileText :size="16" class="text-primary" /> {{ locale.legalConsentTitle }}</h3>
            <p class="text-[10px] text-text-tertiary mt-1 leading-relaxed">{{ locale.legalConsentDesc }}</p>
          </div>
          <label class="legal-enable-control"><span :class="{ 'is-enabled': formData.legalConsentEnabled }">{{ formData.legalConsentEnabled ? (locale.legalConsentEnabledLabel || '已启用') : (locale.legalConsentDisabledLabel || '未启用') }}</span><span class="legal-toggle"><input v-model="formData.legalConsentEnabled" type="checkbox"><i /></span></label>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label :class="labelClass">{{ locale.legalConsentDisplayMode }}</label>
            <div class="legal-mode-switch mt-2">
              <span class="legal-mode-indicator" :class="{ 'is-checkbox': formData.legalConsentDisplayMode === 'checkbox' }" />
              <button v-for="mode in ['modal', 'checkbox']" :key="mode" type="button" :class="['legal-mode-option', { 'is-active': formData.legalConsentDisplayMode === mode }]" @click="formData.legalConsentDisplayMode = mode"><Shield v-if="mode === 'modal'" :size="14" /><CircleCheck v-else :size="14" />{{ mode === 'modal' ? locale.legalConsentModal : locale.legalConsentCheckbox }}</button>
            </div>
            <p class="legal-setting-hint">{{ formData.legalConsentDisplayMode === 'modal' ? locale.legalConsentModalHint : locale.legalConsentCheckboxHint }}</p>
          </div>
          <div class="legal-date-field">
            <label :class="labelClass">{{ locale.legalConsentUpdatedDate }}</label>
            <div class="legal-date-input-wrap mt-2">
              <AppDatePicker
                v-model="formData.legalConsentUpdatedDate"
                size="md"
                rounded="xl"
                class-name="w-full"
              />
            </div>
            <p class="legal-setting-hint">{{ locale.legalConsentUpdatedDateHint }}</p>
          </div>
        </div>
        <div class="legal-documents-toolbar"><div><h4 class="text-xs font-bold text-text-primary">{{ locale.legalConsentDocuments }}</h4><p class="text-[10px] text-text-tertiary mt-1">{{ locale.legalConsentDocumentsDesc }}</p></div><button type="button" class="legal-add-button" @click="formData.legalConsentDocuments.push({ name: '', slug: '', content: '' })"><FileText :size="14" /> {{ locale.legalConsentAdd }}</button></div>
        <div v-for="(doc, index) in formData.legalConsentDocuments" :key="index" class="legal-document-card">
          <div class="legal-document-header"><div class="legal-document-title"><span class="legal-document-icon"><FileText :size="17" /></span><div><strong>{{ doc.name || locale.legalConsentUntitled }}</strong><span>/legal/{{ doc.slug || locale.legalConsentSlugPlaceholder }}</span></div></div><button type="button" class="legal-delete-button" :aria-label="locale.delete" @click="removeLegalDocument(index)"><Trash2 :size="16" /></button></div>
          <div class="legal-document-fields"><div><label :class="labelClass">{{ locale.legalConsentName }}</label><input v-model="doc.name" :placeholder="locale.legalConsentNamePlaceholder" :class="inputClass"></div><div><label :class="labelClass">{{ locale.legalConsentSlug }}</label><div class="legal-slug-input"><span>/legal/</span><input v-model="doc.slug" :placeholder="locale.legalConsentSlugPlaceholder" :class="[inputClass, 'rounded-l-none']"></div></div></div>
          <div>
            <div class="flex items-center justify-between mb-2"><label class="text-[10px] font-black text-text-disabled uppercase tracking-widest px-1">{{ locale.legalConsentContent }}</label><div class="flex gap-1 bg-bg-primary rounded-lg p-1"><button type="button" :class="['px-3 py-1.5 text-[10px] font-bold rounded-md transition-all uppercase tracking-wider', (legalDocEditModes[index] || 'edit') === 'edit' ? 'bg-primary-hover text-text-primary shadow-sm' : 'text-text-tertiary hover:text-text-secondary']" @click="legalDocEditModes[index] = 'edit'">{{ locale.guidelinesEdit }}</button><button type="button" :class="['px-3 py-1.5 text-[10px] font-bold rounded-md transition-all uppercase tracking-wider', legalDocEditModes[index] === 'preview' ? 'bg-primary-hover text-text-primary shadow-sm' : 'text-text-tertiary hover:text-text-secondary']" @click="legalDocEditModes[index] = 'preview'">{{ locale.guidelinesPreview }}</button></div></div>
            <textarea v-if="(legalDocEditModes[index] || 'edit') === 'edit'" v-model="doc.content" :placeholder="locale.legalConsentContentPlaceholder" :rows="7" :class="[inputClass, 'font-mono text-xs leading-relaxed resize-y']" />
            <div v-else class="guidelines-preview markdown-body w-full bg-bg-primary border border-border-secondary rounded-xl px-4 py-3 text-sm text-text-secondary leading-relaxed min-h-[150px] max-h-[400px] overflow-y-auto" v-html="renderedLegalDoc(doc)" />
          </div>
        </div>
      </section>

      <!-- OAuth 第三方登录配置 -->
      <OAuthConfigManager v-if="canManageSensitiveSettings" v-model="formData" class="lg:col-span-2" />
    </fieldset>
    <ConfirmDialog :show="broadcastSafetyChoice !== null"
      :title="broadcastSafetyChoice ? locale.broadcastEnhancedSafetyEnable : locale.broadcastEnhancedSafetyDisable"
      :message="broadcastSafetyChoice ? locale.broadcastEnhancedSafetyEnableWarning : locale.broadcastEnhancedSafetyDisableWarning"
      type="warning" @close="broadcastSafetyChoice = null" @confirm="confirmBroadcastSafety" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import {
  Globe,
  ImageIcon,
  FileText,
  Trash2,
  CircleCheck,
  Settings2,
  Shield,
  Save,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Palette,
  Brush,
  Star,
  Plus,
  CalendarRange
} from '@lucide/vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import CustomSelect from '~/components/UI/Common/CustomSelect.vue'
import ImageUploadInput from '~/components/UI/Common/ImageUploadInput.vue'
import ConfirmDialog from '~/components/UI/ConfirmDialog.vue'
import AppDatePicker from '~/components/UI/Common/AppDatePicker.vue'
import EsaCaptchaWidget from '~/components/Auth/EsaCaptchaWidget.vue'
import { useToast } from '~/composables/useToast'
import { joinThemeLogoUrl, splitThemeLogoUrl, useSiteConfig } from '~/composables/useSiteConfig'
import { useLocale } from '~/utils/locale'
import { useServerErrors } from '~/composables/useLocaleText'
import { renderMarkdown } from '~/utils/markdown'
import { getAggregateOAuthLoginTypesOrDefault } from '~/utils/oauth'
import {
  ESA_CAPTCHA_ANY_HOST,
  ESA_CAPTCHA_VERIFY_PATH,
  ESA_CAPTCHA_VERIFY_HEADER,
  getEsaCaptchaRejectCode,
  parseEsaCaptchaScenes,
  resolveEsaCaptchaSceneId
} from '~/utils/esaCaptcha'
import { usePermissions } from '~/composables/usePermissions'
import { PRIV_ORGANIZATION_LABEL } from '~/utils/admin-permissions'
import { ORGANIZATION_LABEL_FIELDS, ORGANIZATION_LABEL_MAX_LENGTH, organizationLabels } from '~/utils/organization-labels'
import { THEMES } from '~/composables/useTheme'
import { stripSuperAdminOnlySettingFields } from '~/utils/settingsPermissions'
import { CUSTOM_CSS_MAX_LENGTH, trimCustomCss } from '~/utils/custom-css-policy'
import OAuthConfigManager from './OAuthConfigManager.vue'

const { showToast: showNotification } = useToast()
const { refreshSiteConfig, captchaEnabled, captchaProvider, esaCaptchaScenes } = useSiteConfig()
const { siteConfig: locale, theme: themeLocale } = useLocale()
const { can } = usePermissions()
const canManageSensitiveSettings = computed(() => can('system-settings:secrets'))
const canManageOrganizationLabels = computed(() => can(PRIV_ORGANIZATION_LABEL))
const defaultOrganizationLabels = organizationLabels()
const configLoaded = ref(false)
const broadcastSafetyChoice = ref(null)
const { localize: localizeServerError } = useServerErrors()
const themeOptions = computed(() => THEMES.map((value) => ({ value, label: themeLocale.value?.[value] || value })))

const customCssLength = computed(() => trimCustomCss(formData.value.customCss).length)

const setDefaultTheme = (theme) => {
  formData.value.defaultTheme = theme
  const enabled = new Set(formData.value.enabledThemes)
  enabled.add(theme)
  formData.value.enabledThemes = THEMES.filter((item) => enabled.has(item))
  if (theme === 'System') {
    const enabled = new Set(formData.value.enabledThemes)
    enabled.add('System')
    enabled.add('ClassicDark')
    enabled.add('ClassicLight')
    formData.value.enabledThemes = THEMES.filter((item) => enabled.has(item))
    showNotification(locale.value?.systemThemeAutoEnabled || '跟随系统需要经典深色和经典浅色，已自动启用', 'info')
  }
}

const isThemeToggleLocked = (theme) => {
  if (formData.value.defaultTheme === theme) return true
  if (formData.value.enabledThemes.length <= 1 && formData.value.enabledThemes.includes(theme)) return true
  return (theme === 'ClassicDark' || theme === 'ClassicLight') && formData.value.enabledThemes.includes('System')
}

const themeToggleClass = (theme) => {
  if (isThemeToggleLocked(theme)) return 'bg-primary-80 opacity-50 cursor-not-allowed'
  return formData.value.enabledThemes.includes(theme) ? 'bg-primary' : 'bg-bg-quaternary'
}

const toggleTheme = (theme) => {
  if (isThemeToggleLocked(theme)) return
  const enabled = new Set(formData.value.enabledThemes)
  if (enabled.has(theme)) {
    if (enabled.size <= 1 || formData.value.defaultTheme === theme) return
    if (theme === 'ClassicDark' || theme === 'ClassicLight') {
      if (enabled.has('System')) {
        showNotification(locale.value?.systemThemeRequiresBothClassic || '启用跟随系统时，经典深色和经典浅色必须同时启用', 'info')
        return
      }
    }
    enabled.delete(theme)
  } else {
    enabled.add(theme)
  }
  formData.value.enabledThemes = THEMES.filter((item) => enabled.has(item))
}
const parseJsonArray = (value, fallback) => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(parsed) || parsed.length === 0) return fallback
    let themes = parsed.filter((item) => THEMES.includes(item))
    // 脏数据防御：跟随系统依赖经典深色/浅色同时启用，缺失时剔除 System
    if (themes.includes('System') && (!themes.includes('ClassicDark') || !themes.includes('ClassicLight'))) {
      themes = themes.filter((item) => item !== 'System')
    }
    return themes.length > 0 ? themes : fallback
  } catch {
    return fallback
  }
}

const loading = ref(true)
const saving = ref(false)
const imageStorageEnabled = ref(false)
const imageUploadStates = ref({})
const uploadingImage = computed(() => Object.values(imageUploadStates.value).some(Boolean))
const saveSuccess = ref(false)
const editMode = ref('edit') // 投稿须知编辑/预览模式

// 协议文档内容编辑/预览模式，按卡片索引记录
const legalDocEditModes = ref({})
const renderedLegalDoc = (doc) => renderMarkdown(doc?.content || '')

// 投稿须知 Markdown 预览
const renderedPreview = computed(() => renderMarkdown(formData.value.submissionGuidelines))

// 样式类常量
const inputClass =
  'w-full bg-bg-primary border border-border-secondary rounded-xl px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-primary-30 transition-all placeholder:text-text-primary'
const labelClass = 'text-[10px] font-black text-text-disabled uppercase tracking-widest px-1 block mb-2'
const cardClass = 'bg-bg-secondary-40 border border-border-secondary rounded-2xl p-6 shadow-xl space-y-6'


const defaultSubmissionGuidelines = computed(() => locale.value?.defaultSubmissionGuidelines || '请遵守校园广播站投稿规范。')

const removeLegalDocument = (index) => {
  if (formData.value.legalConsentDocuments.length <= 1) {
    showNotification(locale.value?.legalConsentKeepOne || '至少保留一份协议文档', 'error')
    return
  }
  formData.value.legalConsentDocuments.splice(index, 1)
  // 删除卡片后同步前移预览模式，避免错位
  const modes = {}
  Object.keys(legalDocEditModes.value).forEach((key) => {
    const pos = Number(key)
    if (pos < index) modes[pos] = legalDocEditModes.value[pos]
    else if (pos > index) modes[pos - 1] = legalDocEditModes.value[pos]
  })
  legalDocEditModes.value = modes
}
const parseLegalDocuments = (value) => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(parsed) ? parsed.filter((doc) => doc && typeof doc === 'object').map((doc) => ({
      name: typeof doc.name === 'string' ? doc.name : '',
      slug: typeof doc.slug === 'string' ? doc.slug : '',
      content: typeof doc.content === 'string' ? doc.content : ''
    })) : [{ name: '', slug: '', content: '' }]
  } catch {
    return [{ name: '', slug: '', content: '' }]
  }
}

// ESA 场景统一绑定公共验证接口 /api/captcha/verify，按域名成组配置（endpoint 固定 common）
const createEsaCaptchaScene = (endpoint = 'common') => ({
  endpoint,
  host: ESA_CAPTCHA_ANY_HOST,
  sceneId: ''
})
// 旧版按接口（login/register）存储的场景在新口径下已失效，需提示管理员重建
const esaCaptchaStaleDetected = ref(false)
const parseEsaScenes = (value) => {
  let rawArr = []
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (Array.isArray(parsed)) rawArr = parsed
  } catch {
    rawArr = []
  }
  const scenes = parseEsaCaptchaScenes(value).map((scene) => ({ ...scene, endpoint: 'common' }))
  esaCaptchaStaleDetected.value = rawArr.some(
    (item) => item && item.endpoint && item.endpoint !== 'common' && item.sceneId
  )
  return scenes.length > 0 ? scenes : [createEsaCaptchaScene()]
}
const esaSceneInputClass =
  'w-full bg-bg-secondary border border-border-secondary rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-disabled focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all disabled:cursor-not-allowed disabled:opacity-50'

const addEsaCaptchaScene = () => {
  formData.value.esaCaptchaScenes.push(createEsaCaptchaScene())
}

const removeEsaCaptchaScene = (index) => {
  if (formData.value.esaCaptchaScenes.length <= 1) {
    showNotification(locale.value?.esaCaptchaKeepOne || '至少保留一条场景配置', 'error')
    return
  }
  formData.value.esaCaptchaScenes.splice(index, 1)
}

// ESA 连通性测试：复用登录页的验证码组件走一次真实人机验证，再调用公共接口换取凭证，
// 以此确认「已保存并生效」的 ESA 配置、公共验证接口与凭证签发链路是否可用（测试值来自全局配置而非表单草稿）
const esaTestRef = ref(null)
const esaTestVerifyParam = ref('')
const esaTestState = ref('idle')
const esaTestDetail = ref('')

// 场景按当前访问域名从已保存配置解析，与登录页判据完全一致
const esaTestSceneId = computed(() =>
  resolveEsaCaptchaSceneId(
    esaCaptchaScenes.value,
    'common',
    import.meta.client ? window.location.hostname : ''
  )
)
const esaTestReady = computed(
  () => captchaEnabled.value && captchaProvider.value === 'esa' && !!esaTestSceneId.value
)
// 表单里改了 ESA 相关项但尚未保存时提示：此刻点按钮测试的仍是上一次保存的配置
const esaTestUnsaved = computed(() => {
  const saved = originalData.value
  if (!saved || !saved.esaCaptchaScenes) return false
  return (
    saved.captchaEnabled !== formData.value.captchaEnabled ||
    saved.captchaProvider !== formData.value.captchaProvider ||
    saved.esaCaptchaPrefix !== formData.value.esaCaptchaPrefix ||
    saved.esaCaptchaRegion !== formData.value.esaCaptchaRegion ||
    JSON.stringify(saved.esaCaptchaScenes) !== JSON.stringify(formData.value.esaCaptchaScenes)
  )
})
const esaTestStateClass = computed(
  () =>
    (
      {
        success: 'text-success',
        failed: 'text-error',
        waiting: 'text-text-tertiary',
        testing: 'text-text-tertiary',
        notRequired: 'text-text-tertiary'
      }
    )[esaTestState.value] || 'text-text-tertiary'
)

// 验签参数一次性有效，测试结束后作废，便于再次测试
const resetEsaTest = () => {
  esaTestRef.value?.reset?.()
  esaTestVerifyParam.value = ''
}

// 同一次测试尝试内一旦 SDK 报错即置位，阻止随后可能到来的 verified 把失败翻转为通过
let esaTestFailedThisAttempt = false

// 点击测试按钮进入等待态：必须先在弹窗中真正完成人机验证，验证成功回调后才判定通过
const onEsaTestButtonClick = () => {
  if (!esaTestReady.value) return
  esaTestFailedThisAttempt = false
  esaTestState.value = 'waiting'
  esaTestDetail.value =
    locale.value?.esaCaptchaTestWaiting || '请在弹出的人机验证中完成验证，成功后才会判定通过…'
}

const runEsaCaptchaTest = async (param) => {
  // 只接受「点击后等待验证」状态下 SDK 回调；未经点击或本次尝试已报错时忽略，杜绝无交互即判通过
  if (esaTestState.value !== 'waiting' || esaTestFailedThisAttempt) return
  // 必须拿到 SDK 产出的一次性验签参数，空参数说明验证并未真正完成
  if (!param) {
    esaTestState.value = 'failed'
    esaTestDetail.value =
      locale.value?.esaCaptchaTestNoParam || '未获取到验签参数，人机验证并未真正完成，请重试'
    return
  }
  esaTestState.value = 'testing'
  esaTestDetail.value = locale.value?.esaCaptchaTestTesting || '验证中，正在签发凭证…'
  try {
    const res = await $fetch('/api/captcha/verify', {
      method: 'POST',
      headers: { [ESA_CAPTCHA_VERIFY_HEADER]: param },
      body: { purpose: 'login' }
    })
    // 本次尝试已被 SDK 报错中断时不写回成功，保持失败结论
    if (esaTestFailedThisAttempt) return
    if (res?.required && res?.passToken) {
      esaTestState.value = 'success'
      esaTestDetail.value =
        locale.value?.esaCaptchaTestSuccess || '人机验证通过，公共验证接口可用，凭证签发正常'
    } else {
      esaTestState.value = 'notRequired'
      esaTestDetail.value =
        locale.value?.esaCaptchaTestNotRequired ||
        '当前配置未触发人机验证（未启用、非 ESA，或本域名无匹配场景）'
    }
  } catch (err) {
    if (esaTestFailedThisAttempt) return
    // 被 ESA 边缘拦截时按响应头原因码提示，否则本地化服务端错误
    const code = getEsaCaptchaRejectCode(err)
    esaTestState.value = 'failed'
    esaTestDetail.value = code
      ? `${locale.value?.esaCaptchaTestRejected || '请求被 ESA 边缘拦截，原因码：'}${code}`
      : localizeServerError(err, locale.value?.esaCaptchaTestFailed || '测试未通过，请检查配置后重试')
  } finally {
    resetEsaTest()
  }
}

const handleEsaTestFailed = () => {
  // 已得出成功/结论后忽略迟到的失败回调，避免闪烁；等待或验证进行中立即判失败
  if (esaTestState.value === 'success' || esaTestState.value === 'notRequired') return
  esaTestFailedThisAttempt = true
  esaTestState.value = 'failed'
  esaTestDetail.value = locale.value?.esaCaptchaTestVerifyFailed || '人机验证未通过，请重新完成验证'
}

const handleEsaTestLoadError = () => {
  if (esaTestState.value === 'success' || esaTestState.value === 'notRequired') return
  esaTestFailedThisAttempt = true
  esaTestState.value = 'failed'
  esaTestDetail.value =
    locale.value?.esaCaptchaTestLoadFailed || '人机验证组件加载失败，请检查身份标与区域后刷新重试'
}

// 场景或可用性变化时清空上一次结论，避免残留的「通过」误导
watch([esaTestSceneId, esaTestReady], () => {
  esaTestState.value = 'idle'
  esaTestDetail.value = ''
  esaTestFailedThisAttempt = false
})

const formData = ref({
  broadcastEnhancedSafety: true,
  siteTitle: '',
  organizationLabelZh: '',
  organizationLabelEn: '',
  siteLogoUrl: '',
  schoolLogoHomeDarkUrl: '',
  schoolLogoHomeLightUrl: '',
  schoolLogoPrintUrl: '',
  siteDescription: '',
  submissionGuidelines: '',
  icpNumber: '',
  gonganNumber: '',
  statisticsCode: '',
  statisticsCodeEnabled: false,
  customCss: '',
  customCssEnabled: false,
  legalConsentEnabled: false,
  legalConsentDisplayMode: 'modal',
  legalConsentUpdatedDate: '',
  legalConsentDocuments: [{ name: '', slug: '', content: '' }],
  showBeianIcon: false,
  enableCollaborativeSubmission: true,
  enableSubmissionRemarks: false,
  submissionNoteRequiresApproval: false,
  enableReplayRequests: false,
  enableSubmissionLimit: false,
  // 点歌券点歌设置
  enableCardCodeRequests: false,
  requireCardCodeForRequests: false,
  enableCardCodeLimitBypass: false,
  dailySubmissionLimit: 5,
  weeklySubmissionLimit: null,
  monthlySubmissionLimit: null,
  enableGlobalSubmissionLimit: false,
  globalDailySubmissionLimit: null,
  globalWeeklySubmissionLimit: null,
  globalMonthlySubmissionLimit: null,
  scheduleDaysBeforeEnabled: false,
  scheduleDaysBefore: 1,
  scheduleDaysAfterEnabled: false,
  scheduleDaysAfter: 1,
  showBlacklistKeywords: false,
  hideStudentInfo: true,
  allowAnonymousSubmission: false,
  forcePasswordChangeOnFirstLogin: false,
  telemetryEnabled: true,
  captchaEnabled: false,
  captchaProvider: 'graphic',
  turnstileSiteKey: '',
  turnstileSecretKey: '',
  esaCaptchaPrefix: '',
  esaCaptchaScenes: [createEsaCaptchaScene()],
  esaCaptchaRegion: 'cn',
  captchaMaxFailures: 3,
  allowRegister: false,
  registerRequiresApproval: true,
  oauthRegisterRequiresApproval: true,
  registerEmailRequired: false,
  registerRequiresGradeClass: false,
  smtpEnabled: false,
  allowOAuthRegistration: false,
  oauthRedirectUri: '',
  oauthStateSecret: '',
  githubOAuthEnabled: false,
  githubClientId: '',
  githubClientSecret: '',
  casdoorOAuthEnabled: false,
  casdoorServerUrl: '',
  casdoorClientId: '',
  casdoorClientSecret: '',
  casdoorOrganizationName: '',
  googleOAuthEnabled: false,
  googleClientId: '',
  googleClientSecret: '',
  aggregateOAuthEnabled: false,
  aggregateOAuthAppId: '',
  aggregateOAuthAppKey: '',
  aggregateOAuthLoginType: ['qq'],
  aggregateOAuthEndpoint: '',
  customOAuthEnabled: false,
  customOAuthDisplayName: '',
  customOAuthAuthorizeUrl: '',
  customOAuthTokenUrl: '',
  customOAuthUserInfoUrl: '',
  customOAuthScope: '',
  customOAuthClientId: '',
  customOAuthClientSecret: '',
  customOAuthUserIdField: '',
  customOAuthUsernameField: '',
  customOAuthNameField: '',
  customOAuthEmailField: '',
  customOAuthAvatarField: '',
  defaultTheme: 'System',
  enabledThemes: [...THEMES]
})

function confirmBroadcastSafety() {
  if (broadcastSafetyChoice.value !== null && canManageSensitiveSettings.value && can('system-settings:write')) {
    formData.value.broadcastEnhancedSafety = broadcastSafetyChoice.value
  }
  broadcastSafetyChoice.value = null
}

const originalData = ref({})

// 当前限额类型和值的快捷访问
const activeLimitTab = ref('daily')

// 根据数据中的限额值同步当前激活的标签页
const syncActiveLimitTab = (data) => {
  if (data.monthlySubmissionLimit != null) {
    activeLimitTab.value = 'monthly'
  } else if (data.weeklySubmissionLimit != null) {
    activeLimitTab.value = 'weekly'
  } else {
    activeLimitTab.value = 'daily'
  }
}

const currentLimitValue = computed({
  get: () => {
    if (activeLimitTab.value === 'monthly') return formData.value.monthlySubmissionLimit
    return activeLimitTab.value === 'daily'
      ? formData.value.dailySubmissionLimit
      : formData.value.weeklySubmissionLimit
  },
  set: (val) => {
    if (activeLimitTab.value === 'monthly') {
      formData.value.monthlySubmissionLimit = val
    } else if (activeLimitTab.value === 'daily') {
      formData.value.dailySubmissionLimit = val
    } else {
      formData.value.weeklySubmissionLimit = val
    }
  }
})

const currentLimitLabel = computed(() => {
  const limitTypeLabel =
    activeLimitTab.value === 'daily'
      ? locale.value?.dailyLimitLabel
      : activeLimitTab.value === 'weekly'
        ? locale.value?.weeklyLimitLabel
        : locale.value?.monthlyLimitLabel

  return `${locale.value?.limitLabelPrefix || '当前启用：'}${limitTypeLabel || '未设置限额'}${locale.value?.limitLabelSuffix || '投稿限制'}`
})

// 全站投稿总量限额的三个周期，相互独立、可叠加生效
const globalLimitPeriods = [
  { key: 'globalDailySubmissionLimit', labelKey: 'dailyLimit' },
  { key: 'globalWeeklySubmissionLimit', labelKey: 'weeklyLimit' },
  { key: 'globalMonthlySubmissionLimit', labelKey: 'monthlyLimit' }
]

// 留空表示该周期不限制；非法值原样提交交服务端校验，前端取整会把 0.5 变成 0（该周期停止投稿）
const normalizeGlobalSubmissionLimit = (value) => {
  if (value === '' || value === null || value === undefined) {
    return null
  }
  const num = Number(value)
  return Number.isNaN(num) ? null : num
}

// 加载配置
const loadConfig = async () => {
  try {
    loading.value = true
    const response = await fetch('/api/admin/system-settings', {
      credentials: 'include'
    })

    if (!response.ok) throw new Error(locale.value?.fetchFailed || 'Failed to load site config')

    const data = await response.json()
    imageStorageEnabled.value = data.storageEnabled === true

    syncActiveLimitTab(data)

    const schoolLogoHome = splitThemeLogoUrl(data.schoolLogoHomeUrl)
    formData.value = {
      siteTitle: data.siteTitle || '',
      broadcastEnhancedSafety: data.broadcastEnhancedSafety !== false,
      organizationLabelZh: data.organizationLabelZh || '',
      organizationLabelEn: data.organizationLabelEn || '',
      siteLogoUrl: data.siteLogoUrl || '',
      schoolLogoHomeDarkUrl: schoolLogoHome.dark,
      schoolLogoHomeLightUrl: schoolLogoHome.light,
      schoolLogoPrintUrl: data.schoolLogoPrintUrl || '',
      siteDescription: data.siteDescription || '',
      submissionGuidelines: data.submissionGuidelines || defaultSubmissionGuidelines.value,
      icpNumber: data.icpNumber || '',
      gonganNumber: data.gonganNumber || '',
      statisticsCode: data.statisticsCode || '',
      statisticsCodeEnabled: !!data.statisticsCodeEnabled,
      customCss: data.customCss || '',
      customCssEnabled: !!data.customCssEnabled,
      legalConsentEnabled: !!data.legalConsentEnabled,
      legalConsentDisplayMode: ['modal', 'checkbox'].includes(data.legalConsentDisplayMode) ? data.legalConsentDisplayMode : 'modal',
      legalConsentUpdatedDate: data.legalConsentUpdatedDate || '',
      legalConsentDocuments: parseLegalDocuments(data.legalConsentDocuments),
      showBeianIcon: !!data.showBeianIcon,
      enableCollaborativeSubmission: data.enableCollaborativeSubmission !== false,
      enableSubmissionRemarks: !!data.enableSubmissionRemarks,
      submissionNoteRequiresApproval: !!data.submissionNoteRequiresApproval,
      enableReplayRequests: !!data.enableReplayRequests,
      enableSubmissionLimit: !!data.enableSubmissionLimit,
      // 点歌券点歌设置
      enableCardCodeRequests: !!data.enableCardCodeRequests,
      requireCardCodeForRequests: !!data.requireCardCodeForRequests,
      enableCardCodeLimitBypass: !!data.enableCardCodeLimitBypass,
      dailySubmissionLimit: data.dailySubmissionLimit ?? 5,
      weeklySubmissionLimit: data.weeklySubmissionLimit ?? null,
      monthlySubmissionLimit: data.monthlySubmissionLimit ?? null,
      enableGlobalSubmissionLimit: !!data.enableGlobalSubmissionLimit,
      globalDailySubmissionLimit: data.globalDailySubmissionLimit ?? null,
      globalWeeklySubmissionLimit: data.globalWeeklySubmissionLimit ?? null,
      globalMonthlySubmissionLimit: data.globalMonthlySubmissionLimit ?? null,
      scheduleDaysBeforeEnabled: data.scheduleDaysBeforeEnabled === true,
      scheduleDaysBefore: data.scheduleDaysBefore ?? 1,
      scheduleDaysAfterEnabled: data.scheduleDaysAfterEnabled === true,
      scheduleDaysAfter: data.scheduleDaysAfter ?? 1,
      showBlacklistKeywords: !!data.showBlacklistKeywords,
      hideStudentInfo: data.hideStudentInfo ?? true,
      allowAnonymousSubmission: data.allowAnonymousSubmission === true,
      forcePasswordChangeOnFirstLogin: data.forcePasswordChangeOnFirstLogin === true,
      telemetryEnabled: !!data.telemetryEnabled,
      captchaEnabled: !!data.captchaEnabled,
      captchaProvider: data.captchaProvider || 'graphic',
      turnstileSiteKey: data.turnstileSiteKey || '',
      turnstileSecretKey: undefined,
      esaCaptchaPrefix: data.esaCaptchaPrefix || '',
      esaCaptchaScenes: parseEsaScenes(data.esaCaptchaScenes),
      esaCaptchaRegion: data.esaCaptchaRegion || 'cn',
      captchaMaxFailures: data.captchaMaxFailures ?? 3,
      allowOAuthRegistration: !!data.allowOAuthRegistration,
      allowRegister: !!data.allowRegister,
      registerRequiresApproval: data.registerRequiresApproval !== false,
      oauthRegisterRequiresApproval: data.oauthRegisterRequiresApproval !== false,
      registerEmailRequired: data.registerEmailRequired === true,
      registerRequiresGradeClass: data.registerRequiresGradeClass === true,
      smtpEnabled: !!data.smtpEnabled,
      oauthRedirectUri: data.oauthRedirectUri || '',
      oauthStateSecret: data.oauthStateSecret || '',
      githubOAuthEnabled: !!data.githubOAuthEnabled,
      githubClientId: data.githubClientId || '',
      githubClientSecret: data.githubClientSecret || '',
      casdoorOAuthEnabled: !!data.casdoorOAuthEnabled,
      casdoorServerUrl: data.casdoorServerUrl || '',
      casdoorClientId: data.casdoorClientId || '',
      casdoorClientSecret: data.casdoorClientSecret || '',
      casdoorOrganizationName: data.casdoorOrganizationName || '',
      googleOAuthEnabled: !!data.googleOAuthEnabled,
      googleClientId: data.googleClientId || '',
      googleClientSecret: data.googleClientSecret || '',
      aggregateOAuthEnabled: !!data.aggregateOAuthEnabled,
      aggregateOAuthAppId: data.aggregateOAuthAppId || '',
      aggregateOAuthAppKey: data.aggregateOAuthAppKey || '',
      aggregateOAuthLoginType: getAggregateOAuthLoginTypesOrDefault(data.aggregateOAuthLoginType),
      aggregateOAuthEndpoint: data.aggregateOAuthEndpoint || 'https://a.idcfx.net/connect.php',
      customOAuthEnabled: !!data.customOAuthEnabled,
      customOAuthDisplayName: data.customOAuthDisplayName || '',
      customOAuthAuthorizeUrl: data.customOAuthAuthorizeUrl || '',
      customOAuthTokenUrl: data.customOAuthTokenUrl || '',
      customOAuthUserInfoUrl: data.customOAuthUserInfoUrl || '',
      customOAuthScope: data.customOAuthScope || '',
      customOAuthClientId: data.customOAuthClientId || '',
      customOAuthClientSecret: data.customOAuthClientSecret || '',
      customOAuthUserIdField: data.customOAuthUserIdField || '',
      customOAuthUsernameField: data.customOAuthUsernameField || '',
      customOAuthNameField: data.customOAuthNameField || '',
      customOAuthEmailField: data.customOAuthEmailField || '',
      customOAuthAvatarField: data.customOAuthAvatarField || '',
      defaultTheme: data.defaultTheme || 'System',
      enabledThemes: parseJsonArray(data.enabledThemes, [...THEMES])
    }

    originalData.value = JSON.parse(JSON.stringify(formData.value))
    configLoaded.value = true
  } catch (error) {
    console.error('Failed to load site config:', error)
    showNotification(locale.value?.loadFailed || '系统设置加载失败', 'error')
  } finally {
    loading.value = false
  }
}

// 保存配置
const saveConfig = async () => {
  if (!can('system-settings:write') || !configLoaded.value || loading.value || saving.value || uploadingImage.value) return
  try {
    if (canManageSensitiveSettings.value) {
      if (!formData.value.enabledThemes.includes(formData.value.defaultTheme)) {
        showNotification(locale.value?.defaultThemeMustBeEnabled || '默认主题必须处于启用状态', 'error')
        return
      }
      if (formData.value.enabledThemes.includes('System') && (!formData.value.enabledThemes.includes('ClassicDark') || !formData.value.enabledThemes.includes('ClassicLight'))) {
        showNotification(locale.value?.systemThemeRequiresBothClassic || '启用跟随系统时，经典深色和经典浅色必须同时启用', 'error')
        return
      }
    }
    saving.value = true
    const schoolLogoHomeDarkUrl = (formData.value.schoolLogoHomeDarkUrl || '').trim()
    const schoolLogoHomeLightUrl = schoolLogoHomeDarkUrl
      ? (formData.value.schoolLogoHomeLightUrl || '').trim()
      : ''
    // 与服务端口径一致：仅在启用时提交，且提交 trim 后的值，避免刷新前显示与库不一致
    const customCssDraft = trimCustomCss(formData.value.customCss)
    const configToSave = {
      ...formData.value,
      ...(formData.value.customCssEnabled ? { customCss: customCssDraft } : {}),
      legalConsentDocuments: JSON.stringify(formData.value.legalConsentDocuments),
      esaCaptchaScenes: JSON.stringify(formData.value.esaCaptchaScenes),
      schoolLogoHomeUrl: joinThemeLogoUrl(
        schoolLogoHomeDarkUrl,
        schoolLogoHomeLightUrl
      ),
      siteTitle: (formData.value.siteTitle || '').trim() || locale.value?.defaultSiteTitle || 'VoiceHub',
      siteLogoUrl: (formData.value.siteLogoUrl || '').trim() || '/favicon.ico',
      submissionGuidelines:
        (formData.value.submissionGuidelines || '').trim() || defaultSubmissionGuidelines.value,
      // 确保根据限额类型处理空值
      dailySubmissionLimit:
        activeLimitTab.value === 'daily' ? formData.value.dailySubmissionLimit : null,
      weeklySubmissionLimit:
        activeLimitTab.value === 'weekly' ? formData.value.weeklySubmissionLimit : null,
      monthlySubmissionLimit:
        activeLimitTab.value === 'monthly' ? formData.value.monthlySubmissionLimit : null,
      // 全站总量限额按周期独立提交，留空提交 null
      enableGlobalSubmissionLimit: !!formData.value.enableGlobalSubmissionLimit,
      globalDailySubmissionLimit: normalizeGlobalSubmissionLimit(
        formData.value.globalDailySubmissionLimit
      ),
      globalWeeklySubmissionLimit: normalizeGlobalSubmissionLimit(
        formData.value.globalWeeklySubmissionLimit
      ),
      globalMonthlySubmissionLimit: normalizeGlobalSubmissionLimit(
        formData.value.globalMonthlySubmissionLimit
      ),
      ...(canManageSensitiveSettings.value
        ? {
            defaultTheme: formData.value.defaultTheme,
            enabledThemes: JSON.stringify(formData.value.enabledThemes)
          }
        : {})
    }
    // 超管专属字段不提交，避免普通管理员保存整表单被接口拒绝
    const requestPayload = canManageSensitiveSettings.value
      ? { ...configToSave }
      : stripSuperAdminOnlySettingFields(configToSave)
    for (const field of ORGANIZATION_LABEL_FIELDS) {
      if (!canManageOrganizationLabels.value || configToSave[field] === originalData.value?.[field]) delete requestPayload[field]
    }
    if (configToSave.broadcastEnhancedSafety === originalData.value?.broadcastEnhancedSafety) {
      delete requestPayload.broadcastEnhancedSafety
    }
    delete requestPayload.schoolLogoHomeDarkUrl
    delete requestPayload.schoolLogoHomeLightUrl
    // 关闭开关时不提交该键：库里遗留的超限值不应让整表单被接口拒绝
    if (!formData.value.customCssEnabled) delete requestPayload.customCss

    const response = await fetch('/api/admin/system-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(requestPayload)
    })

    if (!response.ok) {
      let message = locale.value?.saveFailed || '系统设置保存失败'
      try {
        const errorData = await response.json()
        console.error('Site config API error response:', errorData)
        // 统一走 localize：按错误码查词典得到当前语言的具体文案，避免英文界面泄漏中文
        message = localizeServerError(errorData, locale.value?.saveFailed || '系统设置保存失败')
      } catch (parseError) {
        console.error('Failed to parse site config API error:', parseError)
      }
      throw new Error(message)
    }

    saveSuccess.value = true
    // 读取后端返回的权威设置（含自动补全的北京时间条款日期），避免前端自行按本地时区补日期
    let savedSettings = null
    try {
      savedSettings = await response.json()
    } catch {
      savedSettings = null
    }
    formData.value = {
      ...formData.value,
      siteTitle: configToSave.siteTitle,
      broadcastEnhancedSafety: savedSettings?.broadcastEnhancedSafety ?? formData.value.broadcastEnhancedSafety,
      organizationLabelZh: savedSettings?.organizationLabelZh ?? formData.value.organizationLabelZh,
      organizationLabelEn: savedSettings?.organizationLabelEn ?? formData.value.organizationLabelEn,
      siteLogoUrl: configToSave.siteLogoUrl,
      ...(formData.value.customCssEnabled ? { customCss: customCssDraft } : {}),
      legalConsentUpdatedDate:
        savedSettings && typeof savedSettings.legalConsentUpdatedDate === 'string'
          ? savedSettings.legalConsentUpdatedDate
          : formData.value.legalConsentUpdatedDate
    }
    originalData.value = JSON.parse(JSON.stringify(formData.value))
    localStorage.setItem('voicehub.telemetryEnabled', configToSave.telemetryEnabled ? 'true' : 'false')
    // 刷新前端模块级缓存，避免首页等页面继续使用旧配置
    await refreshSiteConfig()
    showNotification(locale.value?.saveSuccess || '系统设置已保存', 'success')

    setTimeout(() => {
      saveSuccess.value = false
    }, 3000)
  } catch (error) {
    console.error('Failed to save site config:', error)
    let message = locale.value?.saveFailedRetry || '系统设置保存失败，请稍后重试'
    if (error?.message) {
      message = localizeServerError(error, error.message)
    }
    showNotification(message, 'error')
  } finally {
    saving.value = false
  }
}

// 处理限额类型变化
const handleLimitTypeChange = (type) => {
  activeLimitTab.value = type
  const limits = {
    daily: { key: 'dailySubmissionLimit', default: 5 },
    weekly: { key: 'weeklySubmissionLimit', default: 20 },
    monthly: { key: 'monthlySubmissionLimit', default: 50 }
  }

  // 如果当前类型的限额为 null，则设置默认值
  const targetLimit = limits[type]
  if (formData.value[targetLimit.key] === null) {
    formData.value[targetLimit.key] = targetLimit.default
  }
}

// 重置表单
const resetForm = () => {
  if (loading.value || saving.value || uploadingImage.value) return
  formData.value = JSON.parse(JSON.stringify(originalData.value))
  syncActiveLimitTab(formData.value)
}

onMounted(loadConfig)
</script>

<style scoped>
input::-webkit-outer-spin-button,
input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

input[type='number'] {
  -moz-appearance: textfield;
}

.legal-consent-panel { grid-column: 1 / -1; padding: 24px; border: 1px solid var(--border-secondary); border-radius: 16px; background: var(--bg-secondary-40); box-shadow: var(--shadow-xl); }
.legal-consent-header { display:flex; align-items:flex-start; justify-content:space-between; gap:24px; padding-bottom:18px; border-bottom:1px solid var(--border-secondary); }
.legal-consent-heading { min-width: 0; }
.legal-mode-switch { position: relative; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; padding: 4px; border: 1px solid var(--border-secondary); border-radius: 10px; background: var(--bg-primary-50); overflow: hidden; }
.legal-mode-indicator { position: absolute; inset: 4px calc(50% + 2px) 4px 4px; border-radius: 7px; background: var(--primary); box-shadow: 0 3px 10px var(--primary-glow); transition: transform 260ms cubic-bezier(.22, 1, .36, 1); pointer-events: none; }
.legal-mode-indicator.is-checkbox { transform: translateX(calc(100% + 4px)); }
.legal-mode-option { position: relative; z-index: 1; min-height: 32px; border: 0; border-radius: 7px; background: transparent; color: var(--text-tertiary); font-size: 11px; font-weight: 800; cursor: pointer; transition: color 180ms ease; }
.legal-mode-option.is-active { color: var(--text-primary); }
.legal-mode-option:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
.legal-setting-hint { margin-top: 7px; color: var(--text-tertiary); font-size: 10px; line-height: 1.5; }
.legal-documents-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 24px; }
.legal-add-button { display: inline-flex; align-items: center; gap: 7px; padding: 9px 13px; border-radius: 9px; background: var(--primary); color: var(--text-primary); font-size: 11px; font-weight: 800; white-space: nowrap; transition: filter .2s ease, transform .2s ease; }
.legal-add-button:hover { filter: brightness(1.08); transform: translateY(-1px); }
.legal-document-card { margin-top: 14px; padding: 16px; border: 1px solid var(--border-secondary); border-radius: 11px; background: var(--bg-primary-50); }
.legal-document-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.legal-document-title { display: flex; align-items: center; gap: 11px; min-width: 0; }
.legal-document-icon { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; flex: 0 0 38px; border: 1px solid var(--border-secondary); border-radius: 8px; background: var(--bg-secondary); color: var(--text-tertiary); }
.legal-document-title div { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.legal-document-title strong { overflow: hidden; color: var(--text-primary); font-size: 13px; font-weight: 800; text-overflow: ellipsis; white-space: nowrap; }
.legal-document-title span { overflow: hidden; color: var(--text-tertiary); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.legal-delete-button { display: inline-flex; align-items: center; justify-content: center; padding: 6px; border: 0; color: var(--error); border-radius: 7px; background: transparent; cursor: pointer; }
.legal-delete-button:hover { background: var(--error-light); }
.legal-document-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
.legal-slug-input { display: flex; }
.legal-slug-input > span { display: inline-flex; align-items: center; padding: 0 12px; border: 1px solid var(--border-secondary); border-right: 0; border-radius: 10px 0 0 10px; background: var(--bg-secondary); color: var(--text-tertiary); font-size: 12px; }
.legal-slug-input input { min-width: 0; }
@media (max-width: 640px) {
  .legal-consent-panel { padding: 16px; }
  .legal-documents-toolbar { align-items: flex-start; flex-direction: column; }
  .legal-add-button { width: 100%; justify-content: center; }
  .legal-document-fields { grid-template-columns: 1fr; }
}
.legal-consent-header { align-items: flex-start; margin-bottom: 4px; }
.legal-consent-heading h3 { font-size: 16px; line-height: 1.35; }
.legal-consent-heading p { margin-top: 8px; font-size: 12px; line-height: 1.6; }
.legal-enable-control { display:flex; align-items:center; gap:8px; color:var(--text-tertiary); font-size:12px; font-weight:700; line-height:24px; }
.legal-enable-control .is-enabled { color:var(--primary); }
.legal-enable-control:not(:has(input:checked)) > span:first-child { color:#ef4444; }
.legal-toggle { position:relative; display:inline-flex; width:44px; height:24px; flex:0 0 44px; }
.legal-toggle input { position:absolute; opacity:0; inset:0; cursor:pointer; }
.legal-toggle i { width:44px; height:24px; border-radius:999px; background:var(--bg-tertiary); transition:.2s; }
.legal-toggle i:after { content:''; display:block; width:18px; height:18px; margin:3px; border-radius:50%; background:#fff; transition:.2s; }
.legal-toggle input:checked + i { background:var(--primary); }
.legal-toggle input:checked + i:after { transform:translateX(20px); }
.legal-consent-panel > .grid { align-items:start; column-gap:24px; margin-top:22px; }
.legal-consent-panel > .grid > div { min-width:0; }
.legal-mode-switch { min-height:38px; padding:3px; margin-top:10px !important; }
.legal-mode-option { min-height:30px; display:inline-flex; align-items:center; justify-content:center; gap:6px; font-size:12px; line-height:1; }
.legal-mode-option svg { width:14px; height:14px; flex:0 0 14px; }
.legal-setting-hint { margin-top:10px; font-size:11px; line-height:1.6; }
.legal-date-field { min-width:0; }
.legal-consent-panel > .grid { grid-template-columns:minmax(0,1fr) 240px; }
@media (max-width:640px){.legal-consent-panel > .grid{grid-template-columns:1fr}}
</style>
