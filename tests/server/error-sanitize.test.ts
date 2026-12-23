import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { createError, defineEventHandler } from 'h3'
import { rethrowSanitizedError } from '../../server/utils/apiError.ts'

/**
 * 真实运行 apiError 的兜底函数与备份测试端点：5xx 和失败返回不得携带内部错误原文。
 */

const root = fileURLToPath(new URL('../../', import.meta.url))
const modules: Record<string, string> = {
  h3: `export const defineEventHandler = fn => fn; export const readBody = async e => e.body;`,
  '~~/server/utils/apiError': `export const createApiError = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });`,
  '~~/server/config/constants': `export const SERVER_ERROR_CODES = { COMMON_INVALID_PARAMS: 'COMMON_INVALID_PARAMS' };`,
  '~~/server/services/autoBackupService': `export const getAutoBackupConfig = async () => ({ methods: { telegram: { botToken: 'BOT_TOKEN', chatId: '42' } } });`,
  '~~/server/utils/admin-audit': `export const ADMIN_AUDIT_RESULT = { SUCCESS: 'success', FAILURE: 'failure' }; export const recordAdminAudit = async () => {};`
}

const compiled = await build({
  entryPoints: [`${root}server/api/admin/backup/test-telegram.post.ts`],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'sanitize-fixture',
      setup(b) {
        b.onResolve({ filter: /^(h3|~~\/server\/)/ }, (args) => ({
          path: args.path,
          namespace: 'fixture'
        }))
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: modules[args.path],
          loader: 'js'
        }))
      }
    }
  ]
})
const { default: handler } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)

test('业务 4xx 原样抛出，不改变状态码与 message', () => {
  const error = Object.assign(new Error('缺少参数'), {
    statusCode: 400,
    code: 'COMMON_INVALID_PARAMS'
  })
  assert.throws(
    () => rethrowSanitizedError(error, '兜底文案'),
    (thrown: unknown) => thrown === error
  )
})

test('5xx 与非 HTTP 错误统一为 500 通用文案，原始原因只写日志', (t) => {
  const logged: unknown[][] = []
  t.mock.method(console, 'error', (...args: unknown[]) => logged.push(args))
  for (const error of [
    Object.assign(new Error('getaddrinfo ENOTFOUND internal-db.local'), { statusCode: 500 }),
    new Error('connect ECONNREFUSED 10.0.0.8:5432'),
    'raw string failure'
  ]) {
    assert.throws(
      () => rethrowSanitizedError(error, '操作失败', '操作失败:'),
      (thrown: any) => {
        assert.equal(thrown.statusCode, 500)
        assert.equal(thrown.message, '操作失败')
        assert.equal(thrown.data, undefined)
        return true
      }
    )
  }
  assert.equal(logged.length, 3)
  assert.equal(logged[0][0], '操作失败:')
  assert.equal((logged[0][1] as Error).message, 'getaddrinfo ENOTFOUND internal-db.local')
})

test('备份连接测试失败时 200 响应不返回内部错误原文', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    throw new Error('getaddrinfo ENOTFOUND internal-db.local token=BOT_TOKEN')
  }) as typeof fetch
  try {
    const out = await handler({ body: {}, context: {} })
    assert.equal(out.success, false)
    assert.equal(out.message, 'Telegram Bot 连接测试失败')
    assert.ok(!JSON.stringify(out).includes('internal-db.local'))
    assert.ok(!JSON.stringify(out).includes('BOT_TOKEN'))
  } finally {
    globalThis.fetch = originalFetch
  }
})

function expose(t: any, name: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else Reflect.deleteProperty(globalThis, name)
  })
}

