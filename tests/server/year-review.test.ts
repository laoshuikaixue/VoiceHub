import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { PgDialect } from 'drizzle-orm/pg-core'

/**
 * 真实运行年度回顾接口：年份与查询边界按北京时间计算，最活跃月份按北京时间分组。
 */

const source = fileURLToPath(new URL('../../server/api/user/year-review.get.ts', import.meta.url))

const root = fileURLToPath(new URL('../../', import.meta.url))
const dialect = new PgDialect()
const captured: Array<{ sql: string; params: unknown[] }> = []

const compiled = await build({
  entryPoints: [source],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  define: { 'import.meta.server': 'true' },
  plugins: [
    {
      name: 'year-review-fixture',
      setup(b) {
        b.onResolve({ filter: /^~\/drizzle\/db$/ }, () => ({ path: 'db', namespace: 'fixture' }))
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents:
            'export const db = { select: (...args) => globalThis.__yrDb.select(...args), selectDistinct: (...args) => globalThis.__yrDb.select(...args) };',
          loader: 'js'
        }))
        b.onResolve({ filter: /^~~?\// }, ({ path }) => ({
          path: resolve(
            root,
            `${path.startsWith('~~/') ? path.slice(3) : `app/${path.slice(2)}`}.ts`
          )
        }))
        b.onResolve({ filter: /^(h3|drizzle-orm|dayjs)(\/.*)?$/ }, ({ path }) => ({
          path: import.meta.resolve(path),
          external: true
        }))
      }
    }
  ]
})

const { default: handler } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)

function database(dates: Array<string | Date>) {
  return {
    select(fields?: Record<string, unknown>) {
      const rows =
        fields && 'title' in fields
          ? dates.map((createdAt, index) => ({
              id: index + 1,
              title: '歌曲',
              artist: '歌手',
              cover: null,
              played: false,
              musicPlatform: 'netease',
              durationSeconds: null,
              semester: null,
              createdAt
            }))
          : []
      const c: any = {
        from: () => c,
        where: (condition: any) => {
          captured.push(dialect.sqlToQuery(condition))
          return c
        },
        innerJoin: () => c,
        groupBy: () => c,
        orderBy: () => c,
        limit: () => c,
        then: (resolve: (value: unknown) => void) => resolve(rows)
      }
      return c
    }
  }
}

function useDatabase(t: any, dates: Array<string | Date> = []) {
  captured.length = 0
  const original = Object.getOwnPropertyDescriptor(globalThis, '__yrDb')
  Object.assign(globalThis, { __yrDb: database(dates) })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, '__yrDb', original)
    else Reflect.deleteProperty(globalThis, '__yrDb')
  })
}

test('北京时间已跨年时按北京时间年份筛选，窗口边界为北京时间年初零点对应的 UTC 时刻', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-12-31T16:30:00Z') })
  useDatabase(t, ['2025-12-31 16:30:00'])

  const result = await handler({ context: { user: { id: 7 } } })

  assert.equal(result.data.year, 2026)
  assert.equal(result.data.activeMonth, 1)
  assert.equal(result.data.totalRequests, 1)
  assert.ok(captured.length > 0)
  for (const query of captured) {
    assert.deepEqual(query.params.slice(-2), [
      '2025-12-31T16:00:00.000Z',
      '2026-12-31T16:00:00.000Z'
    ])
    assert.ok(query.params.includes(7))
  }
})

test('北京时间尚未跨年时年份取当年，边界不提前一天', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-12-31T15:59:59Z') })
  useDatabase(t, ['2025-12-31 15:59:59'])

  const result = await handler({ context: { user: { id: 7 } } })

  // 北京时间 2025-12-31 23:59:59，仍在 2025 年
  assert.equal(result.data.year, 2025)
  assert.equal(result.data.activeMonth, 12)
  assert.ok(captured.length > 0)
  for (const query of captured) {
    assert.deepEqual(query.params.slice(-2), [
      '2024-12-31T16:00:00.000Z',
      '2025-12-31T16:00:00.000Z'
    ])
  }
})

for (const dates of [
  ['2026-03-31 15:59:59', '2026-03-31 16:00:00', '2026-03-31 16:30:00'],
  [
    new Date('2026-03-31T15:59:59Z'),
    new Date('2026-03-31T16:00:00Z'),
    new Date('2026-03-31T16:30:00Z')
  ]
]) {
  test(`跨月投稿按北京时间聚合，支持 ${typeof dates[0] === 'string' ? 'UTC 墙钟字符串' : 'Date'} 输入`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T00:00:00Z') })
    useDatabase(t, dates)
    const result = await handler({ context: { user: { id: 7 } } })
    assert.equal(result.data.activeMonth, 4)
    assert.equal(result.data.totalRequests, 3)
  })
}

test('无投稿时最活跃月份为空', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T00:00:00Z') })
  useDatabase(t)
  const result = await handler({ context: { user: { id: 7 } } })
  assert.equal(result.data.activeMonth, null)
  assert.equal(result.data.totalRequests, 0)
})

test('最活跃月份并列时返回较早月份', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T00:00:00Z') })
  useDatabase(t, ['2026-04-01 00:00:00', '2026-01-01 00:00:00'])
  const result = await handler({ context: { user: { id: 7 } } })
  assert.equal(result.data.activeMonth, 1)
})

test('年度接口查询全部指标时仅读取本人记录，获票排除本人且不暴露投票者', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T00:00:00Z') })
  useDatabase(t)
  const result = await handler({ context: { user: { id: 7 } } })
  assert.equal(captured.length, 5)
  const incoming = captured.find((query) => query.sql.includes('"Vote"."userId" <>'))
  assert.ok(incoming)
  assert.ok(incoming.sql.includes('"Song"."requesterId" ='))
  assert.equal(incoming.params.filter((value) => value === 7).length, 2)
  const collaborators = captured.find((query) =>
    query.sql.includes('"song_collaborators"."user_id"')
  )
  assert.ok(collaborators?.params.includes('ACCEPTED'))
  assert.ok(!JSON.stringify(result).includes('userId'))
})

test('未登录用户不能读取年度统计', async () => {
  await assert.rejects(
    () => handler({ context: {} }),
    (error: any) => error.statusCode === 401
  )
})
