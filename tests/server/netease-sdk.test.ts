import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { build } from 'esbuild'

const root = path.resolve(import.meta.dirname, '../..')
const routePath = path.join(root, 'server/api/api-enhanced/netease/[...path].ts')
const routeSource = readFileSync(routePath, 'utf8')
const endpoints = [...routeSource.matchAll(/\['([^']+)', new Set\(\[([^\]]*)\]\)\]/g)].map(match => ({
  path: match[1],
  methods: [...match[2].matchAll(/'([^']+)'/g)].map(method => method[1])
}))

test('新网易云 SDK 导出全部代理接口、百科接口和配置初始化函数', async () => {
  const sdk = (await import('@mf-creations/neteasecloudmusicapi')).default as Record<string, unknown>
  assert.equal(endpoints.length, 27)
  for (const endpoint of endpoints) {
    assert.equal(typeof sdk[endpoint.path.replace(/[/-]/g, '_')], 'function', endpoint.path)
  }
  assert.equal(typeof sdk.song_wiki_info, 'function')
  const config = await import('@mf-creations/neteasecloudmusicapi/generateConfig.js')
  assert.equal(typeof config.default, 'function')
})

type Request = {
  path: string
  method: string
  query?: Record<string, unknown>
  body?: Record<string, unknown>
  clientIp?: string
  headers?: Record<string, unknown>
  status?: number
}
type State = {
  calls: { action: string; params: Record<string, unknown> }[]
  configCalls: number
  delays: number[]
  hangConfig?: boolean
  hangAction?: boolean
  cookies?: string[]
}

async function proxyHarness(options: Partial<State> = {}) {
  const state: State = { calls: [], configCalls: 0, delays: [], ...options }
  const mocks: Record<string, string> = {
    '@mf-creations/neteasecloudmusicapi': `export default new Proxy({}, { get(_, action) {
      if (action === 'then') return undefined;
      return async params => {
        __state.calls.push({ action, params });
        if (__state.hangAction) return new Promise(() => {});
        return { status: 200, cookie: __state.cookies ?? ['test=1; Path=/'], body: { code: 200, action, params } };
      };
    } });`,
    '@mf-creations/neteasecloudmusicapi/generateConfig.js': `export default async () => {
      __state.configCalls++;
      if (__state.hangConfig) await new Promise(() => {});
    };`,
    'node:fs': 'export const existsSync = () => true;',
    '~~/server/utils/ip-utils': `export const getClientIP = event => event.clientIp || 'unknown';
      export const isPrivateOrLoopbackAddress = ip => ip === '127.0.0.1' || ip === '10.0.0.1';`
  }
  const bundle = await build({
    entryPoints: [routePath], bundle: true, write: false, platform: 'node', format: 'cjs',
    plugins: [{ name: '网易云代理依赖替身', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => mocks[args.path]
        ? { path: args.path, namespace: 'mock' } : null)
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'js' }))
    } }]
  })
  const module = { exports: {} as { default: (event: Request) => Promise<unknown> } }
  const context = vm.createContext({
    module, exports: module.exports, require: createRequire(import.meta.url), __state: state,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    defineEventHandler: (handler: unknown) => handler,
    getRouterParam: (event: Request) => event.path,
    getMethod: (event: Request) => event.method,
    getQuery: (event: Request) => event.query || {},
    readBody: async (event: Request) => event.body || {},
    setHeader: (event: Request, name: string, value: unknown) => { (event.headers ||= {})[name] = value },
    setResponseStatus: (event: Request, value: number) => { event.status = value },
    createError: (options: { message: string }) => Object.assign(new Error(options.message), options),
    setTimeout: (callback: () => void, delay: number) => {
      state.delays.push(delay)
      return setTimeout(callback, delay === 5000 ? 5 : 10)
    },
    clearTimeout
  })
  new vm.Script(bundle.outputFiles[0].text).runInContext(context)
  return { handler: module.exports.default, state }
}

