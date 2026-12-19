import { and, eq, gt, lte, sql } from 'drizzle-orm'
import { requestTimes } from '~/drizzle/schema'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import {
  evaluateRequestTimeSlots,
  isRequestTimeSlotCompatible,
  isRequestTimeSlotFull,
  normalizeRequestTimeAcceptMode,
  normalizeRequestTimePriority,
  orderRequestTimeSlotsForAssignment,
  type RequestTimeAcceptMode,
  type RequestTimeSubmissionKind
} from '~~/app/utils/requestTime'

export interface RequestTimeAssignment {
  id: number
  name: string
  priority: number
  acceptMode: RequestTimeAcceptMode
  expected: number
  accepted: number
  remaining: number | null
  degraded: boolean
  autoAssigned: boolean
}

interface ActiveRequestTimeSlot {
  id: number
  name: string
  startTime: string
  endTime: string
  enabled: boolean
  expected: number
  accepted: number
  priority: number
  acceptMode: RequestTimeAcceptMode
}

function normalizeSlot(row: any): ActiveRequestTimeSlot {
  return {
    id: row.id,
    name: row.name,
    startTime: row.startTime,
    endTime: row.endTime,
    enabled: row.enabled,
    expected: Number(row.expected) || 0,
    accepted: Number(row.accepted) || 0,
    priority: normalizeRequestTimePriority(row.priority),
    acceptMode: normalizeRequestTimeAcceptMode(row.acceptMode)
  }
}

function normalizeSlots(rows: any[]): ActiveRequestTimeSlot[] {
  return rows.map(normalizeSlot)
}

function buildAssignment(
  slot: ActiveRequestTimeSlot,
  allSlots: ActiveRequestTimeSlot[],
  kind: RequestTimeSubmissionKind,
  autoAssigned: boolean
): RequestTimeAssignment {
  const compatiblePriorities = allSlots
    .filter((item) => isRequestTimeSlotCompatible(item.acceptMode, kind))
    .map((item) => item.priority)
  const highestCompatiblePriority = compatiblePriorities.length ? Math.max(...compatiblePriorities) : slot.priority
  return {
    id: slot.id,
    name: slot.name,
    priority: slot.priority,
    acceptMode: slot.acceptMode,
    expected: slot.expected,
    accepted: slot.accepted,
    remaining: slot.expected > 0 ? Math.max(0, slot.expected - slot.accepted) : null,
    degraded: slot.priority < highestCompatiblePriority,
    autoAssigned
  }
}

/** 在点歌券与用户锁之前锁定计划写入，锁随投稿事务结束释放。 */
export async function lockRequestTimeForSubmission(tx: any): Promise<void> {
  await tx.execute(sql`LOCK TABLE ${requestTimes} IN SHARE ROW EXCLUSIVE MODE`)
}

async function tryIncrementSlotQuota(tx: any, slotId: number, currentTime: string): Promise<any | null> {
  const updateResult = await tx
    .update(requestTimes)
    .set({ accepted: sql`${requestTimes.accepted} + 1` })
    .where(
      and(
        eq(requestTimes.id, slotId),
        eq(requestTimes.enabled, true),
        lte(requestTimes.startTime, currentTime),
        gt(requestTimes.endTime, currentTime),
        sql`(${requestTimes.expected} <= 0 OR ${requestTimes.accepted} < ${requestTimes.expected})`
      )
    )
    .returning()
  return updateResult[0] || null
}

/**
 * 在事务内完成投稿计划选择与名额扣减。
 * 手动选择仅允许生效优先级层内可选时段；自动分配按优先级降序、同优先级随机，抢满后重试下一候选并降级。
 */