async function loadFixture(relative: string, fixtures: Record<string, string> = {}, banner = '') {
  const compiled = await build({
    entryPoints: [resolve(root, relative)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    define: { 'import.meta.server': 'true' },
    banner: { js: banner },
    plugins: [
      {
        name: 'error-sanitize-regressions',
        setup(b) {
          b.onResolve({ filter: /.*/ }, ({ path }) =>
            path in fixtures ? { path, namespace: 'fixture' } : undefined
          )
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
            contents: fixtures[path],
            loader: 'js'
          }))
          b.onResolve({ filter: /^~~?\// }, ({ path }) => ({
            path: resolve(
              root,
              `${path.startsWith('~~/') ? path.slice(3) : `app/${path.slice(2)}`}.ts`
            )
          }))
          b.onResolve({ filter: /^[^./]/ }, ({ path, kind }) =>
            kind === 'entry-point' ? undefined : { path: import.meta.resolve(path), external: true }
          )
        }
      }
    ]
  })
  return import(
    `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
  )
}

const backupFixtures: Record<string, string> = {
  '~/drizzle/db':
    'export const db = { select: (...args) => globalThis.__sanitizeDb.select(...args), update: (...args) => globalThis.__sanitizeDb.update(...args) };',
  '~~/server/utils/music-source-plugins/backup': 'export const pluginBackupTables = {};',
  '~~/server/utils/storage/file-backup': 'export const storageBackupTables = {};',
  '~~/server/utils/s3Client':
    'export const uploadToS3 = () => { throw new Error("意外调用外部服务") };',
  '~~/server/utils/githubGitClient':
    'export const buildBackupCommitMessage = () => ""; export const buildRepoFilePath = () => ""; export const commitBackupFile = () => { throw new Error("意外调用外部服务") };',
  '~~/server/utils/outbound-url':
    'export const fetchSafeOutbound = () => { throw new Error("意外调用外部服务") };',
  '~~/server/utils/system-settings-helper':
    'export const getSystemSettingsCached = async () => null;',
  '~~/server/services/astrbotGroupService':
    'export const enqueueAstrbotGroupEvent = (...args) => globalThis.__sanitizeEvents.push(args);'
}

const backupService = await loadFixture('server/services/autoBackupService.ts', backupFixtures)
const { default: backupStatus } = await loadFixture(
  'server/api/open/backup/status/[id].get.ts',
  backupFixtures
)

function backupDatabase(record: any) {
  const chain = (rows: any[]) => {
    const c: any = {
      from: () => c,
      where: () => c,
      orderBy: () => c,
      limit: () => c,
      then: (done: any) => done(rows)
    }
    return c
  }
  return {
    select: (fields?: Record<string, unknown>) =>
      chain(fields && 'cnt' in fields ? [{ cnt: 0 }] : [record]),
    update: () => ({
      set: (values: any) => {
        Object.assign(record, values)
        return chain([])
      }
    })
  }
}

test('备份上传失败的返回、持久化与群通知不包含上游错误原文', async (t) => {
  const methods = [
    { method: 'S3', success: false, error: null },
    { method: 'WebDAV', success: false, error: null },
    { method: 'GitHub', success: false, error: null }
  ]
  const record = { id: 7, methods: JSON.stringify(methods), success: false }
  const events: unknown[][] = []
  expose(t, '__sanitizeDb', backupDatabase(record))
  expose(t, '__sanitizeEvents', events)
  const logger = t.mock.method(console, 'error', () => {})
  t.mock.method(console, 'log', () => {})
  const out = await backupService.executeUploads({
    historyId: 7,
    filename: 'backup.json',
    json: '{}',
    config: {},
    enabledMethods: methods.map(({ method }, index) => ({
      key: method.toLowerCase(),
      name: method,
      fn: async () => {
        throw index === 2
          ? 'token=PRIVATE_TOKEN'
          : new Error('internal-db.local:5432 token=PRIVATE_TOKEN')
      }
    }))
  })
  assert.equal(out.success, false)
  assert.equal(out.results.length, 3)
  assert.deepEqual(JSON.parse(record.methods), out.results)
  assert.equal(events.length, 1)
  for (const result of out.results) assert.equal(result.error, '备份上传失败')
  for (const value of [out, record, events]) {
    assert.ok(!JSON.stringify(value).includes('PRIVATE_TOKEN'))
    assert.ok(!JSON.stringify(value).includes('internal-db.local'))
  }
  assert.ok(
    logger.mock.calls.some(({ arguments: args }: any) => String(args[1]).includes('PRIVATE_TOKEN'))
  )
})

test('历史备份状态与列表脱敏旧错误，保留失败、成功和运行中状态', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T00:00:30Z') })
  const record = {
    id: 7,
    filename: 'backup.json',
    createdAt: '2026-12-19 00:00:00',
    totalRecords: 10,
    backupSize: 100,
    methods: JSON.stringify([
      { method: 'S3', success: true },
      {
        method: 'WebDAV',
        success: false,
        error: 'internal-db.local token=PRIVATE_TOKEN',
        detail: 'PRIVATE_TOKEN'
      },
      { method: 'GitHub', success: false, error: null }
    ])
  }
  expose(t, '__sanitizeDb', backupDatabase(record))
  const out = await backupStatus({ context: { apiKey: { id: 'test-key' }, params: { id: '7' } }, node: {} })
  assert.equal(out.data.status, 'running')
  assert.deepEqual(out.data.progress, { total: 3, completed: 2, succeeded: 1, failed: 1 })
  assert.deepEqual(out.data.methods, [
    { method: 'S3', success: true },
    { method: 'WebDAV', success: false, error: '备份上传失败' },
    { method: 'GitHub', success: false, error: null }
  ])
  const history = await backupService.getBackupHistory()
  assert.deepEqual(history[0].methods, out.data.methods)
  assert.ok(!JSON.stringify([out, history]).includes('PRIVATE_TOKEN'))
  assert.ok(record.methods.includes('PRIVATE_TOKEN'))
})

test('咪咕歌词保留业务 404 与出站错误码，隐藏上游 5xx 细节', async (t) => {
  expose(t, 'defineEventHandler', defineEventHandler)
  expose(t, 'createError', createError)
  expose(t, 'getQuery', (event: any) => event.query)
  t.mock.method(console, 'error', () => {})
  const { default: lyric } = await loadFixture('server/api/native-api/lyric/mg.get.ts', {
    '~~/server/utils/music-source-plugins/network':
      'export const requestNetwork = (...args) => globalThis.__sanitizeNetwork(...args);'
  })
  for (const scenario of [
    { name: '歌曲不存在', response: { code: '404' }, status: 404, message: '未找到歌曲信息' },
    {
      name: '歌词链接缺失',
      response: { code: '000000', data: [{}] },
      status: 404,
      message: '未找到歌词链接'
    },
    {
      name: '歌词正文为空',
      response: { code: '000000', data: [{ lrcUrl: 'https://music.example/lyric' }] },
      status: 404,
      message: '歌词内容为空'
    },
    {
      name: '上游服务失败',
      error: createError({ statusCode: 502, message: 'internal-db.local token=PRIVATE_TOKEN' }),
      status: 500,
      message: '获取歌词失败'
    },
    {
      name: '出站拒绝',
      error: createError({
        statusCode: 403,
        message: '出站请求被拒绝',
        data: { code: 'NETWORK_BLOCKED' }
      }),
      status: 403,
      message: '出站请求被拒绝'
    }
  ]) {
    await t.test(scenario.name, async (t) => {
      expose(t, '$fetch', async () => {
        if (scenario.error) throw scenario.error
        return scenario.response
      })
      expose(t, '__sanitizeNetwork', async () => ({ status: 200, bytes: Buffer.from('') }))
      await assert.rejects(
        () => lyric({ query: { contentId: 'song' }, context: {} }),
        (error: any) => {
          assert.equal(error.statusCode, scenario.status)
          assert.equal(error.message, scenario.message)
          if (scenario.error?.data?.code) assert.equal(error, scenario.error)
          return true
        }
      )
    })
  }
})

test('服务端类型检查拒绝语法错误并保留历史非闸门错误策略', async (t) => {
  const gateFixtures = {
    child_process: 'export const spawnSync = () => globalThis.__sanitizeTsc;',
    fs: 'export const existsSync = () => true; export const readFileSync = () => "../server/";'
  }
  t.mock.method(console, 'error', () => {})
  t.mock.method(console, 'log', () => {})
  for (const scenario of [
    { code: '1003', reject: true },
    { code: '1005', reject: true },
    { code: '1128', reject: true },
    { code: '2305', reject: true },
    { code: '18046', reject: false }
  ]) {
    await t.test(`TS${scenario.code}`, async (t) => {
      expose(t, '__sanitizeTsc', {
        status: 2,
        stdout: `server/api/route.ts(7,1): error TS${scenario.code}: fixture error`,
        stderr: ''
      })
      expose(t, '__sanitizeProcess', {
        execPath: process.execPath,
        exit: (code: number) => {
          throw Object.assign(new Error('exit'), { exitCode: code })
        }
      })
      const action = () =>
        loadFixture(
          'scripts/typecheck-server.js',
          gateFixtures,
          `const process = globalThis.__sanitizeProcess; // ${scenario.code}`
        )
      if (scenario.reject) await assert.rejects(action, (error: any) => error.exitCode === 1)
      else await action()
    })
  }
})
