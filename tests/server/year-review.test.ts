import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

/**
 * 真实运行年度回顾接口：年份与查询边界按北京时间计算，最活跃月份按北京时间分组。
 */

const source = fileURLToPath(new URL('../../server/api/user/year-review.get.ts', import.meta.url))

const captured = {
  boundaries: [] as Date[],
  sqlText: ''
}

const modules: Record<string, string> = {
  h3: `export const defineEventHandler = fn => fn;`,
  '~~/server/utils/apiError': `export const createApiError = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });`,
  '~/utils/timeUtils': `export const createBeijingTime = (year, month, day, hour = 0, minute = 0, second = 0) => new Date(Date.UTC(year, month, day, hour - 8, minute, second));
    export const getBeijingDateString = () => new Date((globalThis.getSyncedTimestamp?.() ?? Date.now()) + 8 * 3600 * 1000).toISOString().slice(0, 10);`,
  '~/drizzle/schema': `export const songs = { id: 'id', requesterId: 'requesterId', createdAt: 'createdAt', artist: 'artist', musicPlatform: 'musicPlatform', played: 'played', title: 'title', cover: 'cover' };
    export const votes = { userId: 'userId', createdAt: 'createdAt' };`,
  'drizzle-orm': `
    export const and = (...parts) => parts;
    export const eq = (column, value) => ({ op: 'eq', column, value });
    export const asc = (column) => ({ op: 'asc', column });
    export const count = (column) => ({ op: 'count', column });
    export const desc = (column) => ({ op: 'desc', column });
    export const gte = (column, value) => { globalThis.__yrBoundaries.push(value); return { op: 'gte', column, value }; };
    export const lt = (column, value) => { globalThis.__yrBoundaries.push(value); return { op: 'lt', column, value }; };
    export const sql = (strings, ...values) => ({ sql: strings.join('?'), values });
  `,
  '~/drizzle/db': `export const db = { select: (...args) => globalThis.__yrDb.select(...args), execute: (...args) => globalThis.__yrDb.execute(...args) };`
}

Object.assign(globalThis as any, { __yrBoundaries: captured.boundaries })

const compiled = await build({
  entryPoints: [source],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'year-review-fixture',
      setup(b) {
        b.onResolve({ filter: /^(h3|drizzle-orm|~\/|~~\/)/ }, (args) => ({ path: args.path, namespace: 'fixture' }))
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ contents: modules[args.path], loader: 'js' }))
      }
    }
  ]
})

const { default: handler } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)

function chain(rows: unknown[]) {
  const c: any = {
    from: () => c,
    where: () => c,
    groupBy: () => c,
    orderBy: () => c,
    limit: () => c,
    then: (resolve: (value: unknown) => void) => resolve(rows)
  }
  return c
}

test('北京时间已跨年时按北京时间年份筛选，窗口边界为北京时间年初零点对应的 UTC 时刻', async () => {
  captured.boundaries.length = 0
  const fixedNow = Date.parse('2025-12-31T16:30:00Z')
  Object.assign(globalThis as any, {
    getSyncedTimestamp: () => fixedNow,
    __yrDb: {
      select: () => chain([{ count: 0, artist: null, platform: null }]),
      execute: async (query: { sql: string }) => {
        captured.sqlText = query.sql
        return [{ month: 1, count: 3 }]
      }
    }
  })

  const result = await handler({ context: { user: { id: 7 } } })

  assert.equal(result.data.year, 2026)
  assert.equal(result.data.activeMonth, 1)
  // 北京时间 2025-12-31 16:30 仍是 2025 年，UTC 已是 2025-12-31 16:30
  const start = captured.boundaries.find((d) => d instanceof Date)
  assert.ok(start)
  assert.equal(start.toISOString(), '2025-12-31T16:00:00.000Z')
  assert.ok(captured.boundaries.some((d) => d.getTime() === Date.parse('2026-12-31T16:00:00.000Z')))
  // 月份按 UTC 存储时间换算到 Asia/Shanghai 再取月，跨月投稿归入北京时间的月份
  assert.match(captured.sqlText, /AT TIME ZONE 'UTC'/)
  assert.match(captured.sqlText, /AT TIME ZONE 'Asia\/Shanghai'/)
})

test('北京时间尚未跨年时年份取当年，边界不提前一天', async () => {
  captured.boundaries.length = 0
  const fixedNow = Date.parse('2025-12-31T15:59:59Z')
  Object.assign(globalThis as any, {
    getSyncedTimestamp: () => fixedNow,
    __yrDb: {
      select: () => chain([{ count: 0, artist: null, platform: null }]),
      execute: async () => [{ month: 12, count: 1 }]
    }
  })

  const result = await handler({ context: { user: { id: 7 } } })

  // 北京时间 2025-12-31 23:59:59，仍在 2025 年
  assert.equal(result.data.year, 2025)
  assert.ok(captured.boundaries.some((d) => d.getTime() === Date.parse('2024-12-31T16:00:00.000Z')))
  assert.ok(captured.boundaries.some((d) => d.getTime() === Date.parse('2025-12-31T16:00:00.000Z')))
})
