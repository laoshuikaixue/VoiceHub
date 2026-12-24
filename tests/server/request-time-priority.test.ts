import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import {
  evaluateRequestTimeSlots,
  isRequestTimeSlotActive,
  normalizeRequestTimeAcceptMode,
  normalizeRequestTimeComparable,
  normalizeRequestTimePriority,
  orderRequestTimeSlotsForAssignment
} from '../../app/utils/requestTime.ts'

/**
 * 投稿计划优先级/属性规则与事务内分配行为：
 * - 共享规则：生效层级、属性匹配、满额降级、同优先级随机顺序
 * - 分配服务：自动分配、属性过滤、抢满重试、降级、手动选择校验
 * - 校验工具：优先级、投稿属性与时间范围的字段格式校验
 */

const sharedPath = fileURLToPath(new URL('../../app/utils/requestTime.ts', import.meta.url))

async function loadWithFixture(entryUrl: URL, modules: Record<string, string>) {
  const compiled = await build({
    entryPoints: [fileURLToPath(entryUrl)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'request-time-fixture',
        setup(builder) {
          builder.onResolve({ filter: /^~~\/app\/utils\/requestTime$/ }, () => ({ path: sharedPath }))
          builder.onResolve(
            { filter: /^(h3|drizzle-orm|~\/|~~\/)/ },
            (args) => ({ path: args.path, namespace: 'fixture' })
          )
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
            contents: modules[args.path],
            loader: 'js'
          }))
        }
      }
    ]
  })
  return import(
    `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
  )
}

const assignmentModules: Record<string, string> = {
  'drizzle-orm': `
    export const eq=(left,right)=>({op:'eq',left,right});
    export const and=(...parts)=>({op:'and',parts:parts.filter(Boolean)});
    export const gt=(left,right)=>({op:'gt',left,right});
    export const lte=(left,right)=>({op:'lte',left,right});
    export const sql=(strings,...values)=>({__sql:true,strings,values});
  `,
  '~/drizzle/schema': `
    const table=(name,fields)=>Object.fromEntries(fields.map(key=>[key,{table:name,key}]));
    export const requestTimes=table('RequestTime',['id','name','startTime','endTime','enabled','expected','accepted','priority','acceptMode']);
  `,
  '~~/server/utils/apiError': `
    export const createApiError=(statusCode,code,message)=>Object.assign(new Error(message),{statusCode,statusMessage:code,data:{code}});
  `,
  '~~/server/config/constants': `
    export const SERVER_ERROR_CODES=new Proxy({}, { get:(_,name)=>name });
  `
}

const { assignRequestTimeForSubmission } = await loadWithFixture(
  new URL('../../server/utils/requestTimeAssignment.ts', import.meta.url),
  assignmentModules
)

const currentTime = '2026-12-10 12:00:00'

function slot(overrides: Record<string, any> = {}) {
  return {
    id: 1,
    name: 'slot',
    startTime: '2026-12-01 00:00:00',
    endTime: '2026-12-31 23:59:59',
    enabled: true,
    expected: 0,
    accepted: 0,
    priority: 1,
    acceptMode: 'ANY',
    ...overrides
  }
}

function createAssignmentTx(initial: any[], hooks: { beforeUpdate?: (row: any) => void } = {}) {
  const rows = initial.map((row) => ({ ...row }))
  let locked = false

  const valueOf = (operand: any, row: any) =>
    operand && operand.table ? row[operand.key] : operand

  // 模拟 PostgreSQL timestamp 语义：忽略 T/空格 分隔差异与秒精度差异
  const normTime = (value: any) => {
    if (typeof value !== 'string') return value
    const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/.exec(
      value.trim()
    )
    if (!m) return value
    const frac = ((m[5] || '') + '000').slice(0, 3)
    return `${m[1]} ${m[2] || '00'}:${m[3] || '00'}:${m[4] || '00'}.${frac}`
  }

  const matches = (condition: any, row: any): boolean => {
    if (!condition) return true
    if (condition.__sql) {
      return row.expected <= 0 || row.accepted < row.expected
    }
    if (condition.op === 'and') return condition.parts.every((part: any) => matches(part, row))
    const left = valueOf(condition.left, row)
    const right = valueOf(condition.right, row)
    if (condition.op === 'eq') return left === right
    if (condition.op === 'gt') return normTime(left) > normTime(right)
    if (condition.op === 'lte') return normTime(left) <= normTime(right)
    throw new Error(`未支持的条件: ${condition.op}`)
  }

  const tx: any = {
    async execute(statement: any) {
      assert.match(statement.strings.join(''), /LOCK TABLE.*SHARE ROW EXCLUSIVE MODE/s)
      if (!locked) {
        // 已持有写锁的事务先提交；表锁取得后，其他写入等待本事务结束。
        for (const row of rows) hooks.beforeUpdate?.(row)
        locked = true
      }
    },
    select() {
      let predicate: any
      let limit: number | null = null
      const query: any = {
        from() {
          return query
        },
        where(next: any) {
          predicate = next
          return query
        },
        limit(next: number) {
          limit = next
          return query
        },
        orderBy() {
          return query
        },
        then(resolve: any, reject: any) {
          return Promise.resolve()
            .then(() => {
              const result = rows.filter((row) => matches(predicate, row)).map((row) => ({ ...row }))
              return limit === null ? result : result.slice(0, limit)
            })
            .then(resolve, reject)
        }
      }
      return query
    },
    update() {
      let changes: any
      let predicate: any
      return {
        set(next: any) {
          changes = next
          return {
            where(next: any) {
              predicate = next
              return {
                returning() {
                  const updated: any[] = []
                  for (const row of rows) {
                    // 并发窗口：在条件更新真正执行前修改数据，用于模拟被其他请求抢满
                    if (!locked) hooks.beforeUpdate?.(row)
                    if (!matches(predicate, row)) continue
                    if (changes.accepted?.__sql) {
                      row.accepted = row.accepted + 1
                    } else {
                      Object.assign(row, changes)
                    }
                    updated.push({ ...row })
                  }
                  return Promise.resolve(updated)
                }
              }
            }
          }
        }
      }
    }
  }

  return { tx, rows }
}

async function expectApiError(action: () => Promise<any>, code: string, statusCode = 403) {
  await assert.rejects(action, (error: any) => {
    assert.equal(error.statusCode, statusCode)
    assert.equal(error.data?.code, code)
    return true
  })
}

// ---------- 共享规则 ----------

test('evaluateRequestTimeSlots 按投稿类型计算生效层级与各计划状态', () => {
  const slots = [
    slot({ id: 1, priority: 5, acceptMode: 'ANY', expected: 2, accepted: 0 }),
    slot({ id: 2, priority: 5, acceptMode: 'ANY', expected: 1, accepted: 1 }),
    slot({ id: 3, priority: 4, acceptMode: 'NORMAL' }),
    slot({ id: 4, priority: 6, acceptMode: 'CARD_CODE' }),
    slot({ id: 5, priority: 3, acceptMode: 'ANY' })
  ]

  const normal = evaluateRequestTimeSlots(slots, 'NORMAL')
  assert.equal(normal.activeCount, 5)
  assert.equal(normal.compatibleCount, 4)
  assert.equal(normal.effectivePriority, 5)
  assert.deepEqual(
    normal.slots.map((item) => [item.slot.id, item.status]),
    [
      [4, 'accept_mismatch'],
      [1, 'selectable'],
      [2, 'full'],
      [3, 'lower_priority'],
      [5, 'lower_priority']
    ]
  )
  assert.deepEqual(normal.selectableSlots.map((item) => item.slot.id), [1])

  const card = evaluateRequestTimeSlots(slots, 'CARD_CODE')
  assert.equal(card.effectivePriority, 6)
  assert.equal(card.slots.find((item) => item.slot.id === 4)?.status, 'selectable')
  assert.equal(card.slots.find((item) => item.slot.id === 1)?.status, 'lower_priority')
  assert.equal(card.slots.find((item) => item.slot.id === 2)?.status, 'full')
  assert.equal(card.slots.find((item) => item.slot.id === 3)?.status, 'accept_mismatch')
})

test('旧数据与非法字段回退默认值，计划有效区间为左闭右开', () => {
  assert.equal(normalizeRequestTimePriority(undefined), 1)
  assert.equal(normalizeRequestTimePriority(null), 1)
  assert.equal(normalizeRequestTimePriority(0), 1)
  assert.equal(normalizeRequestTimePriority(1000), 1)
  assert.equal(normalizeRequestTimePriority(1.5), 1)
  assert.equal(normalizeRequestTimePriority('abc'), 1)
  assert.equal(normalizeRequestTimePriority('7'), 7)
  assert.equal(normalizeRequestTimePriority(999), 999)

  assert.equal(normalizeRequestTimeAcceptMode(undefined), 'ANY')
  assert.equal(normalizeRequestTimeAcceptMode('NORMAL'), 'NORMAL')
  assert.equal(normalizeRequestTimeAcceptMode('CARD_CODE'), 'CARD_CODE')
  assert.equal(normalizeRequestTimeAcceptMode('UNKNOWN'), 'ANY')

  const activeSlot = slot({ startTime: '2026-12-10 12:00:00', endTime: '2026-12-10 13:00:00' })
  assert.equal(isRequestTimeSlotActive(activeSlot, '2026-12-10 12:00:00'), true)
  assert.equal(isRequestTimeSlotActive(activeSlot, '2026-12-10 12:59:59'), true)
  assert.equal(isRequestTimeSlotActive(activeSlot, '2026-12-10 13:00:00'), false)
  assert.equal(isRequestTimeSlotActive({ ...activeSlot, enabled: false }, '2026-12-10 12:30:00'), false)

  // 兼容数据库空格分隔与接口/选择器 T 分隔、不同秒精度及同日计划
  const sameDaySpaceSlot = slot({
    startTime: '2026-12-19 00:00:00',
    endTime: '2026-12-19 23:59:59'
  })
  assert.equal(isRequestTimeSlotActive(sameDaySpaceSlot, '2026-12-19T12:00:00'), true)
  assert.equal(isRequestTimeSlotActive(sameDaySpaceSlot, '2026-12-19T23:59:59'), false)
  const sameDayTSlot = slot({
    startTime: '2026-12-19T00:00',
    endTime: '2026-12-19T23:59'
  })
  assert.equal(isRequestTimeSlotActive(sameDayTSlot, '2026-12-19 12:00:00'), true)
  assert.equal(isRequestTimeSlotActive(sameDayTSlot, '2026-12-19T23:59:00'), false)
  assert.equal(isRequestTimeSlotActive({ ...sameDaySpaceSlot, startTime: 'bad' }, '2026-12-19T12:00:00'), false)

  assert.equal(normalizeRequestTimeComparable('2026-12-19T12:00'), '2026-12-19 12:00:00.000')
  assert.equal(normalizeRequestTimeComparable('2026-12-19 12:00:00'), '2026-12-19 12:00:00.000')
  assert.equal(normalizeRequestTimeComparable('2026-12-19 12:00:00.5'), '2026-12-19 12:00:00.500')
  assert.equal(normalizeRequestTimeComparable('not-a-date'), null)
  assert.equal(normalizeRequestTimeComparable(''), null)
})

test('orderRequestTimeSlotsForAssignment 只保留匹配且未满的计划并按优先级分层随机', () => {
  const slots = [
    slot({ id: 1, priority: 1, acceptMode: 'ANY' }),
    slot({ id: 2, priority: 3, acceptMode: 'ANY', expected: 1, accepted: 1 }),
    slot({ id: 3, priority: 3, acceptMode: 'ANY' }),
    slot({ id: 4, priority: 3, acceptMode: 'ANY' }),
    slot({ id: 5, priority: 2, acceptMode: 'CARD_CODE' })
  ]

  const keepOrder = orderRequestTimeSlotsForAssignment(slots, 'NORMAL', () => 0.999)
  assert.deepEqual(keepOrder.map((item) => item.id), [3, 4, 1])

  const swapOrder = orderRequestTimeSlotsForAssignment(slots, 'NORMAL', () => 0)
  assert.deepEqual(swapOrder.map((item) => item.id), [4, 3, 1])
})

// ---------- 事务内分配 ----------

test('自动分配优先命中最高优先级的匹配计划并扣减名额', async () => {
  const { tx, rows } = createAssignmentTx([
    slot({ id: 1, name: '任意高优先级', priority: 5, expected: 2, accepted: 0 }),
    slot({ id: 2, name: '普通中优先级', priority: 4, acceptMode: 'NORMAL' }),
    slot({ id: 3, name: '点歌券中优先级', priority: 4, acceptMode: 'CARD_CODE' }),
    slot({ id: 4, name: '任意低优先级', priority: 1 })
  ])

  const result = await assignRequestTimeForSubmission(tx, {
    currentTime,
    submissionKind: 'NORMAL',
    selectedId: null
  })
  assert.equal(result.id, 1)
  assert.equal(result.accepted, 1)
  assert.equal(result.remaining, 1)
  assert.equal(result.autoAssigned, true)
  assert.equal(result.degraded, false)
  assert.equal(rows.find((row) => row.id === 1)?.accepted, 1)
})

test('高优先级层全部满额后降级到下一优先级，并跳过属性不匹配的楼层', async () => {
  const { tx, rows } = createAssignmentTx([
    slot({ id: 1, name: '满额任意', priority: 5, expected: 2, accepted: 2 }),
    slot({ id: 2, name: '普通层', priority: 4, acceptMode: 'NORMAL', expected: 0 }),
    slot({ id: 3, name: '点歌券层', priority: 4, acceptMode: 'CARD_CODE', expected: 0 }),
    slot({ id: 4, name: '低层', priority: 1, expected: 0 })
  ])

  const normal = await assignRequestTimeForSubmission(tx, {
    currentTime,
    submissionKind: 'NORMAL',
    selectedId: null
  })
  assert.equal(normal.id, 2)
  assert.equal(normal.priority, 4)
  assert.equal(normal.degraded, true)
  assert.equal(rows.find((row) => row.id === 2)?.accepted, 1)
  assert.equal(rows.find((row) => row.id === 4)?.accepted, 0)

  const card = await assignRequestTimeForSubmission(tx, {
    currentTime,
    submissionKind: 'CARD_CODE',
    selectedId: null
  })
  assert.equal(card.id, 3)
  assert.equal(card.degraded, true)
  assert.equal(rows.find((row) => row.id === 3)?.accepted, 1)
})

test('同优先级随机分配，并且只考虑属性匹配的计划', async () => {
  const originalRandom = Math.random
  try {
    const buildFixture = () => [
      slot({ id: 1, name: 'A', priority: 2, expected: 0 }),
      slot({ id: 2, name: 'B', priority: 2, expected: 0 }),
      slot({ id: 3, name: '点歌券高优', priority: 9, acceptMode: 'CARD_CODE', expected: 0 })
    ]

    Math.random = () => 0.999
    const first = createAssignmentTx(buildFixture())
    const firstResult = await assignRequestTimeForSubmission(first.tx, {
      currentTime,
      submissionKind: 'NORMAL',
      selectedId: null
    })
    assert.equal(firstResult.id, 1)

    Math.random = () => 0
    const second = createAssignmentTx(buildFixture())
    const secondResult = await assignRequestTimeForSubmission(second.tx, {
      currentTime,
      submissionKind: 'NORMAL',
      selectedId: null
    })
    assert.equal(secondResult.id, 2)

    // 点歌券专属高优先级计划不影响普通投稿的生效层
    assert.equal(secondResult.degraded, false)
    assert.equal(second.rows.find((row) => row.id === 3)?.accepted, 0)
  } finally {
    Math.random = originalRandom
  }
})

test('随机抽中候选在扣减瞬间被抢满时自动重试剩余候选', async () => {
  const originalRandom = Math.random
  try {
    Math.random = () => 0.999
    const { tx, rows } = createAssignmentTx(
      [
        slot({ id: 1, name: 'A', priority: 2, expected: 1, accepted: 0 }),
        slot({ id: 2, name: 'B', priority: 2, expected: 1, accepted: 0 })
      ],
      {
        beforeUpdate(row) {
          if (row.id === 1 && row.accepted === 0) {
            row.accepted = 1
          }
        }
      }
    )

    const result = await assignRequestTimeForSubmission(tx, {
      currentTime,
      submissionKind: 'NORMAL',
      selectedId: null
    })
    assert.equal(result.id, 2)
    assert.equal(result.accepted, 1)
    assert.equal(rows.find((row) => row.id === 1)?.accepted, 1)
    assert.equal(rows.find((row) => row.id === 2)?.accepted, 1)
  } finally {
    Math.random = originalRandom
  }
})

test('手动选择仅允许当前生效层内的可投计划', async () => {
  const fixture = () => [
    slot({ id: 1, name: '高优', priority: 5, expected: 2, accepted: 0 }),
    slot({ id: 2, name: '低优', priority: 2, expected: 0 }),
    slot({ id: 3, name: '仅普通', priority: 3, acceptMode: 'NORMAL' }),
    slot({ id: 4, name: '满额', priority: 1, expected: 1, accepted: 1 })
  ]

  const { tx, rows } = createAssignmentTx(fixture())
  const success = await assignRequestTimeForSubmission(tx, {
    currentTime,
    submissionKind: 'NORMAL',
    selectedId: 1
  })
  assert.equal(success.id, 1)
  assert.equal(success.autoAssigned, false)
  assert.equal(success.accepted, 1)
  assert.equal(rows.find((row) => row.id === 1)?.accepted, 1)

  const lower = createAssignmentTx(fixture())
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(lower.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: 2
      }),
    'SONG_REQUEST_TIME_SELECTED_INVALID'
  )

  const mismatch = createAssignmentTx(fixture())
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(mismatch.tx, {
        currentTime,
        submissionKind: 'CARD_CODE',
        selectedId: 3
      }),
    'SONG_REQUEST_TIME_SELECTED_ACCEPT_MISMATCH'
  )

  const full = createAssignmentTx(fixture())
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(full.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: 4
      }),
    'SONG_REQUEST_TIME_SELECTED_FULL'
  )

  const missing = createAssignmentTx(fixture())
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(missing.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: 999
      }),
    'SONG_REQUEST_TIME_SELECTED_INVALID'
  )
})

test('手动选择的计划在扣减瞬间被抢满时返回已满错误（含同日空格与 T 分隔混合）', async () => {
  const { tx } = createAssignmentTx(
    [slot({ id: 1, name: '高优', priority: 5, expected: 1, accepted: 0 })],
    {
      beforeUpdate(row) {
        if (row.id === 1 && row.accepted === 0) row.accepted = 1
      }
    }
  )

  await expectApiError(
    () =>
      assignRequestTimeForSubmission(tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: 1
      }),
    'SONG_REQUEST_TIME_SELECTED_FULL'
  )

  const sameDay = createAssignmentTx(
    [
      slot({
        id: 1,
        name: '同日计划',
        priority: 5,
        startTime: '2026-12-19 00:00:00',
        endTime: '2026-12-19 23:59:59',
        expected: 1,
        accepted: 0
      })
    ],
    {
      beforeUpdate(row) {
        if (row.id === 1 && row.accepted === 0) row.accepted = 1
      }
    }
  )
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(sameDay.tx, {
        currentTime: '2026-12-19T12:00:00',
        submissionKind: 'NORMAL',
        selectedId: 1
      }),
    'SONG_REQUEST_TIME_SELECTED_FULL'
  )
})

test('手动选择扣减失败后按最新有效计划返回属性不匹配/已失效错误', async () => {
  // 并发期间管理员把属性改为仅点歌券且名额已满 → 复查应返回属性不匹配
  const mismatch = createAssignmentTx(
    [slot({ id: 1, name: '高优', priority: 5, acceptMode: 'ANY', expected: 1, accepted: 0 })],
    {
      beforeUpdate(row) {
        if (row.id === 1) {
          row.acceptMode = 'CARD_CODE'
          row.accepted = 1
        }
      }
    }
  )
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(mismatch.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: 1
      }),
    'SONG_REQUEST_TIME_SELECTED_ACCEPT_MISMATCH'
  )

  // 并发期间计划被禁用 → 复查返回不可选
  const disabled = createAssignmentTx(
    [slot({ id: 1, name: '高优', priority: 5, expected: 1, accepted: 0 })],
    {
      beforeUpdate(row) {
        if (row.id === 1) row.enabled = false
      }
    }
  )
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(disabled.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: 1
      }),
    'SONG_REQUEST_TIME_SELECTED_INVALID'
  )

  // 并发期间时段被移出有效时间 → 复查返回不可选
  const expired = createAssignmentTx(
    [slot({ id: 1, name: '高优', priority: 5, expected: 1, accepted: 0 })],
    {
      beforeUpdate(row) {
        if (row.id === 1) {
          row.startTime = '2026-12-11 00:00:00'
          row.endTime = '2026-12-12 00:00:00'
        }
      }
    }
  )
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(expired.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: 1
      }),
    'SONG_REQUEST_TIME_SELECTED_INVALID'
  )

})

test('无匹配属性/全部满额/无有效计划分别返回对应错误码', async () => {
  const onlyCard = createAssignmentTx([
    slot({ id: 1, priority: 3, acceptMode: 'CARD_CODE', expected: 0 })
  ])
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(onlyCard.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: null
      }),
    'SONG_REQUEST_TIME_NO_MATCHING'
  )

  const allFull = createAssignmentTx([
    slot({ id: 1, priority: 3, expected: 1, accepted: 1 }),
    slot({ id: 2, priority: 1, acceptMode: 'CARD_CODE', expected: 0, accepted: 0 })
  ])
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(allFull.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: null
      }),
    'SONG_REQUEST_TIME_FULL'
  )

  const inactive = createAssignmentTx([
    slot({ id: 1, startTime: '2026-12-11 00:00:00', endTime: '2026-12-12 00:00:00' }),
    slot({ id: 2, enabled: false })
  ])
  await expectApiError(
    () =>
      assignRequestTimeForSubmission(inactive.tx, {
        currentTime,
        submissionKind: 'NORMAL',
        selectedId: null
      }),
    'SONG_REQUEST_TIME_CLOSED'
  )
})

test('接收方式并发改为仅点歌券且仍未满时，普通投稿不能扣额', async () => {
  for (const selectedId of [null, 1]) {
    const { tx, rows } = createAssignmentTx(
      [slot({ id: 1, priority: 5, expected: 10 }), slot({ id: 2, priority: 1 })],
      { beforeUpdate(row) { if (row.id === 1) row.acceptMode = 'CARD_CODE' } }
    )
    const action = () => assignRequestTimeForSubmission(tx, { currentTime, submissionKind: 'NORMAL', selectedId })
    if (selectedId === null) assert.equal((await action()).id, 2)
    else await expectApiError(action, 'SONG_REQUEST_TIME_SELECTED_ACCEPT_MISMATCH')
    assert.equal(rows[0].accepted, 0)
    assert.equal(rows[1].accepted, selectedId === null ? 1 : 0)
  }
})

test('候选降级或其他计划升层后，自动重新选最高层，手动选择拒绝改派', async () => {
  for (const changedId of [1, 2]) {
    for (const selectedId of [null, 1]) {
      const { tx, rows } = createAssignmentTx(
        [slot({ id: 1, priority: 5 }), slot({ id: 2, priority: 2 })],
        { beforeUpdate(row) { if (row.id === changedId) row.priority = changedId === 1 ? 1 : 9 } }
      )
      const action = () => assignRequestTimeForSubmission(tx, { currentTime, submissionKind: 'NORMAL', selectedId })
      if (selectedId === null) assert.equal((await action()).id, 2)
      else await expectApiError(action, 'SONG_REQUEST_TIME_SELECTED_INVALID')
      assert.equal(rows[0].accepted, 0)
      assert.equal(rows[1].accepted, selectedId === null ? 1 : 0)
    }
  }
})

test('容量并发缩减后，成功响应使用实际容量和剩余额', async () => {
  for (const selectedId of [null, 1]) {
    const { tx, rows } = createAssignmentTx(
      [slot({ expected: 10, accepted: 1 })],
      { beforeUpdate(row) { row.expected = 2 } }
    )
    const result = await assignRequestTimeForSubmission(tx, { currentTime, submissionKind: 'NORMAL', selectedId })
    assert.equal(rows[0].accepted, 2)
    assert.equal(result.expected, 2)
    assert.equal(result.accepted, 2)
    assert.equal(result.remaining, 0)
  }
})

const restoreModules: Record<string, string> = {
  ...assignmentModules,
  'h3': `export const defineEventHandler = fn => fn; export const readBody = async event => event.body;`,
  '~/drizzle/db': `export const db = { transaction: fn => globalThis.__requestTimeRestoreDb.transaction(fn) };`,
  '~/drizzle/schema': assignmentModules['~/drizzle/schema'] + `
    export const adminAuditLogs={}, apiKeyPermissions={}, apiKeys={}, apiLogs={}, cardCodeRedeemLogs={}, cardCodes={},
      collaborationLogs={}, emailTemplates={}, gradeClass={}, notificationSettings={}, notifications={}, playTimes={},
      schedules={}, semesters={}, songBlacklists={}, songCollaborators={}, songReplayRequests={}, songs={}, systemSettings={},
      userIdentities={}, users={}, userStatusLogs={}, votes={};`,
  '~~/server/utils/permission-admin': `export const normalizeSubmittedTemplates = value => value;`,
  '~~/app/utils/admin-permissions': `export const hasAdminPermission = () => true;
    export const normalizePermissionTokens = value => value; export const PRIV_ORGANIZATION_LABEL = 'organization-label';`,
  '~/utils/organization-labels': `export const ORGANIZATION_LABEL_FIELDS = []; export const parseOrganizationLabel = value => value;`,
  '~~/server/utils/music-source-plugins/backup': `export const restorePluginRecord = async () => {};`,
  '~~/server/utils/storage/file-backup': `export const quarantineStorageForRestore = async () => {};
    export const restoreStorageRecord = async () => {};`,
  '~~/server/utils/restoreScheduleSongPool': `export const restoreScheduleSongPoolRecord = async () => {};`,
  '~~/server/api/admin/system-settings/secretMask': `export const omitMaskedSystemSettingsSecrets = value => value;`,
  '~~/server/utils/astrbot-backup': `export const restoreAstrbotBindings = async () => {};`,
  '~~/server/utils/play-time-default': `export const clearDefaultPlayTime = async () => {};`,
  '~~/server/utils/play-slot': `export const readBroadcastPolicyBackup = () => ({});`,
  '~~/server/services/broadcastPlayback': `export const prepareBroadcastSafetyChange = async () => {};`,
  '~~/server/utils/theme-config': `export const validateThemeConfig = () => {};`,
  '~~/server/utils/system-settings-defaults': `export const normalizeScheduleVisibilitySettings = value => value;`,
  '~~/server/utils/serverTime': `export const getServerDate = () => new Date('2026-12-10T04:00:00Z');`,
  '~~/server/utils/card-code-backup': `export const restoreCardCodeAssignmentRecord = async () => {};
    export const syncRestoredCardCodeAssignment = async () => {};`,
  '~~/server/utils/sequence-sync': `export const syncAllSequences = async () => {};`,
  '~~/server/utils/admin-audit': `export const recordAdminAudit = async () => {};`,
  '~~/server/utils/storage/song-storage': `export const sanitizeRestoredStorageKey = value => value;`,
  '~~/server/services/smtpService': `export const SmtpService = {};`,
  '~~/server/utils/admin-route-access': `export const requireAdminRouteAccess = event => event.context.user;`,
  '~~/server/utils/backup-restore-policy': `export const assertCanRestoreUserRecord = () => {};
    export const assertCanRestoreRoleTemplates = () => {};`
}

const { default: restoreChunk } = await loadWithFixture(
  new URL('../../server/api/admin/backup/restore-chunk.post.ts', import.meta.url),
  restoreModules
)

test('分块恢复的新建与更新保留计划分配规则，并归一化旧备份及非法字段', async () => {
  const cases = [
    { fields: { priority: '900', acceptMode: 'CARD_CODE' }, priority: 900, acceptMode: 'CARD_CODE' },
    { fields: {}, priority: 1, acceptMode: 'ANY' },
    { fields: { priority: 1000, acceptMode: 'UNKNOWN' }, priority: 1, acceptMode: 'ANY' }
  ]
  try {
    for (const mode of ['merge', 'overwrite']) {
      for (const exists of [false, true]) {
        for (const fixture of cases) {
          let saved: any = exists ? slot({ priority: 7, acceptMode: 'NORMAL' }) : null
          const tx = {
            query: { requestTimes: { findFirst: async () => saved } },
            insert() {
              return { values: async (values: any) => { saved = { priority: 1, acceptMode: 'ANY', ...values } } }
            },
            update() {
              return { set: (values: any) => ({ where: async () => { saved = { ...saved, ...values } } }) }
            }
          }
          ;(globalThis as any).__requestTimeRestoreDb = { transaction: (fn: any) => fn(tx) }
          const record: Record<string, any> = slot()
          delete record.priority
          delete record.acceptMode
          Object.assign(record, fixture.fields)
          const result = await restoreChunk({
            context: { user: { id: 1, role: 'SUPER_ADMIN' } },
            body: { tableName: 'requestTimes', mode, records: [record] }
          })
          assert.equal(result.stats.errors, 0)
          assert.equal(result.stats.created, exists ? 0 : 1)
          assert.equal(result.stats.updated, exists ? 1 : 0)
          assert.equal(saved.priority, fixture.priority)
          assert.equal(saved.acceptMode, fixture.acceptMode)
        }
      }
    }
  } finally {
    delete (globalThis as any).__requestTimeRestoreDb
  }
})

// ---------- 创建时的字段格式校验 ----------

const validationModules: Record<string, string> = {
  '~~/server/utils/apiError': assignmentModules['~~/server/utils/apiError'],
  '~~/server/config/constants': assignmentModules['~~/server/config/constants'],
}

const {
  assertRequestTimeRange,
  resolveRequestTimeAcceptModeInput,
  resolveRequestTimePriorityInput
} = await loadWithFixture(
  new URL('../../server/utils/requestTimeValidation.ts', import.meta.url),
  validationModules
)

test('优先级与投稿属性字段校验拒绝非法输入', async () => {
  assert.equal(resolveRequestTimePriorityInput(undefined, 3), 3)
  assert.equal(resolveRequestTimePriorityInput('5'), 5)
  assert.equal(resolveRequestTimeAcceptModeInput(undefined, 'ANY'), 'ANY')
  assert.equal(resolveRequestTimeAcceptModeInput('CARD_CODE'), 'CARD_CODE')

  for (const invalid of [0, 1000, 1.5, 'abc', '', null]) {
    await expectApiError(
      () => Promise.resolve().then(() => resolveRequestTimePriorityInput(invalid)),
      'REQUEST_TIME_INVALID_PRIORITY',
      400
    )
  }
  await expectApiError(
    () => Promise.resolve().then(() => resolveRequestTimeAcceptModeInput('OTHER')),
    'REQUEST_TIME_INVALID_ACCEPT_MODE',
    400
  )
  await expectApiError(
    () =>
      Promise.resolve().then(() =>
        assertRequestTimeRange('2026-12-10 00:00:00', '2026-12-10 00:00:00')
      ),
    'REQUEST_TIME_INVALID_RANGE',
    400
  )
  // 混合分隔符/精度时按真实时间比较，不能靠字符串顺序绕过起止校验
  await expectApiError(
    () =>
      Promise.resolve().then(() =>
        assertRequestTimeRange('2026-12-19 10:00:00', '2026-12-19T09:00:00')
      ),
    'REQUEST_TIME_INVALID_RANGE',
    400
  )
  await expectApiError(
    () =>
      Promise.resolve().then(() =>
        assertRequestTimeRange('2026-12-19T10:00', '2026-12-19 10:00:00')
      ),
    'REQUEST_TIME_INVALID_RANGE',
    400
  )
  await expectApiError(
    () =>
      Promise.resolve().then(() =>
        assertRequestTimeRange('not-a-date', '2026-12-19 10:00:00')
      ),
    'REQUEST_TIME_INVALID_RANGE',
    400
  )
  assert.doesNotThrow(() =>
    assertRequestTimeRange('2026-12-19T10:00', '2026-12-19 11:00:00')
  )
  assert.doesNotThrow(() =>
    assertRequestTimeRange('2026-12-19 10:00:00', '2026-12-19T11:00')
  )
  for (const [startTime, endTime] of [
    [null, '2026-12-10 00:00:00'],
    ['2026-12-10 00:00:00', null],
    ['', ''],
    [undefined, undefined]
  ] as const) {
    await expectApiError(
      () => Promise.resolve().then(() => assertRequestTimeRange(startTime, endTime)),
      'REQUEST_TIME_REQUIRED',
      400
    )
  }
})