test('代理沿用全部已登记方法，并保留响应体、Cookie 和状态码', async () => {
  const { handler, state } = await proxyHarness()
  for (const endpoint of endpoints) {
    for (const method of endpoint.methods) {
      const event: Request = { path: endpoint.path, method, query: { id: '1' } }
      const result = await handler(event) as { code: number; action: string }
      assert.equal(result.code, 200)
      assert.equal(result.action, endpoint.path.replace(/[/-]/g, '_'))
      assert.equal(event.status, 200)
      assert.equal((event.headers?.['set-cookie'] as string[])[0], 'test=1; Path=/')
    }
  }
  assert.equal(state.calls.length, 28)
  assert.equal(state.configCalls, 1)
})

test('未登记端点及错误方法返回 403，不调用 SDK', async () => {
  const { handler, state } = await proxyHarness()
  for (const [endpoint, method] of [
    ['captcha/sent', 'GET'], ['register/cellphone', 'POST'],
    ['cloudsearch', 'POST'], ['audio/match', 'GET'], ['cloud/upload/token', 'GET']
  ]) {
    await assert.rejects(handler({ path: endpoint, method }), { statusCode: 403 })
  }
  assert.equal(state.calls.length, 0)
})

test('查询与请求体按原规则合并，全部端点均不接受客户端伪造 IP', async () => {
  const { handler, state } = await proxyHarness()
  await handler({ path: 'audio/match', method: 'POST', query: { duration: '1', empty: '', realIP: '1.1.1.1' },
    body: { duration: '2', raw: 'fingerprint', empty: null, realIp: '2.2.2.2' } })
  assert.deepEqual(JSON.parse(JSON.stringify(state.calls[0].params)), { duration: '2', raw: 'fingerprint' })
  await handler({ path: 'cloudsearch', method: 'GET', clientIp: '8.8.8.8', query: { keywords: 'test', realIP: '3.3.3.3' } })
  assert.equal(state.calls.at(-1)?.params.realIP, undefined)
  for (const clientIp of ['8.8.8.8', '127.0.0.1', 'unknown']) {
    await handler({ path: 'login/qr/key', method: 'GET', clientIp, query: { realIP: '1.1.1.1' } })
    assert.equal(state.calls.at(-1)?.params.realIP, clientIp === '8.8.8.8' ? clientIp : undefined)
  }
})

test('上游 Set-Cookie 过滤本站敏感认证 Cookie 并剥离 Domain 属性', async () => {
  const { handler } = await proxyHarness({
    cookies: [
      'auth-token=hijack; Path=/; HttpOnly',
      'binding-token=hijack; Path=/',
      'oauth_csrf_abc=hijack; Path=/',
      '__Host-session=hijack; Path=/; Secure',
      'MUSIC_U=ok; Domain=.music.163.com; Path=/; HttpOnly',
      'bad=1\r\nX-Injected: yes'
    ]
  })
  const event: Request = { path: 'cloudsearch', method: 'GET', query: { keywords: 'test' } }
  await handler(event)
  assert.deepEqual([...(event.headers?.['set-cookie'] as string[])], ['MUSIC_U=ok; Path=/; HttpOnly'])
})

test('配置初始化挂起时按原截止时间继续处理请求', async () => {
  const { handler, state } = await proxyHarness({ hangConfig: true })
  const result = await handler({ path: 'cloudsearch', method: 'GET' }) as { code: number }
  assert.equal(result.code, 200)
  assert.equal(state.configCalls, 1)
  assert.ok(state.delays.includes(5000))
})

test('SDK 调用挂起时保留 504 与上游超时标记', async () => {
  const { handler, state } = await proxyHarness({ hangAction: true })
  await assert.rejects(handler({ path: 'cloudsearch', method: 'GET' }), {
    statusCode: 504, statusMessage: 'NETEASE_UPSTREAM_TIMEOUT'
  })
  assert.ok(state.delays.includes(12000))
})
