import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import {
  REQUEST_TIME_ACCEPT_MODES,
  REQUEST_TIME_DEFAULT_ACCEPT_MODE,
  REQUEST_TIME_DEFAULT_PRIORITY,
  normalizeRequestTimeComparable,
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

export function assertRequestTimeRange(startTime: unknown, endTime: unknown): void {
  const hasValue = (value: unknown) =>
    value !== null && value !== undefined && String(value).trim() !== ''
  const start = normalizeRequestTimeComparable(startTime)
  const end = normalizeRequestTimeComparable(endTime)
  if (!start || !end) {
    if (!hasValue(startTime) || !hasValue(endTime)) {
      throw createApiError(
        400,
        SERVER_ERROR_CODES.REQUEST_TIME_REQUIRED,
        '请选择开始时间和结束时间'
      )
    }
    throw createApiError(
      400,
      SERVER_ERROR_CODES.REQUEST_TIME_INVALID_RANGE,
      '开始时间必须早于结束时间'
    )
  }
  if (start >= end) {
    throw createApiError(
      400,
      SERVER_ERROR_CODES.REQUEST_TIME_INVALID_RANGE,
      '开始时间必须早于结束时间'
    )
  }
}
