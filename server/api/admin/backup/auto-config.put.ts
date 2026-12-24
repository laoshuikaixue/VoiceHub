import { defineEventHandler, readBody } from 'h3'
import { z } from 'zod'
import { createApiError } from '~~/server/utils/apiError'
import { GIT_API_MODES, SERVER_ERROR_CODES } from '~~/server/config/constants'
import { db } from '~/drizzle/db'
import { systemSettings } from '~/drizzle/schema'
import { eq } from 'drizzle-orm'
import { SYSTEM_SETTINGS_DEFAULTS } from '~~/server/utils/system-settings-defaults'
import { assertSafeOutboundUrl } from '~~/server/utils/outbound-url'
import { buildRepoFilePath, parseGitRepo } from '~~/server/utils/githubGitClient'
import { getServerDate } from '~~/server/utils/serverTime'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { requireAdminRouteAccess } from '~~/server/utils/admin-route-access'

/** 备份配置结构校验 */
const backupConfigSchema = z.object({
  methods: z.object({
    s3: z.object({
      enabled: z.boolean(),
      endpoint: z.string(),
      bucket: z.string(),
      region: z.string(),
      pathPrefix: z.string(),
      accessKey: z.string(),
      secretKey: z.string().optional()
    }),
    webdav: z.object({
      enabled: z.boolean(),
      url: z.string(),
      username: z.string(),
      password: z.string().optional(),
      path: z.string()
    }),
    github: z.object({
      enabled: z.boolean(),
      apiBase: z.string(),
      repo: z.string(),
      branch: z.string(),
      path: z.string(),
      token: z.string().optional(),
      apiMode: z.enum(GIT_API_MODES).optional()
    }),
    telegram: z.object({
      enabled: z.boolean(),
      botToken: z.string().optional(),
      chatId: z.string()
    }),
    email: z.object({
      enabled: z.boolean(),
      recipient: z.string()
    })
  })
})

/** 密钥字段映射：前端留空时保留数据库中的现有值 */
const SECRET_FIELDS: Record<string, string[]> = {
  s3: ['secretKey'],
  webdav: ['password'],
  github: ['token'],
  telegram: ['botToken']
}

function mergeSecrets(incoming: any, existing: any): any {
  if (!incoming || !existing) return incoming
  const merged = JSON.parse(JSON.stringify(incoming))
  for (const [method, fields] of Object.entries(SECRET_FIELDS)) {
    if (!merged.methods?.[method] || !existing.methods?.[method]) continue
    for (const field of fields) {
      if (!merged.methods[method][field] && existing.methods[method][field]) {
        merged.methods[method][field] = existing.methods[method][field]
      }
    }
  }
  return merged
}

export default defineEventHandler(async (event) => {
  requireAdminRouteAccess(event)
  const body = await readBody(event)
  const { enabled, config } = body

  if (typeof enabled !== 'boolean') {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, 'enabled 字段必填')
  }

  // 校验 config 结构，防止畸形配置导致备份执行时崩溃
  if (config) {
    const parsed = backupConfigSchema.safeParse(config)
    if (!parsed.success) {
      throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, `备份配置结构无效: ${parsed.error.issues[0]?.message || '未知错误'}`)
    }
    // 拦截指向云元数据/内部域名的备份目标，防止 SSRF
    await assertSafeOutboundUrl(config.methods?.s3?.endpoint, 'S3 endpoint')
    await assertSafeOutboundUrl(config.methods?.webdav?.url, 'WebDAV url')
    const github = config.methods?.github
    if (github?.enabled) {
      // 启用时缺地址会让定时备份整月静默失败，不能拖到执行时才报错
      if (!github.apiBase?.trim() || !github.repo?.trim()) {
        throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '启用 Git 仓库备份必须填写 API 地址与仓库')
      }
      await assertSafeOutboundUrl(github.apiBase, 'GitHub API 地址')
      // 仓库与目录写错会让定时备份整月静默失败，保存时即拒绝
      try {
        parseGitRepo(github.repo)
        buildRepoFilePath(github.path, 'probe.json')
      } catch (error: any) {
        throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, error.message)
      }
    }
  }

  const [existing] = await db.select({
    id: systemSettings.id,
    autoBackupConfig: systemSettings.autoBackupConfig
  }).from(systemSettings).limit(1)

  // 合并密钥：前端留空时保留数据库中已有的值
  let finalConfig = config
  if (config && existing?.autoBackupConfig) {
    try {
      const existingConfig = JSON.parse(existing.autoBackupConfig)
      finalConfig = mergeSecrets(config, existingConfig)
    } catch { /* 解析失败则使用传入的 config */ }
  }

  if (!existing) {
    await db.insert(systemSettings).values({
      ...SYSTEM_SETTINGS_DEFAULTS,
      autoBackupEnabled: enabled,
      autoBackupConfig: finalConfig ? JSON.stringify(finalConfig) : null
    })
  } else {
    await db.update(systemSettings)
      .set({
        autoBackupEnabled: enabled,
        autoBackupConfig: finalConfig ? JSON.stringify(finalConfig) : null,
        updatedAt: getServerDate()
      })
      .where(eq(systemSettings.id, existing.id))
  }

  // 备份目标含密钥与地址，审计只记录启用的备份方式
  await recordAdminAudit(event, 'backup.auto-config', {
    targetType: 'system-settings',
    summary: {
      enabled,
      methodsEnabled: Object.entries<any>(finalConfig?.methods ?? {})
        .filter(([, value]) => value?.enabled)
        .map(([key]) => key)
    }
  })

  return { success: true, message: '自动备份配置已保存' }
})