export async function assignRequestTimeForSubmission(
  tx: any,
  options: {
    currentTime: string
    submissionKind: RequestTimeSubmissionKind
    selectedId: number | null
  }
): Promise<RequestTimeAssignment> {
  const { currentTime, submissionKind, selectedId } = options
  await lockRequestTimeForSubmission(tx)
  const rows = await tx
    .select()
    .from(requestTimes)
    .where(
      and(
        lte(requestTimes.startTime, currentTime),
        gt(requestTimes.endTime, currentTime),
        eq(requestTimes.enabled, true)
      )
    )
  const slots = normalizeSlots(rows || [])

  if (slots.length === 0 && selectedId === null) {
    throw createApiError(
      403,
      SERVER_ERROR_CODES.SONG_REQUEST_TIME_CLOSED,
      '当前没有开放中的投稿计划'
    )
  }

  if (selectedId !== null) {
    const selected = slots.find((slot) => slot.id === selectedId)
    if (!selected) {
      throw createApiError(
        403,
        SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_INVALID,
        '所选投稿计划当前不可选，请重新选择'
      )
    }
    if (!isRequestTimeSlotCompatible(selected.acceptMode, submissionKind)) {
      throw createApiError(
        403,
        SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_ACCEPT_MISMATCH,
        '所选投稿计划不接受当前投稿方式，请重新选择'
      )
    }
    const evaluation = evaluateRequestTimeSlots(slots, submissionKind)
    const evaluated = evaluation.slots.find((item) => item.slot.id === selectedId)
    if (!evaluated || !evaluated.selectable) {
      if (isRequestTimeSlotFull(selected)) {
        throw createApiError(
          403,
          SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_FULL,
          '所选投稿计划名额已满，请重新选择'
        )
      }
      throw createApiError(
        403,
        SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_INVALID,
        '所选投稿计划当前不可选，请重新选择'
      )
    }

    const updated = await tryIncrementSlotQuota(tx, selected.id, currentTime)
    if (!updated) {
      // 并发下名额被抢满、时段/启用状态/属性/优先级被调整：按最新有效计划复查后返回准确错误
      const latestRows = await tx
        .select()
        .from(requestTimes)
        .where(
          and(
            lte(requestTimes.startTime, currentTime),
            gt(requestTimes.endTime, currentTime),
            eq(requestTimes.enabled, true)
          )
        )
      const latestSlots = normalizeSlots(latestRows || [])
      const latestSelected = latestSlots.find((slot) => slot.id === selected.id)
      if (!latestSelected) {
        throw createApiError(
          403,
          SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_INVALID,
          '所选投稿计划当前不可选，请重新选择'
        )
      }
      if (!isRequestTimeSlotCompatible(latestSelected.acceptMode, submissionKind)) {
        throw createApiError(
          403,
          SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_ACCEPT_MISMATCH,
          '所选投稿计划不接受当前投稿方式，请重新选择'
        )
      }
      const latestEvaluation = evaluateRequestTimeSlots(latestSlots, submissionKind)
      const latestEvaluated = latestEvaluation.slots.find((item) => item.slot.id === selected.id)
      if (!latestEvaluated || !latestEvaluated.selectable) {
        if (isRequestTimeSlotFull(latestSelected)) {
          throw createApiError(
            403,
            SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_FULL,
            '所选投稿计划名额已满，请重新选择'
          )
        }
        throw createApiError(
          403,
          SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_INVALID,
          '所选投稿计划当前不可选，请重新选择'
        )
      }
      // 条件更新未命中但复查仍显示可选，按名额竞争失败处理，提示重新选择
      throw createApiError(
        403,
        SERVER_ERROR_CODES.SONG_REQUEST_TIME_SELECTED_FULL,
        '所选投稿计划名额已满，请重新选择'
      )
    }

    return buildAssignment(normalizeSlot(updated), slots, submissionKind, false)
  }

  const evaluation = evaluateRequestTimeSlots(slots, submissionKind)
  if (evaluation.compatibleCount === 0) {
    throw createApiError(
      403,
      SERVER_ERROR_CODES.SONG_REQUEST_TIME_NO_MATCHING,
      '当前没有符合本次投稿方式的投稿计划，请切换投稿方式后重试'
    )
  }

  const ordered = orderRequestTimeSlotsForAssignment(slots, submissionKind)
  if (ordered.length === 0) {
    throw createApiError(403, SERVER_ERROR_CODES.SONG_REQUEST_TIME_FULL, '当前投稿计划名额已满，请稍后再试')
  }

  for (const candidate of ordered) {
    const updated = await tryIncrementSlotQuota(tx, candidate.id, currentTime)
    if (updated) {
      return buildAssignment(normalizeSlot(updated), slots, submissionKind, true)
    }
  }

  throw createApiError(403, SERVER_ERROR_CODES.SONG_REQUEST_TIME_FULL, '当前投稿计划名额已满，请稍后再试')
}
