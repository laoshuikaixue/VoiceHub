/**
 * 投稿计划优先级与投稿类型匹配规则（前后端共用）。
 * 优先级数值越大越优先；同优先级随机；当前优先级全部满额后降级到下一优先级。
 */

export const REQUEST_TIME_ACCEPT_MODES = ['ANY', 'NORMAL', 'CARD_CODE'] as const
export type RequestTimeAcceptMode = (typeof REQUEST_TIME_ACCEPT_MODES)[number]
export type RequestTimeSubmissionKind = 'NORMAL' | 'CARD_CODE'

export const REQUEST_TIME_DEFAULT_PRIORITY = 1
export const REQUEST_TIME_MIN_PRIORITY = 1
export const REQUEST_TIME_MAX_PRIORITY = 999
export const REQUEST_TIME_DEFAULT_ACCEPT_MODE: RequestTimeAcceptMode = 'ANY'

export interface RequestTimeSlotLike {
  id: number
  name: string
  startTime: string
  endTime: string
  enabled?: boolean
  expected: number
  accepted: number
  priority?: number | null
  acceptMode?: string | null
}

export type RequestTimeSlotStatus = 'selectable' | 'full' | 'lower_priority' | 'accept_mismatch'

export interface EvaluatedRequestTimeSlot<T extends RequestTimeSlotLike = RequestTimeSlotLike> {
  slot: T
  priority: number
  acceptMode: RequestTimeAcceptMode
  status: RequestTimeSlotStatus
  selectable: boolean
  full: boolean
  compatible: boolean
}

export interface RequestTimeEvaluation<T extends RequestTimeSlotLike = RequestTimeSlotLike> {
  effectivePriority: number | null
  slots: EvaluatedRequestTimeSlot<T>[]
  selectableSlots: EvaluatedRequestTimeSlot<T>[]
  activeCount: number
  compatibleCount: number
  availableCount: number
}

/** 旧数据或备份缺失字段回退默认优先级 1；非法值同样回退。 */
export function normalizeRequestTimePriority(value: unknown): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (
    typeof parsed !== 'number' ||
    !Number.isInteger(parsed) ||
    parsed < REQUEST_TIME_MIN_PRIORITY ||
    parsed > REQUEST_TIME_MAX_PRIORITY
  ) {
    return REQUEST_TIME_DEFAULT_PRIORITY
  }
  return parsed
}

/** 校验管理员提交的优先级；非法返回 null。 */
export function parseRequestTimePriority(value: unknown): number | null {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (
    typeof parsed !== 'number' ||
    !Number.isInteger(parsed) ||
    parsed < REQUEST_TIME_MIN_PRIORITY ||
    parsed > REQUEST_TIME_MAX_PRIORITY
  ) {
    return null
  }
  return parsed
}

export function normalizeRequestTimeAcceptMode(value: unknown): RequestTimeAcceptMode {
  return typeof value === 'string' && (REQUEST_TIME_ACCEPT_MODES as readonly string[]).includes(value)
    ? (value as RequestTimeAcceptMode)
    : REQUEST_TIME_DEFAULT_ACCEPT_MODE
}

export function isRequestTimeSlotCompatible(
  acceptMode: string | null | undefined,
  kind: RequestTimeSubmissionKind
): boolean {
  const mode = normalizeRequestTimeAcceptMode(acceptMode)
  return mode === 'ANY' || mode === kind
}

export function isRequestTimeSlotFull(slot: Pick<RequestTimeSlotLike, 'expected' | 'accepted'>): boolean {
  const expected = Number(slot.expected) || 0
  const accepted = Number(slot.accepted) || 0
  return expected > 0 && accepted >= expected
}

const WALL_CLOCK_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?$/

/**
 * 将北京墙钟时间字符串规范化为统一可比较形式（空格分隔、补齐秒与毫秒）。
 * 兼容数据库返回的 `YYYY-MM-DD HH:mm:ss`、接口/选择器传入的 `YYYY-MM-DDTHH:mm` 等格式；
 * 空值或无法解析返回 null。
 */
export function normalizeRequestTimeComparable(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text) return null
  const match = WALL_CLOCK_TIME_PATTERN.exec(text)
  if (!match) return null
  const [, year, month, day, hour = '00', minute = '00', second = '00', fraction = ''] = match
  const millis = fraction.padEnd(3, '0').slice(0, 3)
  return `${year}-${month}-${day} ${hour}:${minute}:${second}.${millis}`
}

