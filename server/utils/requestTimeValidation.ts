import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getSystemSettingsCached } from '~~/server/utils/system-settings-helper'
import {
  REQUEST_TIME_ACCEPT_MODES,
  REQUEST_TIME_DEFAULT_ACCEPT_MODE,
  REQUEST_TIME_DEFAULT_PRIORITY,
  parseRequestTimePriority,
  type RequestTimeAcceptMode
} from '~~/app/utils/requestTime'

/** 校验提交的优先级；未提供时使用 fallback。 */
export function resolveRequestTimePriorityInput(value: unknown, fallback = REQUEST_TIME_DEFAULT_PRIORITY): number {
  if (value === undefined) return fallback
  const parsed = parseRequestTimePriority(value)
  if (parsed === null) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.REQUEST_TIME_INVALID_PRIORITY,
      '优先级必须为 1 到 999 的整数'
    )
  }
  return parsed
}

/** 校验提交的投稿属性；未提供时使用 fallback。 */
export function resolveRequestTimeAcceptModeInput(
  value: unknown,
  fallback: RequestTimeAcceptMode = REQUEST_TIME_DEFAULT_ACCEPT_MODE
): RequestTimeAcceptMode {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !(REQUEST_TIME_ACCEPT_MODES as readonly string[]).includes(value)) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.REQUEST_TIME_INVALID_ACCEPT_MODE,
      '投稿属性无效'
    )
  }
  return value as RequestTimeAcceptMode
}

/**
 * 创建投稿计划时与站点开关交叉校验。
 * 仅创建接口调用；编辑、备份恢复与运行时构造的历史配置不受此限制。
 */
export async function assertRequestTimeAcceptModeAllowed(mode: RequestTimeAcceptMode): Promise<void> {
  if (mode === 'ANY') return
  const settings = await getSystemSettingsCached()
  const cardCodeEnabled = settings?.enableCardCodeRequests === true
  if (mode === 'CARD_CODE' && !cardCodeEnabled) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.REQUEST_TIME_ACCEPT_MODE_DISABLED,
      '未启用点歌券投稿功能，无法保存仅点歌券投稿的计划'
    )
  }
  if (mode === 'NORMAL' && cardCodeEnabled && settings?.requireCardCodeForRequests === true) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.REQUEST_TIME_NORMAL_NOT_ALLOWED,
      '当前站点已要求全站使用点歌券，无法保存仅普通投稿的计划'
    )
  }
}

export function assertRequestTimeRange(startTime: unknown, endTime: unknown): void {
  if (startTime && endTime && String(startTime) >= String(endTime)) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.REQUEST_TIME_INVALID_RANGE,
      '开始时间必须早于结束时间'
    )
  }
}
