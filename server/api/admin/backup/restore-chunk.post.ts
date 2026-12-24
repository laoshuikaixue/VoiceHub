import { normalizeSubmittedTemplates } from '~~/server/utils/permission-admin'
import { hasAdminPermission, normalizePermissionTokens, PRIV_ORGANIZATION_LABEL } from '~~/app/utils/admin-permissions'
import { ORGANIZATION_LABEL_FIELDS, parseOrganizationLabel } from '~/utils/organization-labels'
import { defineEventHandler, readBody } from 'h3'
import { db } from '~/drizzle/db'
import { restorePluginRecord } from '~~/server/utils/music-source-plugins/backup'
import { quarantineStorageForRestore, restoreStorageRecord } from '~~/server/utils/storage/file-backup'
import {
  adminAuditLogs,
  apiKeyPermissions,
  apiKeys,
  apiLogs,
  cardCodeRedeemLogs,
  cardCodes,
  collaborationLogs,
  emailTemplates,
  gradeClass,
  notificationSettings,
  notifications,
  playTimes,
  requestTimes,
  schedules,
  semesters,
  songBlacklists,
  songCollaborators,
  songReplayRequests,
  songs,
  systemSettings,
  userIdentities,
  users,
  userStatusLogs,
  votes
} from '~/drizzle/schema'
import { and, eq, sql } from 'drizzle-orm'
import { restoreScheduleSongPoolRecord } from '~~/server/utils/restoreScheduleSongPool'
import { omitMaskedSystemSettingsSecrets } from '~~/server/api/admin/system-settings/secretMask'
import { restoreAstrbotBindings } from '~~/server/utils/astrbot-backup'
import { createApiError } from '~~/server/utils/apiError'
import { clearDefaultPlayTime } from '~~/server/utils/play-time-default'
import { readBroadcastPolicyBackup } from '~~/server/utils/play-slot'
import { prepareBroadcastSafetyChange } from '~~/server/services/broadcastPlayback'
import { validateThemeConfig } from '~~/server/utils/theme-config'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { normalizeScheduleVisibilitySettings } from '~~/server/utils/system-settings-defaults'
import { getServerDate } from '~~/server/utils/serverTime'
import { restoreCardCodeAssignmentRecord, syncRestoredCardCodeAssignment } from '~~/server/utils/card-code-backup'
import { syncAllSequences } from '~~/server/utils/sequence-sync'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { sanitizeRestoredStorageKey } from '~~/server/utils/storage/song-storage'
import { normalizeRequestTimeAcceptMode, normalizeRequestTimePriority } from '~~/app/utils/requestTime'
import { requireAdminRouteAccess } from '~~/server/utils/admin-route-access'
import {
  assertCanRestoreRoleTemplates,
  assertCanRestoreUserRecord
} from '~~/server/utils/backup-restore-policy'