/** 北京时间墙钟时间比较，区间为 [startTime, endTime)；不依赖分隔符或精度一致。 */
export function isRequestTimeSlotActive(
  slot: Pick<RequestTimeSlotLike, 'startTime' | 'endTime' | 'enabled'>,
  now: string
): boolean {
  if (slot.enabled === false) return false
  const start = normalizeRequestTimeComparable(slot.startTime)
  const end = normalizeRequestTimeComparable(slot.endTime)
  const current = normalizeRequestTimeComparable(now)
  if (!start || !end || !current) return false
  return start <= current && end > current
}

/**
 * 计算当前生效优先级层级与每个时段的状态。
 * - 同类型投稿（属性匹配）且未满额的最高优先级为生效层
 * - 生效层内未满时段可投；生效层全满自动降级到下一优先级
 */
export function evaluateRequestTimeSlots<T extends RequestTimeSlotLike>(
  slots: T[],
  kind: RequestTimeSubmissionKind
): RequestTimeEvaluation<T> {
  const normalized = (Array.isArray(slots) ? slots : []).map((slot) => {
    const priority = normalizeRequestTimePriority(slot.priority)
    const acceptMode = normalizeRequestTimeAcceptMode(slot.acceptMode)
    const compatible = isRequestTimeSlotCompatible(acceptMode, kind)
    const full = isRequestTimeSlotFull(slot)
    return { slot, priority, acceptMode, compatible, full }
  })

  const compatibleAvailable = normalized.filter((item) => item.compatible && !item.full)
  const effectivePriority = compatibleAvailable.length
    ? Math.max(...compatibleAvailable.map((item) => item.priority))
    : null

  const evaluated: EvaluatedRequestTimeSlot<T>[] = normalized
    .map((item) => {
      let status: RequestTimeSlotStatus
      if (!item.compatible) status = 'accept_mismatch'
      else if (item.full) status = 'full'
      else if (effectivePriority !== null && item.priority < effectivePriority)
        status = 'lower_priority'
      else status = 'selectable'
      return {
        ...item,
        status,
        selectable: status === 'selectable'
      }
    })
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority
      if (a.status !== b.status) {
        const order: Record<RequestTimeSlotStatus, number> = {
          selectable: 0,
          full: 1,
          lower_priority: 2,
          accept_mismatch: 3
        }
        return order[a.status] - order[b.status]
      }
      const startA =
        normalizeRequestTimeComparable(a.slot.startTime) ?? String(a.slot.startTime)
      const startB =
        normalizeRequestTimeComparable(b.slot.startTime) ?? String(b.slot.startTime)
      const startCompare = startA.localeCompare(startB)
      if (startCompare !== 0) return startCompare
      return a.slot.id - b.slot.id
    })

  const compatibleCount = normalized.filter((item) => item.compatible).length
  return {
    effectivePriority,
    slots: evaluated,
    selectableSlots: evaluated.filter((item) => item.selectable),
    activeCount: normalized.length,
    compatibleCount,
    availableCount: compatibleAvailable.length
  }
}

/** 按优先级降序、同优先级随机打乱，返回未满且属性匹配的候选顺序。 */
export function orderRequestTimeSlotsForAssignment<T extends RequestTimeSlotLike>(
  slots: T[],
  kind: RequestTimeSubmissionKind,
  random: () => number = Math.random
): T[] {
  const buckets = new Map<number, T[]>()
  for (const slot of Array.isArray(slots) ? slots : []) {
    if (!isRequestTimeSlotCompatible(slot.acceptMode, kind)) continue
    if (isRequestTimeSlotFull(slot)) continue
    const priority = normalizeRequestTimePriority(slot.priority)
    const bucket = buckets.get(priority) || []
    bucket.push(slot)
    buckets.set(priority, bucket)
  }

  const priorities = [...buckets.keys()].sort((a, b) => b - a)
  const ordered: T[] = []
  for (const priority of priorities) {
    const bucket = [...(buckets.get(priority) || [])]
    for (let i = bucket.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[bucket[i], bucket[j]] = [bucket[j], bucket[i]]
    }
    ordered.push(...bucket)
  }
  return ordered
}
