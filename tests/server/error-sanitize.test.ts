import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { rethrowSanitizedError } from '../../server/utils/apiError.ts'

/**
 * 真实运行 apiError 的兜底函数与备份测试端点：5xx 和失败返回不得携带内部错误原文。
 */

const originalConsoleError = console.error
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
  plugins: [{
    name: 'sanitize-fixture',
    setup(b) {
      b.onResolve({ filter: /^(h3|~~\/server\/)/ }, (args) => ({ path: args.path, namespace: 'fixture' }))
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ contents: modules[args.path], loader: 'js' }))
    }
  }]
})
const { default: handler } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)

test('业务 4xx 原样抛出，不改变状态码与 message', () => {
  const error = Object.assign(new Error('缺少参数'), { statusCode: 400, code: 'COMMON_INVALID_PARAMS' })
  assert.throws(() => rethrowSanitizedError(error, '兜底文案'), (thrown: unknown) => thrown === error)
})

test('5xx 与非 HTTP 错误统一为 500 通用文案，原始原因只写日志', () => {
  const logged: unknown[][] = []
  console.error = (...args: unknown[]) => logged.push(args)
  try {
    for (const error of [
      Object.assign(new Error('getaddrinfo ENOTFOUND internal-db.local'), { statusCode: 500 }),
      new Error('connect ECONNREFUSED 10.0.0.8:5432'),
      'raw string failure'
    ]) {
      assert.throws(() => rethrowSanitizedError(error, '操作失败', '操作失败:'), (thrown: any) => {
        assert.equal(thrown.statusCode, 500)
        assert.equal(thrown.message, '操作失败')
        assert.equal(thrown.data, undefined)
        return true
      })
    }
  } finally {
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