export default defineEventHandler(async (event) => {
  const user = requireAdminRouteAccess(event)

  const body = await readBody(event)
  const {
    tableName,
    records,
    mappings,
    restoreBatchId,
    mode = 'merge',
    overwriteSuperAdmin = false,
    hasSuperAdminInBackup = false
  } = body

  if (overwriteSuperAdmin && user.role !== 'SUPER_ADMIN') {
    throw createApiError(403, SERVER_ERROR_CODES.COMMON_INSUFFICIENT_PERMISSION, '仅超级管理员可以覆盖超级管理员账号数据')
  }

  if (!tableName || !records || !Array.isArray(records)) {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '无效的请求参数')
  }

  await quarantineStorageForRestore()
  // 转换映射对象为Map
  const userIdMapping = new Map(
    Object.entries(mappings?.users || {}).map(([k, v]) => [Number(k), Number(v)])
  )
  const songIdMapping = new Map(
    Object.entries(mappings?.songs || {}).map(([k, v]) => [Number(k), Number(v)])
  )
  const cardCodeIdMapping = new Map(
    Object.entries(mappings?.cardCodes || {}).map(([k, v]) => [Number(k), Number(v)])
  )
  // API Key 的 id 为 uuid，映射键值保持字符串
  const apiKeyIdMapping = new Map(
    Object.entries(mappings?.apiKeys || {}).map(([k, v]) => [String(k), String(v)])
  )
  const preservedSuperAdminIds = new Set(
    (mappings?.meta?.preservedSuperAdminIds || []).map((id: any) => Number(id))
  )
  const temporaryPreservedUserId = mappings?.meta?.temporaryPreservedUserId
    ? Number(mappings.meta.temporaryPreservedUserId)
    : null
  // 备份最大用户ID之后预留的新ID，供与临时保留管理员冲突的记录使用
  const reservedUserIdRaw = Number(mappings?.meta?.reservedUserId)
  const reservedUserId =
    Number.isInteger(reservedUserIdRaw) && reservedUserIdRaw > 0 ? reservedUserIdRaw : null
  const shouldOverwriteSuperAdmin = overwriteSuperAdmin && hasSuperAdminInBackup

  const newMappings: {
    users: Record<string, any>
    songs: Record<string, any>
    cardCodes: Record<string, any>
    apiKeys: Record<string, any>
  } = {
    users: {},
    songs: {},
    cardCodes: {},
    apiKeys: {}
  }

  const stats: {
    processed: number
    created: number
    updated: number
    errors: number
    warnings: string[]
  } = {
    processed: 0,
    created: 0,
    updated: 0,
    errors: 0,
    warnings: []
  }

  console.log(`处理批次: ${tableName}, ${records.length} 条记录`)

  for (const record of records) {
    try {
      await db.transaction(async (tx) => {
        switch (tableName) {
          case 'storageFiles':
          case 'storageFileReferences':
          case 'storageCleanupJobs':
            await restoreStorageRecord(tx, tableName, record, songIdMapping)
            stats.created++
            break
          case 'musicSourcePlugins':
          case 'musicSourcePluginRevisions':
          case 'musicSourceConfigState':
            await restorePluginRecord(tx, tableName, record)
            stats.created++
            break
          case 'users': {
            const buildUserData = (includePassword = false) => {
              const userData: any = {}
              const userFields = [
                'username',
                'name',
                'grade',
                'class',
                'role',
                'email',
                'emailVerified',
                'lastLoginIp',
                'meowNickname',
                'forcePasswordChange',
                'status',
                'statusChangedBy',
                'remark',
                'avatarProvider',
                'avatarProviderUserId',
                'legalConsentVersion',
                'permissions'
              ]
              const dateFields = [
                'createdAt',
                'updatedAt',
                'lastLogin',
                'passwordChangedAt',
                'meowBoundAt',
                'statusChangedAt',
                'legalConsentAt'
              ]

              userFields.forEach((field) => {
                if (record.hasOwnProperty(field)) {
                  if (field === 'role') {
                    if (!['USER', 'SONG_ADMIN', 'ADMIN', 'SUPER_ADMIN'].includes(record[field])) {
                      userData[field] = 'USER'
                    } else {
                      userData[field] = record[field]
                    }
                  } else if (field === 'permissions') {
                    // 仅接受权限码数组，非法值按「跟随角色模板」丢弃
                    userData[field] = Array.isArray(record[field]) ? normalizePermissionTokens(record[field]) : null
                  } else {
                    userData[field] = record[field]
                  }
                }
              })

              dateFields.forEach((field) => {
                if (record.hasOwnProperty(field) && record[field]) {
                  userData[field] = new Date(record[field])
                } else if (record.hasOwnProperty(field)) {
                  userData[field] = null
                }
              })

              if (includePassword && record.hasOwnProperty('password')) {
                userData.password = record.password
              }

              return userData
            }

            let createdUser: any
            if (mode === 'merge') {
              const existingUser = await tx.query.users.findFirst({
                where: eq(users.username, record.username)
              })

              if (existingUser) {
                const isProtectedTarget =
                  existingUser.role === 'SUPER_ADMIN' ||
                  preservedSuperAdminIds.has(Number(existingUser.id))
                if (!shouldOverwriteSuperAdmin && isProtectedTarget) {
                  if (record.id) newMappings.users[record.id] = existingUser.id
                  stats.updated++
                  break
                }
                assertCanRestoreUserRecord(user, record, {
                  existingTargetRole: existingUser.role
                })
                createdUser = (
                  await tx
                    .update(users)
                    .set(buildUserData(false))
                    .where(eq(users.username, record.username))
                    .returning()
                )[0]
                stats.updated++
              } else {
                if (!shouldOverwriteSuperAdmin && record.role === 'SUPER_ADMIN') {
                  stats.updated++
                  break
                }
                assertCanRestoreUserRecord(user, record)
                try {
                  const existingUserWithId = await tx.query.users.findFirst({
                    where: eq(users.id, record.id)
                  })

                  if (existingUserWithId) {
                    createdUser = (
                      await tx.insert(users).values(buildUserData(true)).returning()
                    )[0]
                  } else {
                    createdUser = (
                      await tx
                        .insert(users)
                        .values({
                          ...buildUserData(true),
                          id: record.id
                        })
                        .returning()
                    )[0]
                  }
                } catch (error: any) {
                  console.warn(`用户 ${record.username} 使用原始ID创建失败，使用自动生成ID`)
                  createdUser = (await tx.insert(users).values(buildUserData(true)).returning())[0]
                }
                stats.created++
              }
            } else {
              if (
                shouldOverwriteSuperAdmin &&
                temporaryPreservedUserId &&
                Number(record.id) === temporaryPreservedUserId
              ) {
                // 临时保留的当前管理员仍占用原ID，改用预留ID插入，避免主键冲突及被后续记录覆盖
                let newUserId = reservedUserId
                if (!newUserId) {
                  const [maxRow] = await tx
                    .select({ maxId: sql<number>`COALESCE(MAX(${users.id}), 0)` })
                    .from(users)
                  newUserId = Number(maxRow?.maxId ?? 0) + 1
                }
                createdUser = (
                  await tx
                    .insert(users)
                    .values({ ...buildUserData(true), id: newUserId })
                    .returning()
                )[0]
                stats.created++
                if (record.id && createdUser?.id) {
                  newMappings.users[record.id] = createdUser.id
                }
                break
              }

              const isBackupSuperAdminRecord =
                record.role === 'SUPER_ADMIN' || preservedSuperAdminIds.has(Number(record.id))
              if (!shouldOverwriteSuperAdmin && isBackupSuperAdminRecord) {
                if (record.id) {
                  const existingUserWithId = await tx.query.users.findFirst({
                    where: eq(users.id, record.id)
                  })
                  if (existingUserWithId) {
                    newMappings.users[record.id] = existingUserWithId.id
                  }
                }
                stats.updated++
                break
              }

              const existingUserWithId = await tx.query.users.findFirst({
                where: eq(users.id, record.id)
              })

              if (existingUserWithId) {
                assertCanRestoreUserRecord(user, record, {
                  existingTargetRole: existingUserWithId.role
                })
                createdUser = (
                  await tx
                    .update(users)
                    .set(buildUserData(true))
                    .where(eq(users.id, record.id))
                    .returning()
                )[0]
                stats.updated++
              } else {
                assertCanRestoreUserRecord(user, record)
                createdUser = (
                  await tx
                    .insert(users)
                    .values({
                      ...buildUserData(true),
                      id: record.id
                    })
                    .returning()
                )[0]
                stats.created++
              }
            }

            await restoreAstrbotBindings(tx, createdUser.id, record)
            if (record.id && createdUser.id) {
              newMappings.users[record.id] = createdUser.id
            }
            break
          }

          case 'userIdentities': {
            let validIdentityUserId = record.userId
            if (record.userId) {
              const mappedUserId = userIdMapping.get(record.userId)
              if (mappedUserId) {
                validIdentityUserId = mappedUserId
              } else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.userId)
                })
                if (!userExists) {
                  console.warn(`身份关联记录的用户ID ${record.userId} 不存在，跳过`)
                  return
                }
              }
            } else {
              return
            }

            const identityData = {
              userId: validIdentityUserId,
              provider: record.provider,
              providerUserId: record.providerUserId,
              providerUsername: record.providerUsername,
              avatar: record.avatar || null,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate()
            }

            if (
              !shouldOverwriteSuperAdmin &&
              preservedSuperAdminIds.has(Number(validIdentityUserId))
            ) {
              stats.updated++
              break
            }

            if (mode === 'merge') {
              await tx
                .insert(userIdentities)
                .values(identityData)
                .onConflictDoUpdate({
                  target: [userIdentities.provider, userIdentities.providerUserId],
                  set: identityData
                })
              stats.updated++
            } else if (record.id) {
              const existingIdentityWithId = await tx.query.userIdentities.findFirst({
                where: eq(userIdentities.id, record.id)
              })

              if (existingIdentityWithId) {
                await tx
                  .update(userIdentities)
                  .set(identityData)
                  .where(eq(userIdentities.id, record.id))
                stats.updated++
              } else {
                await tx.insert(userIdentities).values({
                  ...identityData,
                  id: record.id
                })
                stats.created++
              }
            } else {
              await tx.insert(userIdentities).values(identityData)
              stats.created++
            }
            break
          }

          case 'userStatusLogs': {
            let validUserId = record.userId
            if (record.userId) {
              const mappedUserId = userIdMapping.get(record.userId)
              if (mappedUserId) {
                validUserId = mappedUserId
              } else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.userId)
                })
                if (!userExists) {
                  console.warn(`用户状态日志的用户ID ${record.userId} 不存在，跳过`)
                  return
                }
              }
            } else {
              return
            }

            const userStatusLogData = {
              userId: validUserId,
              username: record.username ?? null,
              name: record.name ?? null,
              oldStatus: record.oldStatus || record.previousStatus || null,
              newStatus: record.newStatus,
              reason: record.reason || null,
              operatorId: record.operatorId || record.changedBy || null,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate()
            }

            if (mode === 'merge') {
              await tx.insert(userStatusLogs).values(userStatusLogData)
              stats.created++
            } else {
              if (record.id) {
                const existingLog = await tx.query.userStatusLogs.findFirst({
                  where: eq(userStatusLogs.id, record.id)
                })

                if (existingLog) {
                  await tx
                    .update(userStatusLogs)
                    .set(userStatusLogData)
                    .where(eq(userStatusLogs.id, record.id))
                  stats.updated++
                } else {
                  await tx.insert(userStatusLogs).values({
                    ...userStatusLogData,
                    id: record.id
                  })
                  stats.created++
                }
              } else {
                await tx.insert(userStatusLogs).values(userStatusLogData)
                stats.created++
              }
            }
            break
          }

          case 'cardCodes': {
            const cardCodeData: any = {}
            const cardCodeFields = ['code', 'status', 'note']
            cardCodeFields.forEach((field) => {
              if (record.hasOwnProperty(field)) {
                cardCodeData[field] = record[field]
              }
            })

            if (!cardCodeData.code) return

            const mapUserId = async (field: 'lockedBy' | 'redeemedBy' | 'assignedTo') => {
              if (!record[field]) return null
              const mappedUserId = userIdMapping.get(record[field])
              if (mappedUserId) return mappedUserId
              if (mode === 'merge') return null
              const userExists = await tx.query.users.findFirst({
                where: eq(users.id, record[field])
              })
              return userExists ? record[field] : null
            }

            cardCodeData.lockedBy = await mapUserId('lockedBy')
            cardCodeData.redeemedBy = await mapUserId('redeemedBy')
            // 恢复点歌券持有人。
            cardCodeData.assignedTo = await mapUserId('assignedTo')
            cardCodeData.assignedAt = record.assignedAt ? new Date(record.assignedAt) : null
            cardCodeData.lockedAt = record.lockedAt ? new Date(record.lockedAt) : null
            cardCodeData.redeemedAt = record.redeemedAt ? new Date(record.redeemedAt) : null
            cardCodeData.createdAt = record.createdAt ? new Date(record.createdAt) : getServerDate()
            cardCodeData.updatedAt = record.updatedAt ? new Date(record.updatedAt) : getServerDate()

            let restoredCardCode
            if (mode === 'merge') {
              const existing = await tx.query.cardCodes.findFirst({
                where: eq(cardCodes.code, cardCodeData.code)
              })
              if (existing) {
                restoredCardCode = (
                  await tx
                    .update(cardCodes)
                    .set(cardCodeData)
                    .where(eq(cardCodes.id, existing.id))
                    .returning()
                )[0]
                stats.updated++
              } else {
                restoredCardCode = (await tx.insert(cardCodes).values(cardCodeData).returning())[0]
                stats.created++
              }
            } else {
              const existing = await tx.query.cardCodes.findFirst({
                where: eq(cardCodes.id, record.id)
              })
              if (existing) {
                restoredCardCode = (
                  await tx
                    .update(cardCodes)
                    .set(cardCodeData)
                    .where(eq(cardCodes.id, record.id))
                    .returning()
                )[0]
                stats.updated++
              } else {
                restoredCardCode = (
                  await tx
                    .insert(cardCodes)
                    .values({ ...cardCodeData, id: record.id })
                    .returning()
                )[0]
                stats.created++
              }
            }

            if (record.id && restoredCardCode?.id) {
              newMappings.cardCodes[record.id] = restoredCardCode.id
            }
            if (mode === 'merge' && restoredCardCode) {
              await syncRestoredCardCodeAssignment(tx, restoredCardCode)
            }
            break
          }

          case 'songs': {
            let validRequesterId = record.requesterId
            let validPreferredPlayTimeId = record.preferredPlayTimeId

            if (record.requesterId) {
              const mappedUserId = userIdMapping.get(record.requesterId)
              if (mappedUserId) {
                validRequesterId = mappedUserId
              } else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.requesterId)
                })
                if (!userExists) {
                  console.warn(`歌曲请求者ID ${record.requesterId} 不存在，跳过`)
                  return
                }
              }
            } else {
              return
            }

            if (record.preferredPlayTimeId) {
              const playTimeExists = await tx.query.playTimes.findFirst({
                where: eq(playTimes.id, record.preferredPlayTimeId)
              })
              if (!playTimeExists) {
                validPreferredPlayTimeId = null
              }
            }

            let validCardCodeId = record.cardCodeId || null
            if (record.cardCodeId) {
              const mappedCardCodeId = cardCodeIdMapping.get(record.cardCodeId)
              if (mappedCardCodeId) {
                validCardCodeId = mappedCardCodeId
              } else {
                const cardCodeExists = await tx.query.cardCodes.findFirst({
                  where: eq(cardCodes.id, record.cardCodeId)
                })
                if (!cardCodeExists) {
                  validCardCodeId = null
                }
              }
            }

            const songData: any = {
              requesterId: validRequesterId,
              preferredPlayTimeId: validPreferredPlayTimeId,
              cardCodeId: validCardCodeId,
              played: record.hasOwnProperty('played') ? record.played : false
            }

            const songFields = [
              'title',
              'artist',
              'semester',
              'cover',
              'storageKey',
              'musicPlatform',
              'musicId',
              'musicSourceData',
              'durationSeconds',
              'submissionNote',
              'submissionNotePublic',
              'submissionNotePublicStatus',
              'preferredPlayDate'
            ]
            songFields.forEach((field) => {
              if (record.hasOwnProperty(field)) {
                songData[field] = record[field]
              }
            })
            // 备份是外部产物：storageKey 仅接受合法对象 key
            if (songData.storageKey !== undefined) {
              songData.storageKey = sanitizeRestoredStorageKey(songData.storageKey)
            }

            if (record.playedAt) songData.playedAt = new Date(record.playedAt)
            else songData.playedAt = null

            if (record.createdAt) songData.createdAt = new Date(record.createdAt)
            else songData.createdAt = getServerDate()

            if (record.updatedAt) songData.updatedAt = new Date(record.updatedAt)
            else songData.updatedAt = getServerDate()

            let createdSong: any
            if (mode === 'merge') {
              const existingSong = await tx.query.songs.findFirst({
                where: and(eq(songs.title, record.title), eq(songs.artist, record.artist))
              })

              if (existingSong) {
                createdSong = (
                  await tx
                    .update(songs)
                    .set(songData)
                    .where(eq(songs.id, existingSong.id))
                    .returning()
                )[0]
                stats.updated++
              } else {
                try {
                  const existingSongWithId = await tx.query.songs.findFirst({
                    where: eq(songs.id, record.id)
                  })

                  if (existingSongWithId) {
                    createdSong = (await tx.insert(songs).values(songData).returning())[0]
                  } else {
                    createdSong = (
                      await tx
                        .insert(songs)
                        .values({
                          ...songData,
                          id: record.id
                        })
                        .returning()
                    )[0]
                  }
                } catch (error: any) {
                  createdSong = (await tx.insert(songs).values(songData).returning())[0]
                }
                stats.created++
              }
            } else {
              const existingSongWithId = await tx.query.songs.findFirst({
                where: eq(songs.id, record.id)
              })

              if (existingSongWithId) {
                createdSong = (
                  await tx.update(songs).set(songData).where(eq(songs.id, record.id)).returning()
                )[0]
                stats.updated++
              } else {
                createdSong = (
                  await tx
                    .insert(songs)
                    .values({
                      ...songData,
                      id: record.id
                    })
                    .returning()
                )[0]
                stats.created++
              }
            }

            if (record.id && createdSong.id) {
              newMappings.songs[record.id] = createdSong.id
            }
            break
          }

          case 'playTimes': {
            const playTimeData: any = readBroadcastPolicyBackup(record)
            const playTimeFields = ['name', 'startTime', 'endTime', 'description', 'weekdays']
            playTimeFields.forEach((field) => {
              if (record.hasOwnProperty(field)) {
                playTimeData[field] = record[field]
              }
            })
            playTimeData.enabled = record.hasOwnProperty('enabled') ? record.enabled : true

            // 默认播出时段：备份含该字段才恢复。为 true 时先清空现有默认，
            // 避免与部分唯一索引冲突；备份内出现多条时以最后一条为准。
            if (record.hasOwnProperty('isDefault')) {
              // 不变式：默认时段必须启用，停用行钳位为 false，防手工编辑的备份落库后默认静默失效
              const wantsDefault = record.isDefault === true && playTimeData.enabled === true
              if (wantsDefault) {
                await clearDefaultPlayTime(tx)
              }
              playTimeData.isDefault = wantsDefault
            }

            if (mode === 'merge') {
              const existingPlayTime = await tx.query.playTimes.findFirst({
                where: eq(playTimes.name, record.name)
              })

              if (existingPlayTime) {
                await tx
                  .update(playTimes)
                  .set(playTimeData)
                  .where(eq(playTimes.id, existingPlayTime.id))
                stats.updated++
              } else {
                await tx.insert(playTimes).values(playTimeData)
                stats.created++
              }
            } else {
              const existingPlayTimeWithId = await tx.query.playTimes.findFirst({
                where: eq(playTimes.id, record.id)
              })

              if (existingPlayTimeWithId) {
                await tx.update(playTimes).set(playTimeData).where(eq(playTimes.id, record.id))
                stats.updated++
              } else {
                await tx.insert(playTimes).values({
                  ...playTimeData,
                  id: record.id
                })
                stats.created++
              }
            }
            break
          }

          case 'requestTimes': {
            if (!record.name || !record.startTime || !record.endTime) {
              stats.warnings.push(`requestTimes 记录 ${record.id ?? ''} 缺少必填字段，已跳过`)
              break
            }

            const requestTimeData: any = {
              name: record.name,
              startTime: new Date(record.startTime),
              endTime: new Date(record.endTime),
              enabled: record.enabled !== undefined ? record.enabled : true,
              description: record.description || null,
              priority: normalizeRequestTimePriority(record.priority),
              acceptMode: normalizeRequestTimeAcceptMode(record.acceptMode),
              expected: record.expected || 0,
              accepted: record.accepted || 0,
              past: record.past !== undefined ? record.past : false,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate(),
              updatedAt: record.updatedAt ? new Date(record.updatedAt) : getServerDate()
            }

            if (mode === 'merge') {
              const existingRequestTime = await tx.query.requestTimes.findFirst({
                where: eq(requestTimes.name, requestTimeData.name)
              })
              if (existingRequestTime) {
                await tx
                  .update(requestTimes)
                  .set(requestTimeData)
                  .where(eq(requestTimes.id, existingRequestTime.id))
                stats.updated++
              } else {
                await tx.insert(requestTimes).values(requestTimeData)
                stats.created++
              }
            } else {
              const existingRequestTimeWithId = await tx.query.requestTimes.findFirst({
                where: eq(requestTimes.id, record.id)
              })

              if (existingRequestTimeWithId) {
                await tx
                  .update(requestTimes)
                  .set(requestTimeData)
                  .where(eq(requestTimes.id, record.id))
                stats.updated++
              } else {
                await tx.insert(requestTimes).values({
                  ...requestTimeData,
                  id: record.id
                })
                stats.created++
              }
            }
            break
          }

          case 'semesters': {
            const semesterData: any = {}
            const semesterFields = ['name']
            semesterFields.forEach((field) => {
              if (record.hasOwnProperty(field)) {
                semesterData[field] = record[field]
              }
            })
            semesterData.isActive = record.hasOwnProperty('isActive') ? record.isActive : false
            if (record.createdAt) semesterData.createdAt = new Date(record.createdAt)

            if (mode === 'merge') {
              const existingSemester = await tx.query.semesters.findFirst({
                where: eq(semesters.name, semesterData.name)
              })
              if (existingSemester) {
                await tx
                  .update(semesters)
                  .set(semesterData)
                  .where(eq(semesters.id, existingSemester.id))
                stats.updated++
              } else {
                await tx.insert(semesters).values(semesterData)
                stats.created++
              }
            } else {
              const existing = await tx.query.semesters.findFirst({
                where: eq(semesters.id, record.id)
              })
              if (existing) {
                await tx.update(semesters).set(semesterData).where(eq(semesters.id, record.id))
                stats.updated++
              } else {
                await tx.insert(semesters).values({ ...semesterData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'gradeClass': {
            const gradeClassData: any = {}
            const gradeClassFields = ['grade', 'class']
            gradeClassFields.forEach((field) => {
              if (record.hasOwnProperty(field)) {
                gradeClassData[field] =
                  typeof record[field] === 'string' ? record[field].trim() : record[field]
              }
            })
            // 空行直接跳过，避免空值配置行锁死配置优先校验
            if (!gradeClassData.grade || !gradeClassData.class) {
              stats.warnings.push(`gradeClass 记录 ${record.id ?? ''} 年级或班级为空，已跳过`)
              break
            }

            if (mode === 'merge') {
              const existingGradeClass = await tx.query.gradeClass.findFirst({
                where: and(
                  eq(gradeClass.grade, gradeClassData.grade),
                  eq(gradeClass.class, gradeClassData.class)
                )
              })
              if (!existingGradeClass) {
                await tx.insert(gradeClass).values(gradeClassData)
                stats.created++
              }
            } else {
              const existing = await tx.query.gradeClass.findFirst({
                where: eq(gradeClass.id, record.id)
              })
              if (!existing) {
                await tx.insert(gradeClass).values({ ...gradeClassData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'systemSettings': {
            if (hasAdminPermission(user, PRIV_ORGANIZATION_LABEL)) {
              for (const field of ORGANIZATION_LABEL_FIELDS) {
                if (!Object.hasOwn(record, field)) continue
                const label = parseOrganizationLabel(record[field])
                if (label !== null) record[field] = label
                else delete record[field]
              }
            } else {
              for (const field of ORGANIZATION_LABEL_FIELDS) delete record[field]
            }
            let systemSettingsData: any = {}
            const fields = [
              'enablePlayTimeSelection',
              'playSlotRequired',
              'instanceId',
              'defaultTheme',
              'enabledThemes',
              'telemetryEnabled',
              'siteTitle',
              ...ORGANIZATION_LABEL_FIELDS,
              'siteLogoUrl',
              'broadcastEnhancedSafety',
              'schoolLogoHomeUrl',
              'schoolLogoPrintUrl',
              'siteDescription',
              'submissionGuidelines',
              'icpNumber',
              'gonganNumber',
              'showBeianIcon',
              'enableSubmissionLimit',
              'dailySubmissionLimit',
              'weeklySubmissionLimit',
              'monthlySubmissionLimit',
              'enableGlobalSubmissionLimit',
              'globalDailySubmissionLimit',
              'globalWeeklySubmissionLimit',
              'globalMonthlySubmissionLimit',
              'scheduleDaysBeforeEnabled',
              'scheduleDaysBefore',
              'scheduleDaysAfterEnabled',
              'scheduleDaysAfter',
              'showBlacklistKeywords',
              'hideStudentInfo',
              'allowAnonymousSubmission',
              'enableReplayRequests',
              'enableCollaborativeSubmission',
              'enableSubmissionRemarks',
              'enableCardCodeRequests',
              'requireCardCodeForRequests',
              'enableCardCodeLimitBypass',
              'enableSubmissionRestriction',
              'submissionRestrictionScope',
              'sameSongRestrictionHours',
              'sameArtistRestrictionHours',
              'enableRequestTimeLimitation',
              'forceBlockAllRequests',
              'forcePasswordChangeOnFirstLogin',
              'smtpEnabled',
              'smtpHost',
              'smtpPort',
              'smtpSecure',
              'smtpUsername',
              'smtpPassword',
              'smtpFromEmail',
              'smtpFromName',
              'astrbotEnabled',
              'astrbotPlatforms',
              'astrbotBaseUrl',
              'astrbotToken',
              'astrbotBroadcastEnabled',
              'astrbotGroupTargets',
              'astrbotGroupEvents',
              'astrbotGroupThrottle',
              'astrbotPushMode',
              'astrbotWeeklyConfig',
              'allowOAuthRegistration',
              'allowRegister',
              'registerRequiresApproval',
                'registerEmailRequired',
              'registerRequiresGradeClass',
              'oauthRegisterRequiresApproval',
              'submissionNoteRequiresApproval',
              'oauthRedirectUri',
              'oauthStateSecret',
              'oauthProviders',
              'githubOAuthEnabled',
              'githubClientId',
              'githubClientSecret',
              'casdoorOAuthEnabled',
              'casdoorServerUrl',
              'casdoorClientId',
              'casdoorClientSecret',
              'casdoorOrganizationName',
              'googleOAuthEnabled',
              'googleClientId',
              'googleClientSecret',
              'aggregateOAuthEnabled',
              'aggregateOAuthAppId',
              'aggregateOAuthAppKey',
              'aggregateOAuthLoginType',
              'aggregateOAuthEndpoint',
              'customOAuthEnabled',
              'customOAuthDisplayName',
              'customOAuthAuthorizeUrl',
              'customOAuthTokenUrl',
              'customOAuthUserInfoUrl',
              'customOAuthScope',
              'customOAuthClientId',
              'customOAuthClientSecret',
              'customOAuthUserIdField',
              'customOAuthUsernameField',
              'customOAuthNameField',
              'customOAuthEmailField',
              'customOAuthAvatarField',
              'captchaEnabled',
              'captchaMaxFailures',
              'captchaProvider',
              'turnstileSiteKey',
              'turnstileSecretKey',
              'esaCaptchaPrefix',
              'esaCaptchaScenes',
              'esaCaptchaRegion',
              'autoBackupEnabled',
              'autoBackupConfig',
              'statisticsCodeEnabled',
              'statisticsCode',
              'customCssEnabled',
              'customCss',
              'legalConsentEnabled',
              'legalConsentDisplayMode',
              'legalConsentUpdatedDate',
              'legalConsentDocuments',
              'enabledPlatforms',
              'platformOrder',
              'storageEnabled',
              'storageProvider',
              'storageAccessMode',
              'storageAccountId',
              'storageEndpoint',
              'storageRegion',
              'storageBucket',
              'storageAccessKey',
              'storageSecretKey',
              'storagePublicBaseUrl',
              'storagePathPrefix',
              'storageMaxFileSizeMb',
              'storageAllowedExtensions',
              'storagePresignPutExpiresSeconds',
              'storageSignedUrlTtlSeconds',
              'storageSignedContentType',
              'rolePermissionTemplates',
              'apiLogLevel',
              'apiLogRetentionDays',
              'auditLogRetentionDays'
            ]
            fields.forEach((field) => {
              if (record.hasOwnProperty(field)) {
                if (field === 'rolePermissionTemplates' && record[field] !== null) {
                  const normalizedTemplates = normalizeSubmittedTemplates(record[field])
                  assertCanRestoreRoleTemplates(user, normalizedTemplates)
                  systemSettingsData[field] = normalizedTemplates
                } else {
                  systemSettingsData[field] = record[field]
                }
              }
            })
            if (Object.prototype.hasOwnProperty.call(systemSettingsData, 'defaultTheme') || Object.prototype.hasOwnProperty.call(systemSettingsData, 'enabledThemes')) {
              if (!Object.prototype.hasOwnProperty.call(systemSettingsData, 'defaultTheme') || !Object.prototype.hasOwnProperty.call(systemSettingsData, 'enabledThemes')) {
                throw createApiError(400, SERVER_ERROR_CODES.THEME_INVALID_LIST, '主题配置必须同时包含默认主题和启用主题列表')
              }
              systemSettingsData.enabledThemes = JSON.stringify(validateThemeConfig(systemSettingsData.defaultTheme, systemSettingsData.enabledThemes))
            }
            for (const field of ['scheduleDaysBeforeEnabled', 'scheduleDaysAfterEnabled']) {
              if (Object.prototype.hasOwnProperty.call(systemSettingsData, field) && systemSettingsData[field] !== null && typeof systemSettingsData[field] !== 'boolean') {
                throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, `${field} 必须是布尔值`)
              }
            }
            for (const field of ['scheduleDaysBefore', 'scheduleDaysAfter']) {
              if (Object.prototype.hasOwnProperty.call(systemSettingsData, field) && (systemSettingsData[field] !== null && (!Number.isInteger(systemSettingsData[field]) || systemSettingsData[field] < 1 || systemSettingsData[field] > 730))) {
                throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, `${field} 必须是 1-730 的正整数`)
              }
            }
            if (Object.hasOwn(systemSettingsData, 'broadcastEnhancedSafety')) {
              if (hasAdminPermission(user, 'system-settings:secrets') && typeof systemSettingsData.broadcastEnhancedSafety === 'boolean') {
                await prepareBroadcastSafetyChange(tx, systemSettingsData.broadcastEnhancedSafety)
              } else {
                delete systemSettingsData.broadcastEnhancedSafety
              }
            }
            systemSettingsData = normalizeScheduleVisibilitySettings(systemSettingsData)
            systemSettingsData = omitMaskedSystemSettingsSecrets(systemSettingsData)

            if (mode === 'merge') {
              const existing = await tx.query.systemSettings.findFirst()
              if (existing) {
                await tx
                  .update(systemSettings)
                  .set(systemSettingsData)
                  .where(eq(systemSettings.id, existing.id))
                stats.updated++
              } else {
                await tx.insert(systemSettings).values(systemSettingsData)
                stats.created++
              }
            } else {
              const existing = await tx.query.systemSettings.findFirst({
                where: eq(systemSettings.id, record.id)
              })
              if (existing) {
                await tx
                  .update(systemSettings)
                  .set(systemSettingsData)
                  .where(eq(systemSettings.id, record.id))
                stats.updated++
              } else {
                await tx.insert(systemSettings).values({ ...systemSettingsData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'emailTemplates': {
            // 邮件模板（按 key 去重：merge 模式同名 key 覆盖）
            if (!record.key || !record.name || !record.subject) return
            const templateData: any = {
              key: record.key,
              name: record.name,
              subject: record.subject,
              html: record.html || ''
            }
            if (record.contentType) templateData.contentType = record.contentType
            if (record.headerSubtitle) templateData.headerSubtitle = record.headerSubtitle
            if (record.actionText) templateData.actionText = record.actionText
            if (record.actionUrl) templateData.actionUrl = record.actionUrl
            if (record.updatedByUserId) templateData.updatedByUserId = record.updatedByUserId
            if (record.createdAt) templateData.createdAt = new Date(record.createdAt)
            if (record.updatedAt) templateData.updatedAt = new Date(record.updatedAt)

            if (mode === 'merge') {
              const existing = await tx.query.emailTemplates.findFirst({
                where: eq(emailTemplates.key, record.key)
              })
              if (existing) {
                await tx.update(emailTemplates).set(templateData).where(eq(emailTemplates.id, existing.id))
                stats.updated++
              } else {
                await tx.insert(emailTemplates).values(templateData)
                stats.created++
              }
            } else {
              const existing = await tx.query.emailTemplates.findFirst({
                where: eq(emailTemplates.id, record.id)
              })
              if (existing) {
                await tx.update(emailTemplates).set(templateData).where(eq(emailTemplates.id, record.id))
                stats.updated++
              } else {
                await tx.insert(emailTemplates).values({ ...templateData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'schedules': {
            if (!record.songId || !record.playDate) return

            let validSongId = record.songId
            const mappedSongId = songIdMapping.get(record.songId)
            if (mappedSongId) {
              validSongId = mappedSongId
            } else {
              const songExists = await tx.query.songs.findFirst({
                where: eq(songs.id, record.songId)
              })
              if (!songExists) return
            }

            let validPlayTimeId = record.playTimeId
            if (record.playTimeId) {
              const ptExists = await tx.query.playTimes.findFirst({
                where: eq(playTimes.id, record.playTimeId)
              })
              if (!ptExists) validPlayTimeId = null
            }

            const scheduleData: any = {
              songId: validSongId,
              playDate: new Date(record.playDate),
              playTimeId: validPlayTimeId,
              played: record.hasOwnProperty('played') ? record.played : false,
              sequence: record.hasOwnProperty('sequence') ? record.sequence : 1
            }
            if (record.publishedAt) scheduleData.publishedAt = new Date(record.publishedAt)
            if (record.isDraft !== undefined) scheduleData.isDraft = record.isDraft

            if (mode === 'merge') {
              const existing = await tx.query.schedules.findFirst({
                where: and(
                  eq(schedules.songId, validSongId),
                  eq(schedules.playDate, scheduleData.playDate)
                )
              })
              if (existing) {
                await tx.update(schedules).set(scheduleData).where(eq(schedules.id, existing.id))
                stats.updated++
              } else {
                await tx.insert(schedules).values(scheduleData)
                stats.created++
              }
            } else {
              const existing = await tx.query.schedules.findFirst({
                where: eq(schedules.id, record.id)
              })
              if (existing) {
                await tx.update(schedules).set(scheduleData).where(eq(schedules.id, record.id))
                stats.updated++
              } else {
                await tx.insert(schedules).values({ ...scheduleData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'notificationSettings': {
            let validUserId = record.userId
            if (record.userId) {
              const mappedUserId = userIdMapping.get(record.userId)
              if (mappedUserId) validUserId = mappedUserId
              else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.userId)
                })
                if (!userExists) return
              }
            }

            const notificationSettingsData: any = { userId: validUserId }
            const fields = ['refreshInterval', 'songVotedThreshold', 'meowUserId']
            fields.forEach((field) => {
              if (record.hasOwnProperty(field)) notificationSettingsData[field] = record[field]
            })
            notificationSettingsData.enabled = record.hasOwnProperty('enabled')
              ? record.enabled
              : true
            notificationSettingsData.songRequestEnabled = record.hasOwnProperty(
              'songRequestEnabled'
            )
              ? record.songRequestEnabled
              : true
            notificationSettingsData.songVotedEnabled = record.hasOwnProperty('songVotedEnabled')
              ? record.songVotedEnabled
              : true
            notificationSettingsData.songPlayedEnabled = record.hasOwnProperty('songPlayedEnabled')
              ? record.songPlayedEnabled
              : true

            if (!notificationSettingsData.refreshInterval)
              notificationSettingsData.refreshInterval = 60
            if (!notificationSettingsData.songVotedThreshold)
              notificationSettingsData.songVotedThreshold = 1

            notificationSettingsData.createdAt = record.createdAt
              ? new Date(record.createdAt)
              : getServerDate()
            notificationSettingsData.updatedAt = record.updatedAt
              ? new Date(record.updatedAt)
              : getServerDate()

            if (mode === 'merge') {
              const existing = await tx.query.notificationSettings.findFirst({
                where: eq(notificationSettings.userId, validUserId)
              })
              if (existing) {
                await tx
                  .update(notificationSettings)
                  .set(notificationSettingsData)
                  .where(eq(notificationSettings.id, existing.id))
                stats.updated++
              } else {
                await tx.insert(notificationSettings).values(notificationSettingsData)
                stats.created++
              }
            } else {
              const existing = await tx.query.notificationSettings.findFirst({
                where: eq(notificationSettings.id, record.id)
              })
              if (existing) {
                await tx
                  .update(notificationSettings)
                  .set(notificationSettingsData)
                  .where(eq(notificationSettings.id, record.id))
                stats.updated++
              } else {
                await tx
                  .insert(notificationSettings)
                  .values({ ...notificationSettingsData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'notifications': {
            let validUserId = record.userId
            if (record.userId) {
              const mappedUserId = userIdMapping.get(record.userId)
              if (mappedUserId) validUserId = mappedUserId
              else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.userId)
                })
                if (!userExists) return
              }
            }

            const notificationData: any = { userId: validUserId }
            const fields = [
              'batchId',
              'source',
              'senderName',
              'senderUsername',
              'title',
              'message',
              'type',
              'userDeleted'
            ]
            fields.forEach((field) => {
              if (record.hasOwnProperty(field)) notificationData[field] = record[field]
            })
            // senderId 需要重新映射到目标库的用户 ID；映射未命中时回查同 ID 用户并比对用户名快照，
            // 不一致则置空，避免跨库恢复时将发送人归属到错误用户，展示仍靠快照字段
            if (Object.prototype.hasOwnProperty.call(record, 'senderId')) {
              if (record.senderId) {
                const mappedSenderId = userIdMapping.get(record.senderId)
                if (mappedSenderId) {
                  notificationData.senderId = mappedSenderId
                } else {
                  const senderExists = await tx.query.users.findFirst({
                    where: eq(users.id, record.senderId)
                  })
                  notificationData.senderId =
                    senderExists && senderExists.username === record.senderUsername
                      ? record.senderId
                      : null
                }
              } else {
                notificationData.senderId = null
              }
            }
            notificationData.read = record.hasOwnProperty('read') ? record.read : false
            notificationData.important = Object.prototype.hasOwnProperty.call(record, 'important')
              ? record.important
              : false
            notificationData.createdAt = record.createdAt ? new Date(record.createdAt) : getServerDate()
            notificationData.updatedAt = record.updatedAt ? new Date(record.updatedAt) : getServerDate()

            if (mode === 'merge') {
              const existing = await tx.query.notifications.findFirst({
                where: and(
                  eq(notifications.userId, validUserId),
                  eq(notifications.type, record.type),
                  eq(notifications.message, record.message)
                )
              })
              if (existing) {
                await tx
                  .update(notifications)
                  .set(notificationData)
                  .where(eq(notifications.id, existing.id))
                stats.updated++
              } else {
                await tx.insert(notifications).values(notificationData)
                stats.created++
              }
            } else {
              const existing = await tx.query.notifications.findFirst({
                where: eq(notifications.id, record.id)
              })
              if (existing) {
                await tx
                  .update(notifications)
                  .set(notificationData)
                  .where(eq(notifications.id, record.id))
                stats.updated++
              } else {
                await tx.insert(notifications).values({ ...notificationData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'songBlacklist': {
            let validCreatedBy = record.createdBy
            if (record.createdBy) {
              const mappedUserId = userIdMapping.get(record.createdBy)
              if (mappedUserId) validCreatedBy = mappedUserId
              else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.createdBy)
                })
                if (!userExists) validCreatedBy = null
              }
            }

            const blacklistData: any = {
              type: record.type || 'KEYWORD',
              value: record.value || '',
              reason: record.reason || null,
              isActive: record.hasOwnProperty('isActive') ? record.isActive : true,
              createdBy: validCreatedBy,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate(),
              updatedAt: record.updatedAt ? new Date(record.updatedAt) : getServerDate()
            }

            if (mode === 'merge') {
              const existing = await tx.query.songBlacklists.findFirst({
                where: and(
                  eq(songBlacklists.type, blacklistData.type),
                  eq(songBlacklists.value, blacklistData.value)
                )
              })
              if (existing) {
                await tx
                  .update(songBlacklists)
                  .set(blacklistData)
                  .where(eq(songBlacklists.id, existing.id))
                stats.updated++
              } else {
                await tx.insert(songBlacklists).values(blacklistData)
                stats.created++
              }
            } else {
              const existing = await tx.query.songBlacklists.findFirst({
                where: eq(songBlacklists.id, record.id)
              })
              if (existing) {
                await tx
                  .update(songBlacklists)
                  .set(blacklistData)
                  .where(eq(songBlacklists.id, record.id))
                stats.updated++
              } else {
                await tx.insert(songBlacklists).values({ ...blacklistData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'cardCodeRedeemLogs': {
            let validCardCodeId = record.cardCodeId || null
            if (record.cardCodeId) {
              const mappedCardCodeId = cardCodeIdMapping.get(record.cardCodeId)
              if (mappedCardCodeId) {
                validCardCodeId = mappedCardCodeId
              } else {
                const cardCodeExists = await tx.query.cardCodes.findFirst({
                  where: eq(cardCodes.id, record.cardCodeId)
                })
                if (!cardCodeExists) validCardCodeId = null
              }
            }

            let validRedeemedBy = record.redeemedBy
            if (record.redeemedBy) {
              const mappedUserId = userIdMapping.get(record.redeemedBy)
              if (mappedUserId) {
                validRedeemedBy = mappedUserId
              } else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.redeemedBy)
                })
                if (!userExists) return
              }
            } else return

            let validSongId = record.songId || null
            if (record.songId) {
              const mappedSongId = songIdMapping.get(record.songId)
              if (mappedSongId) {
                validSongId = mappedSongId
              } else {
                const songExists = await tx.query.songs.findFirst({
                  where: eq(songs.id, record.songId)
                })
                if (!songExists) validSongId = null
              }
            }

            const logData: any = {
              cardCodeId: validCardCodeId,
              codeSnapshot: record.codeSnapshot,
              redeemedBy: validRedeemedBy,
              redeemedAt: record.redeemedAt ? new Date(record.redeemedAt) : getServerDate(),
              source: record.source || 'UNKNOWN',
              songId: validSongId,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate()
            }

            if (!logData.codeSnapshot) return

            if (mode === 'merge') {
              await tx.insert(cardCodeRedeemLogs).values(logData)
              stats.created++
            } else {
              const existing = await tx.query.cardCodeRedeemLogs.findFirst({
                where: eq(cardCodeRedeemLogs.id, record.id)
              })
              if (existing) {
                await tx
                  .update(cardCodeRedeemLogs)
                  .set(logData)
                  .where(eq(cardCodeRedeemLogs.id, record.id))
                stats.updated++
              } else {
                await tx.insert(cardCodeRedeemLogs).values({ ...logData, id: record.id })
                stats.created++
              }
            }
            break
          }

          case 'cardCodeAssignments': {
            const result = await restoreCardCodeAssignmentRecord(tx, record, mode, {
              users: userIdMapping,
              cardCodes: cardCodeIdMapping
            })
            if (result !== 'skipped') stats[result]++
            break
          }

          case 'votes': {
            let validUserId = record.userId
            if (record.userId) {
              const mappedUserId = userIdMapping.get(record.userId)
              if (mappedUserId) validUserId = mappedUserId
              else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.userId)
                })
                if (!userExists) return
              }
            } else return

            let validSongId = record.songId
            if (record.songId) {
              const mappedSongId = songIdMapping.get(record.songId)
              if (mappedSongId) validSongId = mappedSongId
              else {
                const songExists = await tx.query.songs.findFirst({
                  where: eq(songs.id, record.songId)
                })
                if (!songExists) return
              }
            } else return

            const voteData: any = {
              userId: validUserId,
              songId: validSongId,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate()
            }

            // 对于投票，merge和replace模式下都需要检查重复，因为联合主键或唯一约束
            const existing = await tx.query.votes.findFirst({
              where: and(eq(votes.userId, validUserId), eq(votes.songId, validSongId))
            })

            if (existing) {
              await tx.update(votes).set(voteData).where(eq(votes.id, existing.id))
              stats.updated++
            } else {
              await tx.insert(votes).values(voteData)
              stats.created++
            }
            break
          }

          case 'scheduleSongPool': {
            await restoreScheduleSongPoolRecord(tx, record, songIdMapping, userIdMapping, stats, () => { stats.created++ })
            break
          }

          case 'songCollaborators': {
            if (!record.songId || !record.userId) {
              stats.warnings.push(`联合投稿人 ${record.id ?? ''} 缺少歌曲或用户，已跳过`)
              break
            }

            let validCollabSongId = record.songId
            const mappedCollabSongId = songIdMapping.get(record.songId)
            if (mappedCollabSongId) {
              validCollabSongId = mappedCollabSongId
            } else {
              const songExists = await tx.query.songs.findFirst({
                where: eq(songs.id, record.songId)
              })
              if (!songExists) {
                stats.warnings.push(`联合投稿人的歌曲 ${record.songId} 不存在，已跳过`)
                break
              }
            }

            let validCollabUserId = record.userId
            const mappedCollabUserId = userIdMapping.get(record.userId)
            if (mappedCollabUserId) {
              validCollabUserId = mappedCollabUserId
            } else {
              const userExists = await tx.query.users.findFirst({
                where: eq(users.id, record.userId)
              })
              if (!userExists) {
                stats.warnings.push(`联合投稿人的用户 ${record.userId} 不存在，已跳过`)
                break
              }
            }

            const collabData: any = {
              songId: validCollabSongId,
              userId: validCollabUserId,
              status: record.status || 'PENDING',
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate(),
              updatedAt: record.updatedAt ? new Date(record.updatedAt) : getServerDate()
            }

            if (record.id) {
              const existingCollab = await tx.query.songCollaborators.findFirst({
                where: eq(songCollaborators.id, record.id)
              })
              if (existingCollab) {
                await tx
                  .update(songCollaborators)
                  .set(collabData)
                  .where(eq(songCollaborators.id, record.id))
                stats.updated++
              } else {
                await tx.insert(songCollaborators).values({ ...collabData, id: record.id })
                stats.created++
              }
            } else {
              await tx.insert(songCollaborators).values(collabData)
              stats.created++
            }
            break
          }

          case 'collaborationLogs': {
            if (!record.collaboratorId || !record.action) {
              stats.warnings.push(`联合投稿日志 ${record.id ?? ''} 缺少必填字段，已跳过`)
              break
            }

            // collaboratorId 为 uuid：协作人行恢复时保留原 uuid，可直接沿用
            const collabLogData: any = {
              collaboratorId: record.collaboratorId,
              action: record.action,
              operatorId: record.operatorId,
              ipAddress: record.ipAddress || null,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate()
            }

            if (record.operatorId) {
              const mappedOperatorId = userIdMapping.get(record.operatorId)
              if (mappedOperatorId) collabLogData.operatorId = mappedOperatorId
            }

            if (record.id) {
              const existingCollabLog = await tx.query.collaborationLogs.findFirst({
                where: eq(collaborationLogs.id, record.id)
              })
              if (existingCollabLog) {
                await tx
                  .update(collaborationLogs)
                  .set(collabLogData)
                  .where(eq(collaborationLogs.id, record.id))
                stats.updated++
              } else {
                await tx.insert(collaborationLogs).values({ ...collabLogData, id: record.id })
                stats.created++
              }
            } else {
              await tx.insert(collaborationLogs).values(collabLogData)
              stats.created++
            }
            break
          }

          case 'songReplayRequests': {
            if (!record.songId || !record.userId) {
              stats.warnings.push(`重播申请 ${record.id ?? ''} 缺少歌曲或用户，已跳过`)
              break
            }

            let validReplaySongId = record.songId
            const mappedReplaySongId = songIdMapping.get(record.songId)
            if (mappedReplaySongId) {
              validReplaySongId = mappedReplaySongId
            } else {
              const songExists = await tx.query.songs.findFirst({
                where: eq(songs.id, record.songId)
              })
              if (!songExists) {
                stats.warnings.push(`重播申请的歌曲 ${record.songId} 不存在，已跳过`)
                break
              }
            }

            let validReplayUserId = record.userId
            const mappedReplayUserId = userIdMapping.get(record.userId)
            if (mappedReplayUserId) {
              validReplayUserId = mappedReplayUserId
            } else {
              const userExists = await tx.query.users.findFirst({
                where: eq(users.id, record.userId)
              })
              if (!userExists) {
                stats.warnings.push(`重播申请的用户 ${record.userId} 不存在，已跳过`)
                break
              }
            }

            let validReplayPlayTimeId = record.preferredPlayTimeId || null
            if (validReplayPlayTimeId) {
              const playTimeExists = await tx.query.playTimes.findFirst({
                where: eq(playTimes.id, validReplayPlayTimeId)
              })
              if (!playTimeExists) validReplayPlayTimeId = null
            }

            const replayData: any = {
              songId: validReplaySongId,
              userId: validReplayUserId,
              status: record.status || 'PENDING',
              preferredPlayTimeId: validReplayPlayTimeId,
              submissionNote: record.submissionNote ?? null,
              submissionNotePublic: record.submissionNotePublic === true,
              submissionNotePublicStatus: record.submissionNotePublicStatus ?? null,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate(),
              updatedAt: record.updatedAt ? new Date(record.updatedAt) : getServerDate()
            }

            if (mode === 'merge') {
              // 同一用户同一首歌最多一条待处理申请（部分唯一索引），冲突时跳过
              const inserted = await tx
                .insert(songReplayRequests)
                .values(replayData)
                .onConflictDoNothing()
                .returning()
              if (inserted.length > 0) stats.created++
              else stats.warnings.push(`重播申请 ${record.id ?? ''} 存在待处理重复记录，已跳过`)
            } else if (record.id) {
              const existingReplay = await tx.query.songReplayRequests.findFirst({
                where: eq(songReplayRequests.id, record.id)
              })
              if (existingReplay) {
                await tx
                  .update(songReplayRequests)
                  .set(replayData)
                  .where(eq(songReplayRequests.id, record.id))
                stats.updated++
              } else {
                await tx.insert(songReplayRequests).values({ ...replayData, id: record.id })
                stats.created++
              }
            } else {
              await tx.insert(songReplayRequests).values(replayData)
              stats.created++
            }
            break
          }

          case 'apiKeys': {
            let validCreatedByUserId = record.createdByUserId
            if (record.createdByUserId) {
              const mappedUserId = userIdMapping.get(record.createdByUserId)
              if (mappedUserId) {
                validCreatedByUserId = mappedUserId
              } else {
                const userExists = await tx.query.users.findFirst({
                  where: eq(users.id, record.createdByUserId)
                })
                if (!userExists) {
                  stats.warnings.push(`API密钥 ${record.name ?? record.id ?? ''} 的创建者不存在，已跳过`)
                  break
                }
              }
            } else {
              stats.warnings.push(`API密钥 ${record.id ?? ''} 缺少创建者，已跳过`)
              break
            }

            if (!record.name || !record.keyHash || !record.keyPrefix) {
              stats.warnings.push(`API密钥 ${record.id ?? ''} 缺少必填字段，已跳过`)
              break
            }

            const apiKeyData: any = {
              name: record.name,
              description: record.description || null,
              keyHash: record.keyHash,
              keyPrefix: record.keyPrefix,
              isActive: record.isActive !== undefined ? record.isActive : true,
              expiresAt: record.expiresAt ? new Date(record.expiresAt) : null,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate(),
              updatedAt: record.updatedAt ? new Date(record.updatedAt) : getServerDate(),
              lastUsedAt: record.lastUsedAt ? new Date(record.lastUsedAt) : null,
              createdByUserId: validCreatedByUserId,
              usageCount: record.usageCount || 0
            }

            let restoredApiKey
            if (mode === 'merge') {
              // keyHash 唯一：已存在则更新并沿用其 ID，供权限与日志映射
              const existingApiKey = await tx.query.apiKeys.findFirst({
                where: eq(apiKeys.keyHash, record.keyHash)
              })
              if (existingApiKey) {
                restoredApiKey = (
                  await tx
                    .update(apiKeys)
                    .set(apiKeyData)
                    .where(eq(apiKeys.id, existingApiKey.id))
                    .returning()
                )[0]
                stats.updated++
              } else {
                restoredApiKey = (await tx.insert(apiKeys).values(apiKeyData).returning())[0]
                stats.created++
              }
            } else if (record.id) {
              const existingApiKeyWithId = await tx.query.apiKeys.findFirst({
                where: eq(apiKeys.id, record.id)
              })
              if (existingApiKeyWithId) {
                restoredApiKey = (
                  await tx
                    .update(apiKeys)
                    .set(apiKeyData)
                    .where(eq(apiKeys.id, record.id))
                    .returning()
                )[0]
                stats.updated++
              } else {
                restoredApiKey = (
                  await tx
                    .insert(apiKeys)
                    .values({ ...apiKeyData, id: record.id })
                    .returning()
                )[0]
                stats.created++
              }
            } else {
              restoredApiKey = (await tx.insert(apiKeys).values(apiKeyData).returning())[0]
              stats.created++
            }

            if (record.id && restoredApiKey?.id) {
              newMappings.apiKeys[record.id] = restoredApiKey.id
            }
            break
          }

          case 'apiKeyPermissions': {
            let validApiKeyId = null
            if (record.apiKeyId) {
              const mappedApiKeyId = apiKeyIdMapping.get(String(record.apiKeyId))
              if (mappedApiKeyId) {
                validApiKeyId = mappedApiKeyId
              } else {
                const apiKeyExists = await tx.query.apiKeys.findFirst({
                  where: eq(apiKeys.id, record.apiKeyId)
                })
                validApiKeyId = apiKeyExists ? record.apiKeyId : null
              }
            }

            if (!validApiKeyId || !record.permission) {
              stats.warnings.push(`API密钥权限 ${record.id ?? ''} 关联的密钥不存在或缺少权限值，已跳过`)
              break
            }

            const apiKeyPermissionData: any = {
              apiKeyId: validApiKeyId,
              permission: record.permission,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate()
            }

            if (mode === 'merge') {
              const existingPermission = await tx.query.apiKeyPermissions.findFirst({
                where: and(
                  eq(apiKeyPermissions.apiKeyId, validApiKeyId),
                  eq(apiKeyPermissions.permission, record.permission)
                )
              })
              if (existingPermission) {
                await tx
                  .update(apiKeyPermissions)
                  .set(apiKeyPermissionData)
                  .where(eq(apiKeyPermissions.id, existingPermission.id))
                stats.updated++
              } else {
                await tx.insert(apiKeyPermissions).values(apiKeyPermissionData)
                stats.created++
              }
            } else if (record.id) {
              const existingPermissionWithId = await tx.query.apiKeyPermissions.findFirst({
                where: eq(apiKeyPermissions.id, record.id)
              })
              if (existingPermissionWithId) {
                await tx
                  .update(apiKeyPermissions)
                  .set(apiKeyPermissionData)
                  .where(eq(apiKeyPermissions.id, record.id))
                stats.updated++
              } else {
                await tx
                  .insert(apiKeyPermissions)
                  .values({ ...apiKeyPermissionData, id: record.id })
                stats.created++
              }
            } else {
              await tx.insert(apiKeyPermissions).values(apiKeyPermissionData)
              stats.created++
            }
            break
          }

          case 'apiLogs': {
            let validApiLogApiKeyId = null
            if (record.apiKeyId) {
              const mappedApiKeyId = apiKeyIdMapping.get(String(record.apiKeyId))
              if (mappedApiKeyId) {
                validApiLogApiKeyId = mappedApiKeyId
              } else {
                const apiKeyExists = await tx.query.apiKeys.findFirst({
                  where: eq(apiKeys.id, record.apiKeyId)
                })
                validApiLogApiKeyId = apiKeyExists ? record.apiKeyId : null
              }
            }

            if (
              !record.endpoint ||
              !record.method ||
              !record.ipAddress ||
              record.statusCode === undefined ||
              record.responseTimeMs === undefined
            ) {
              stats.warnings.push(`API日志 ${record.id ?? ''} 缺少必填字段，已跳过`)
              break
            }

            const apiLogData: any = {
              apiKeyId: validApiLogApiKeyId,
              endpoint: record.endpoint,
              method: record.method,
              ipAddress: record.ipAddress,
              userAgent: record.userAgent || null,
              statusCode: record.statusCode,
              responseTimeMs: record.responseTimeMs,
              requestBody: record.requestBody || null,
              responseBody: record.responseBody || null,
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate(),
              errorMessage: record.errorMessage || null
            }

            if (mode === 'merge') {
              // 访问日志无需去重，直接追加
              await tx.insert(apiLogs).values(apiLogData)
              stats.created++
            } else if (record.id) {
              const existingApiLogWithId = await tx.query.apiLogs.findFirst({
                where: eq(apiLogs.id, record.id)
              })
              if (existingApiLogWithId) {
                await tx.update(apiLogs).set(apiLogData).where(eq(apiLogs.id, record.id))
                stats.updated++
              } else {
                await tx.insert(apiLogs).values({ ...apiLogData, id: record.id })
                stats.created++
              }
            } else {
              await tx.insert(apiLogs).values(apiLogData)
              stats.created++
            }
            break
          }

          case 'adminAuditLogs': {
            const auditAction =
              typeof record.action === 'string' ? record.action.slice(0, 80) : ''
            if (!auditAction) {
              stats.warnings.push(`审计日志 ${record.id ?? ''} 缺少动作码，已跳过`)
              break
            }

            const auditLogData: any = {
              actorId: Number.isInteger(record.actorId) ? record.actorId : null,
              actorName: record.actorName || null,
              action: auditAction,
              targetType: record.targetType ? String(record.targetType).slice(0, 50) : null,
              targetId:
                record.targetId !== null && record.targetId !== undefined
                  ? String(record.targetId).slice(0, 200)
                  : null,
              summary: record.summary || null,
              ipAddress: record.ipAddress || null,
              userAgent: record.userAgent || null,
              result: record.result === 'FAILURE' ? 'FAILURE' : 'SUCCESS',
              createdAt: record.createdAt ? new Date(record.createdAt) : getServerDate()
            }

            if (mode === 'merge') {
              await tx.insert(adminAuditLogs).values(auditLogData)
              stats.created++
            } else if (record.id) {
              const existingAuditLog = await tx
                .select({ id: adminAuditLogs.id })
                .from(adminAuditLogs)
                .where(eq(adminAuditLogs.id, record.id))
                .limit(1)
              if (existingAuditLog.length > 0) {
                await tx.update(adminAuditLogs).set(auditLogData).where(eq(adminAuditLogs.id, record.id))
                stats.updated++
              } else {
                await tx.insert(adminAuditLogs).values({ ...auditLogData, id: record.id })
                stats.created++
              }
            } else {
              await tx.insert(adminAuditLogs).values(auditLogData)
              stats.created++
            }
            break
          }
        }
      })
      stats.processed++
    } catch (error: any) {
      console.error(`处理记录失败 (${tableName}):`, error)
      stats.errors++
      stats.warnings.push(`记录处理失败: ${error.message}`)
    }
  }

  // 防锁死：恢复系统设置块后校验 SMTP 已配置，否则剥离 registerEmailRequired
  // （避免恢复后注册必填邮箱却无法发码）
  if (tableName === 'systemSettings') {
    try {
      const restoredSettings = await db.select().from(systemSettings).limit(1)
      if (
        restoredSettings[0]?.registerEmailRequired &&
        (!restoredSettings[0]?.smtpEnabled || !restoredSettings[0]?.smtpHost)
      ) {
        await db
          .update(systemSettings)
          .set({ registerEmailRequired: false })
          .where(eq(systemSettings.id, restoredSettings[0].id))
        stats.warnings.push('SMTP 未配置，已剥离 registerEmailRequired，避免注册邮箱流程不可用')
      }
      const { SmtpService } = await import('~~/server/services/smtpService')
      await SmtpService.getInstance().initializeSmtpConfig(true)
    } catch (settingsError: any) {
      console.error('恢复后设置一致性校验失败:', settingsError)
    }
  }

  // 恢复可能携带显式 id，完成后同步所有自增序列，避免后续插入主键冲突
  try {
    await syncAllSequences()
  } catch (seqError: any) {
    const seqErrorMsg = seqError instanceof Error ? seqError.message : '未知错误'
    stats.warnings.push(`自增序列同步失败: ${seqErrorMsg}`)
    console.error('自增序列同步失败:', seqError)
  }

  await recordAdminAudit(event, 'backup.restore-chunk', {
    targetType: 'backup',
    targetId: `chunk:${tableName}`,
    summary: {
      restoreBatchId,
      mode,
      overwriteSuperAdmin: shouldOverwriteSuperAdmin,
      processed: stats.processed,
      created: stats.created,
      updated: stats.updated,
      errors: stats.errors,
      warningCount: stats.warnings.length
    }
  })

  return {
    success: true,
    newMappings,
    stats
  }
})
