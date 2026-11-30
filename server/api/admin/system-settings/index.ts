import { hasAdminPermission } from '~~/app/utils/admin-permissions'
import { db } from '~/drizzle/db'
import { systemSettings } from '~/drizzle/schema'
import { maskSystemSettingsSecrets } from './secretMask'
import { stripSuperAdminOnlySettingFields } from '~/utils/settingsPermissions'
import { MUSIC_SOURCE_PLATFORMS } from '~~/server/config/constants'
import { SYSTEM_SETTINGS_DEFAULTS } from '~~/server/utils/system-settings-defaults'
import { isAdminSettingsScope, pickScopeSettings } from '~~/server/utils/admin-settings-scope'

export default defineEventHandler(async (event) => {
  const user = event.context.user

  try {
    // 系统设置包含敏感配置，始终从数据库读取。
    const settingsResult = await db.select().from(systemSettings).limit(1)
    let settings = settingsResult[0]

    if (!settings) {
      const newSettingsResult = await db
        .insert(systemSettings)
        .values({
          ...SYSTEM_SETTINGS_DEFAULTS,
          telemetryEnabled: true,
          enablePlayTimeSelection: false,
          playSlotRequired: false,
          siteTitle: process.env.NUXT_PUBLIC_SITE_TITLE || 'VoiceHub',
          siteLogoUrl: process.env.NUXT_PUBLIC_SITE_LOGO || '/favicon.ico',
          schoolLogoHomeUrl: null,
          schoolLogoPrintUrl: null,
          siteDescription:
            process.env.NUXT_PUBLIC_SITE_DESCRIPTION || '校园广播站点歌系统 - 让你的声音被听见',
          submissionGuidelines: '请遵守校园规定，提交健康向上的歌曲。',
          icpNumber: null,
          gonganNumber: null,
          showBeianIcon: false,
          enableSubmissionLimit: false,
          dailySubmissionLimit: null,
          weeklySubmissionLimit: null,
          monthlySubmissionLimit: null,
          enableGlobalSubmissionLimit: false,
          globalDailySubmissionLimit: null,
          globalWeeklySubmissionLimit: null,
          globalMonthlySubmissionLimit: null,
          showBlacklistKeywords: false,
          enableCollaborativeSubmission: true,
          enableSubmissionRemarks: false,
          enableSubmissionRestriction: false,
          submissionRestrictionScope: 'all',
          sameSongRestrictionHours: null,
          sameArtistRestrictionHours: null,
          enabledPlatforms: JSON.stringify([...MUSIC_SOURCE_PLATFORMS]),
          platformOrder: JSON.stringify([...MUSIC_SOURCE_PLATFORMS]),
          defaultTheme: 'System',
          enabledThemes: JSON.stringify(['System', 'ClassicDark', 'ClassicLight', 'ModernLight']),
          songStorageEnabled: false,
          songStorageProvider: 'custom-s3',
          songStorageAccessMode: 'public',
          songStorageAccountId: null,
          songStorageEndpoint: null,
          songStorageRegion: null,
          songStorageBucket: null,
          songStorageAccessKey: null,
          songStorageSecretKey: null,
          songStoragePublicBaseUrl: null,
          songStoragePathPrefix: 'songs',
          songStorageMaxFileSizeMb: 100,
          songStorageAllowedExtensions: 'mp3,m4a,flac,wav,ogg,aac',
          songStoragePresignPutExpiresSeconds: 900,
          songStorageSignedUrlTtlSeconds: 43200,
          songStorageSignedContentType: true
        })
        .returning()
      settings = newSettingsResult[0]
    }

    const { rolePermissionTemplates: _rolePermissionTemplates, ...masked } = maskSystemSettingsSecrets(settings)
    const scope = event.context.adminSettingsScope
    if (isAdminSettingsScope(scope)) return pickScopeSettings(scope, masked)
    // 普通管理员不回传超管专属配置（凭据、隐私与账号安全策略）
    return hasAdminPermission(user, 'system-settings:secrets') ? masked : stripSuperAdminOnlySettingFields(masked)
  } catch (error) {
    console.error('获取系统设置失败:', error)
    throw createError({
      statusCode: 500,
      message: '获取系统设置失败'
    })
  }
})
