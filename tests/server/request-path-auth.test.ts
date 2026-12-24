import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import * as h3 from 'h3'
import * as permissions from '../../app/utils/admin-permissions.ts'
import * as constants from '../../server/config/constants.ts'
import * as policy from '../../server/utils/auth-route-policy.ts'
import { getRequestPathname } from '../../server/utils/request-path.ts'
import { requireAdminRouteAccess } from '../../server/utils/admin-route-access.ts'
import { resolvePermissionRouteGuard } from '../../server/utils/admin-permission-routes.ts'
import { createApiError } from '../../server/utils/apiError.ts'
import {
  isSameOriginCookieWriteRequest,
  isTrustedOrigin,
  normalizeOrigin
} from '../../server/utils/request-utils.ts'

// 加载实际处理器，只隔离数据库、会话和外部服务。
function load(file: string, dependencies: Record<string, unknown> = {}) {
  const source = stripTypeScriptTypes(
    readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
  )
    .replace(/^import[\s\S]*?from\s*['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace('export default defineEventHandler', 'const handler = defineEventHandler')
  const bindings = {
    ...h3,
    ...constants,
    getRequestPathname,
    createApiError,
    requireAdminRouteAccess,
    console: { log() {}, warn() {}, error() {} },
    ...dependencies
  }
  return new Function(...Object.keys(bindings), `${source}; return handler`)(
    ...Object.values(bindings)
  )
}

function authHandler(options: {
  policyFailure?: boolean
  newToken?: string
  publicHost?: string
} = {}) {
  let identity = ''
  const grants: Record<string, string[]> = {
    student: [],
    console: ['priv:admin-console'],
    reader: ['priv:admin-console', 'users:read'],
    admin: ['*'],
    denied: ['*', '!users:read'],
    forced: ['*']
  }
  return load('server/middleware/auth.ts', {
    ...policy,
    ...permissions,
    resolvePermissionRouteGuard,
    isSameOriginCookieWriteRequest,
    useRuntimeConfig: () => ({ public: { host: options.publicHost ?? '' } }),
    JWTEnhanced: {
      verifyAndRefresh: (token: string) => {
        identity = token
        return {
          valid: token in grants,
          payload: { userId: 1, tokenVersion: 0 },
          newToken: options.newToken
        }
      }
    },
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: 1,
                role: 'USER',
                status: 'active',
                tokenVersion: 0,
                permissions: grants[identity],
                forcePasswordChange: identity === 'forced',
                passwordChangedAt: null
              }
            ]
          })
        })
      })
    },
    users: { id: 'id' },
    eq: () => null,
    getRolePermissionTemplatesCached: async () => ({}),
    resolveRequirePasswordChange: async () => {
      if (options.policyFailure) throw new Error('settings db timeout')
      return identity === 'forced'
    },
    getPasswordSetupState: () => ({}),
    isUserBlocked: () => false,
    getUserBlockRemainingTime: () => 0,
    isSupportedOAuthProvider: (name: string) => name === 'github',
    isSecureRequest: () => false,
    ensureAuthSession: async () => ({ id: 'session', userId: 1 }),
    isAuthSessionStorageError: () => false,
    sessionExpiryIsActive: () => true,
    touchAuthSession: async () => {}
  })
}

function apiHandler(grants: readonly string[]) {
  const keys = { id: 'keyId', keyPrefix: 'prefix', usageCount: 'count' }
  const keyPermissions = { apiKeyId: 'apiKeyId', permission: 'permission' }
  return load('server/middleware/api-auth.ts', {
    apiKeys: keys,
    apiKeyPermissions: keyPermissions,
    eq: (field: string, value: string) => ({ field, value }),
    and: (...items: unknown[]) => items,
    sql: () => null,
    db: {
      select: () => ({
        from: (table: unknown) => ({
          where: (conditions: any) => {
            if (table === keys)
              return Promise.resolve([
                { id: 'key', keyHash: 'hash', isActive: true, expiresAt: null }
              ])
            return {
              limit: async () =>
                grants.includes(conditions.find((item: any) => item.field === 'permission').value)
                  ? [{}]
                  : []
            }
          }
        })
      }),
      update: () => ({ set: () => ({ where: async () => {} }) })
    },
    ApiLogService: { logAccess: async () => {} },
    verifyApiKey: async () => true,
    getClientIP: () => '127.0.0.1',
    isIPBlocked: async () => false,
    getIPBlockRemainingTime: async () => 0,
    getServerTimestamp: () => 1,
    getServerDate: () => new Date('2026-01-01T00:00:00Z'),
    getBeijingTime: () => '2026-01-01'
  })
}

function paths(path: string) {
  const variants = new Set([path, `${path}/`, `${path}?probe=%ZZ&url=%2Fapi%2Fadmin`])
  for (let i = 0; i < path.length; i++) {
    if (/[a-z]/i.test(path[i]!))
      variants.add(`${path.slice(0, i)}%${path.charCodeAt(i).toString(16)}${path.slice(i + 1)}`)
  }
  variants.add(path.replace(/[a-z]/g, (char) => `%${char.charCodeAt(0).toString(16)}`))
  return [...variants]
}

async function serve(
  app: ReturnType<typeof h3.createApp>,
  run: (
    call: (
      path: string,
      method?: string,
      headers?: Record<string, string>
    ) => Promise<{ status: number; body: string; headers: Record<string, unknown> }>
  ) => Promise<void>
) {
  const server = createServer(h3.toNodeListener(app))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const call = (path: string, method = 'GET', headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
      const req = request(
        { hostname: '127.0.0.1', port, path, method, headers, agent: false },
        (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => {
            body += chunk
          })
          res.on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }))
        }
      )
      req.setTimeout(5000, () => req.destroy(new Error('测试请求超时')))
      req.on('error', reject)
      req.end()
    })
  try {
    await run(call)
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
  }
}

const adminRoutes = [
  ['/api/admin/users', 'GET'],
  ['/api/admin/backup/list', 'GET'],
  ['/api/admin/backup/download', 'GET'],
  ['/api/admin/backup/clear', 'POST'],
  ['/api/admin/database/reset', 'POST'],
  ['/api/system/status', 'GET'],
  ['/api/system/reconnect', 'POST']
] as const

test('真实 HTTP：匿名编码路径不能进入后台或历史管理处理器', async () => {
  const app = h3.createApp()
  app.use(authHandler())
  const router = h3.createRouter()
  let calls = 0
  for (const [path, method] of adminRoutes)
    router.add(
      path,
      h3.defineEventHandler(() => {
        calls++
        return '受保护数据'
      }),
      method.toLowerCase()
    )
  app.use(router.handler)
  await serve(app, async (call) => {
    for (const [path, method] of adminRoutes) {
      for (const variant of paths(path))
        assert.equal((await call(variant, method)).status, 401, variant)
    }
    assert.equal(calls, 0)
  })
})

test('真实 HTTP：登录态、细粒度权限、显式拒绝和强制改密在所有编码位置生效', async () => {
  const app = h3.createApp()
  app.use(authHandler())
  const router = h3.createRouter()
  let calls = 0
  router.get(
    '/api/admin/users',
    h3.defineEventHandler(() => {
      calls++
      return '用户列表替身'
    })
  )
  router.post(
    '/api/admin/backup/clear',
    h3.defineEventHandler(() => {
      calls++
      return '清理替身'
    })
  )
  app.use(router.handler)
  await serve(app, async (call) => {
    for (const [token, status] of [
      ['student', 403],
      ['console', 403],
      ['reader', 200],
      ['admin', 200],
      ['denied', 403],
      ['forced', 403]
    ] as const) {
      for (const variant of paths('/api/admin/users'))
        assert.equal(
          (await call(variant, 'GET', { authorization: `Bearer ${token}` })).status,
          status,
          `${token} ${variant}`
        )
    }
    for (const variant of paths('/api/admin/backup/clear'))
      assert.equal(
        (await call(variant, 'POST', { authorization: 'Bearer reader' })).status,
        403,
        variant
      )
    assert.equal(calls, paths('/api/admin/users').length * 2)
  })
})

test('真实 HTTP：公共接口、OAuth、机器人专用认证路由及查询串仍可用', async () => {
  const app = h3.createApp()
  app.use(authHandler())
  const router = h3.createRouter()
  for (const [path, method] of [
    ['/api/site-config', 'get'],
    ['/api/auth/login', 'post'],
    ['/api/auth/github', 'get'],
    ['/api/bot/voicehub/pull', 'post']
  ] as const) {
    router.add(
      path,
      h3.defineEventHandler(() => '公共处理器替身'),
      method
    )
  }
  app.use(router.handler)
  await serve(app, async (call) => {
    for (const [path, method] of [
      ['/api/site-config', 'GET'],
      ['/api/auth/login', 'POST'],
      ['/api/auth/github', 'GET'],
      ['/api/bot/voicehub/pull', 'POST']
    ] as const) {
      for (const variant of paths(path))
        assert.equal((await call(variant, method)).status, 200, variant)
    }
  })
})

test('真实 HTTP：异常、双重编码、编码分隔符和公共前缀点段不能命中管理处理器', async () => {
  const app = h3.createApp()
  app.use(authHandler())
  const router = h3.createRouter()
  let calls = 0
  router.get(
    '/api/admin/users',
    h3.defineEventHandler(() => {
      calls++
      return '受保护数据'
    })
  )
  app.use(router.handler)
  await serve(app, async (call) => {
    const variants = [
      '//api/admin/users',
      '/api//admin/users',
      '/api/./admin/users',
      '/api/open/../admin/users',
      '/api/open/%2e%2e/admin/users',
      '/api/auth/login/../../admin/users',
      '/api%2fadmin/users',
      '/api/admin%2Fusers',
      '/%2561pi/admin/users',
      '/a%70i/admin/users%ZZ',
      '/api/ADMIN/users',
      '/api/admin/users#fragment',
      '/api/admin/users%23fragment',
      '/api/admin/users%3Fextra',
      '/api/admin/users//',
      '/api\\admin/users'
    ]
    for (const variant of variants)
      assert.ok([400, 401, 403, 404].includes((await call(variant)).status), variant)
    assert.equal(calls, 0)
  })
})

const openRoutes = [
  ['/api/open/songs', 'GET', 'songs:read'],
  ['/api/open/schedules', 'GET', 'schedules:read'],
  ['/api/open/card-codes', 'GET', 'card-codes:read'],
  ['/api/open/card-codes', 'POST', 'card-codes:write'],
  ['/api/open/card-codes', 'PATCH', 'card-codes:write'],
  ['/api/open/card-codes', 'DELETE', 'card-codes:delete'],
  ['/api/open/card-codes/delete', 'POST', 'card-codes:delete'],
  ['/api/open/songs/mark-played', 'POST', 'songs:write'],
  ['/api/open/songs/request', 'POST', 'songs:request'],
  ['/api/open/songs/1/play-url', 'GET', 'songs:read'],
  ['/api/open/backup/auto', 'POST', 'backup:execute'],
  ['/api/open/backup/status/latest', 'GET', 'backup:execute']
] as const

test('真实 HTTP：开放 API 编码路径缺少 Key 返回 401，低权限 Key 不能备份', async () => {
  const app = h3.createApp()
  app.use(apiHandler(['songs:read']))
  app.use(authHandler())
  const router = h3.createRouter()
  let calls = 0
  for (const [path, method] of openRoutes) {
    const handler = h3.defineEventHandler(() => {
      calls++
      return '开放处理器替身'
    })
    router.add(path, handler, method.toLowerCase())
    if (method === 'GET') router.add(path, handler, 'head')
  }
  app.use(router.handler)
  await serve(app, async (call) => {
    for (const [path, method] of openRoutes) {
      for (const variant of paths(path))
        assert.equal((await call(variant, method)).status, 401, variant)
    }
    assert.equal(calls, 0)
    for (const variant of paths('/api/open/backup/auto'))
      assert.equal(
        (await call(variant, 'POST', { 'x-api-key': `vhub_${'a'.repeat(32)}` })).status,
        403,
        variant
      )
    assert.equal(calls, 0)
    for (const variant of paths('/api/open/songs'))
      assert.equal(
        (await call(variant, 'GET', { 'x-api-key': `vhub_${'a'.repeat(32)}` })).status,
        200,
        variant
      )
  })
})

test('真实 HTTP：开放 API 全部已登记方法正常可用，未知路径与方法默认拒绝', async () => {
  const app = h3.createApp()
  app.use(apiHandler(openRoutes.map((item) => item[2])))
  app.use(authHandler())
  const router = h3.createRouter()
  let calls = 0
  for (const [path, method] of openRoutes) {
    const handler = h3.defineEventHandler(() => {
      calls++
      return '开放处理器替身'
    })
    router.add(path, handler, method.toLowerCase())
    if (method === 'GET') router.add(path, handler, 'head')
  }
  app.use(router.handler)
  await serve(app, async (call) => {
    const headers = { 'x-api-key': `vhub_${'a'.repeat(32)}` }
    for (const [path, method] of openRoutes) {
      assert.equal((await call(path, method, headers)).status, 200, path)
      assert.equal(
        (await call(path, method === 'GET' ? 'HEAD' : method, headers)).status,
        200,
        path
      )
    }
    const before = calls
    for (const path of [
      '/api/open/unknown',
      '/api/open/songs-evil',
      '/api/open/backup/auto/extra',
      '/api/open/songs/mark-played/extra'
    ]) {
      assert.equal((await call(path, 'POST', headers)).status, 403, path)
    }
    assert.equal((await call('/api/open/backup/auto', 'GET', headers)).status, 403)
    assert.equal(calls, before)
  })
})

test('真实 HTTP：编码内部接口不能绕过跨站来源检查，同源保持可用', async () => {
  const app = h3.createApp()
  app.use(
    load('server/middleware/api-cors.ts', {
      isTrustedOrigin,
      normalizeOrigin,
      useRuntimeConfig: () => ({ public: { host: 'https://voicehub.invalid' } })
    })
  )
  const router = h3.createRouter()
  let calls = 0
  for (const path of [
    '/api/api-enhanced/netease/song/detail',
    '/api/native-api/search/wy',
    '/api/music-source-plugins/search'
  ]) {
    router.get(
      path,
      h3.defineEventHandler(() => {
        calls++
        return '内部接口替身'
      })
    )
  }
  app.use(router.handler)
  await serve(app, async (call) => {
    for (const path of [
      '/api/api-enhanced/netease/song/detail',
      '/api/native-api/search/wy',
      '/api/music-source-plugins/search'
    ]) {
      for (const variant of paths(path))
        assert.equal(
          (
            await call(variant, 'GET', {
              origin: 'https://untrusted.invalid',
              'sec-fetch-site': 'cross-site'
            })
          ).status,
          403,
          variant
        )
      assert.equal((await call(path, 'GET', { origin: 'https://voicehub.invalid' })).status, 200)
    }
    assert.equal(calls, 3)
  })
})

test('真实 HTTP：未配置公开 Host 时不能通过伪造回环 X-Forwarded-Host 绕过 CORS', async () => {
  const app = h3.createApp()
  app.use(
    load('server/middleware/api-cors.ts', {
      isTrustedOrigin,
      normalizeOrigin,
      useRuntimeConfig: () => ({ public: { host: '' } })
    })
  )
  const router = h3.createRouter()
  let calls = 0
  router.get(
    '/api/native-api/search/wy',
    h3.defineEventHandler(() => {
      calls++
      return 'ok'
    })
  )
  app.use(router.handler)
  await serve(app, async (call) => {
    // 公网 Host 下伪造 X-Forwarded-Host 为 localhost/127.0.0.1 必须继续拦截跨站请求
    for (const forged of ['localhost', '127.0.0.1', '[::1]']) {
      const res = await call('/api/native-api/search/wy', 'GET', {
        host: 'voicehub.school.invalid',
        'x-forwarded-host': forged,
        origin: 'https://evil.invalid',
        'sec-fetch-site': 'cross-site'
      })
      assert.equal(res.status, 403, forged)
    }
    assert.equal(calls, 0)

    // 真实本地回环 Host（无公网转发 Host）保留本地开发兼容
    const localRes = await call('/api/native-api/search/wy', 'GET', {
      origin: 'http://localhost:3000',
      'sec-fetch-site': 'cross-site'
    })
    assert.equal(localRes.status, 200)
    assert.equal(calls, 1)
  })
})

test('Web Request 适配器：编码路径与被 URL 折叠的点段均受鉴权保护', async () => {
  const app = h3.createApp()
  app.use(authHandler())
  const router = h3.createRouter()
  let calls = 0
  router.get(
    '/api/admin/users',
    h3.defineEventHandler(() => {
      calls++
      return '受保护数据'
    })
  )
  app.use(router.handler)
  const handle = h3.toWebHandler(app)
  for (const path of [
    '/a%70i/admin/users',
    '/api/ad%6din/users',
    '/api/open/../admin/users',
    '/api/open/%2e%2e/admin/users'
  ]) {
    assert.equal((await handle(new Request(`https://voicehub.invalid${path}`))).status, 401, path)
  }
  assert.equal(calls, 0)
})

test('处理器纵深防御：未认证及无权用户在数据库、文件或外部服务调用前被拒绝', async () => {
  let sideEffects = 0
  const forbidden = () => {
    sideEffects++
    throw new Error('不得执行副作用')
  }
  const db = new Proxy({}, { get: () => forbidden })
  const handlers = [
    ['server/api/admin/backup/clear.post.ts', '/api/admin/backup/clear', 'POST'],
    ['server/api/admin/database/reset.post.ts', '/api/admin/database/reset', 'POST'],
    ['server/api/admin/backup/download.get.ts', '/api/admin/backup/download', 'GET'],
    [
      'server/api/admin/backup/download/[filename].get.ts',
      '/api/admin/backup/download/test.json',
      'GET'
    ],
    ['server/api/admin/backup/list.get.ts', '/api/admin/backup/list', 'GET'],
    ['server/api/admin/users/index.get.ts', '/api/admin/users', 'GET'],
    ['server/api/system/status.get.ts', '/api/system/status', 'GET'],
    ['server/api/system/reconnect.post.ts', '/api/system/reconnect', 'POST']
  ] as const
  for (const [file, path, method] of handlers) {
    const handler = load(file, {
      db,
      fs: new Proxy({}, { get: () => forbidden }),
      quarantineStorageForRestore: forbidden
    })
    for (const [user, status] of [
      [undefined, 401],
      [{ perms: [] }, 403],
      [{ perms: ['priv:admin-console'] }, 403]
    ] as const) {
      await assert.rejects(
        handler({ path, method, context: { user } }),
        (error: any) => error.statusCode === status,
        file
      )
    }
  }
  for (const file of [
    'server/api/open/backup/auto.post.ts',
    'server/api/open/backup/status/[id].get.ts'
  ]) {
    const handler = load(file, {
      db,
      acquireBackupLock: forbidden,
      prepareBackup: forbidden,
      executeUploads: forbidden
    })
    await assert.rejects(handler({ context: {} }), (error: any) => error.statusCode === 401, file)
  }
  assert.equal(sideEffects, 0)
})

test('路径读取不会二次解码、折叠点段或丢弃路由参数中的 #', () => {
  assert.equal(getRequestPathname({ path: '/api/admin/users/?q=%ZZ' }), '/api/admin/users')
  assert.equal(getRequestPathname({ path: '/api/open/../admin/users' }), '/api/open/../admin/users')
  assert.equal(getRequestPathname({ path: '/%2561pi/admin/users' }), '/%2561pi/admin/users')
  assert.equal(getRequestPathname({ path: '/api/admin/users#other' }), '/api/admin/users#other')
})

test('真实 HTTP：Cookie 鉴权写接口阻断同主域子站与外站 CSRF，放行同源与 Bearer 请求', async () => {
  const app = h3.createApp()
  app.use(authHandler({ publicHost: 'https://voicehub.school.invalid' }))
  const router = h3.createRouter()
  let writeCalls = 0
  let readCalls = 0
  router.post(
    '/api/admin/backup/clear',
    h3.defineEventHandler(() => {
      writeCalls++
      return 'ok'
    })
  )
  router.get(
    '/api/admin/users',
    h3.defineEventHandler(() => {
      readCalls++
      return 'ok'
    })
  )
  app.use(router.handler)
  await serve(app, async (call) => {
    const cookie = 'auth-token=admin'
    // 同主域子站、外部跨站、沙箱 Origin: null、仅跨站 Referer 均必须 403
    for (const headers of [
      { cookie, host: 'voicehub.school.invalid', origin: 'https://sub.school.invalid', 'sec-fetch-site': 'same-site' },
      { cookie, host: 'voicehub.school.invalid', origin: 'https://evil.invalid', 'sec-fetch-site': 'cross-site' },
      { cookie, host: 'voicehub.school.invalid', origin: 'null' },
      { cookie, host: 'voicehub.school.invalid', referer: 'https://sub.school.invalid/csrf.html' }
    ]) {
      assert.equal((await call('/api/admin/backup/clear', 'POST', headers)).status, 403)
    }
    assert.equal(writeCalls, 0)

    // 同源 Fetch Metadata 或匹配 Origin 正常放行
    assert.equal(
      (await call('/api/admin/backup/clear', 'POST', { cookie, 'sec-fetch-site': 'same-origin' })).status,
      200
    )
    assert.equal(
      (
        await call('/api/admin/backup/clear', 'POST', {
          cookie,
          host: 'voicehub.school.invalid',
          origin: 'https://voicehub.school.invalid'
        })
      ).status,
      200
    )
    // Bearer 鉴权与安全 GET 方法不受 Cookie CSRF 阻断
    assert.equal(
      (
        await call('/api/admin/backup/clear', 'POST', {
          authorization: 'Bearer admin',
          origin: 'https://evil.invalid',
          'sec-fetch-site': 'cross-site'
        })
      ).status,
      200
    )
    assert.equal(
      (
        await call('/api/admin/users', 'GET', {
          cookie,
          origin: 'https://evil.invalid',
          'sec-fetch-site': 'cross-site'
        })
      ).status,
      200
    )
    assert.equal(writeCalls, 3)
    assert.equal(readCalls, 1)
  })
})

test('真实 HTTP：强制改密策略读取异常时仍保留账号 forcePasswordChange 门控', async () => {
  const app = h3.createApp()
  app.use(authHandler({ policyFailure: true }))
  const router = h3.createRouter()
  router.get('/api/admin/users', h3.defineEventHandler(() => 'ok'))
  app.use(router.handler)
  await serve(app, async (call) => {
    assert.equal((await call('/api/admin/users', 'GET', { authorization: 'Bearer forced' })).status, 403)
    assert.equal((await call('/api/admin/users', 'GET', { authorization: 'Bearer admin' })).status, 200)
  })
})

test('真实 HTTP：开放 API 忽略浏览器残留 Cookie，不注入用户上下文或 Set-Cookie', async () => {
  const app = h3.createApp()
  app.use(apiHandler(['songs:read']))
  app.use(authHandler({ newToken: 'refreshed-jwt-token' }))
  const router = h3.createRouter()
  let seenUser: unknown = 'unset'
  router.get(
    '/api/open/songs',
    h3.defineEventHandler((event) => {
      seenUser = event.context.user
      return 'ok'
    })
  )
  app.use(router.handler)
  await serve(app, async (call) => {
    const res = await call('/api/open/songs', 'GET', {
      'x-api-key': `vhub_${'a'.repeat(32)}`,
      cookie: 'auth-token=admin'
    })
    assert.equal(res.status, 200)
    assert.equal(seenUser, undefined)
    assert.equal(res.headers['set-cookie'], undefined)
  })
})

test('音乐状态广播端点拦截跨站与限流，并清洗非法封面协议与超长文本', async () => {
  const broadcasted: any[] = []
  let allowed = true
  const handler = load('server/api/music/state.post.ts', {
    isServerlessRuntime: () => false,
    isSameOriginCookieWriteRequest,
    useRuntimeConfig: () => ({ public: { host: 'https://voicehub.school.invalid' } }),
    checkDistributedRateLimit: async () => ({ isAllowed: allowed }),
    getClientIP: () => '127.0.0.1',
    getServerTimestamp: () => 1700000000000,
    broadcastMusicState: (state: any) => broadcasted.push({ kind: 'state', state }),
    broadcastSongChange: (song: any) => broadcasted.push({ kind: 'song', song })
  })

  const app = h3.createApp()
  const router = h3.createRouter()
  router.post('/api/music/state', handler)
  app.use(router.handler)
  const webHandler = h3.toWebHandler(app)

  // 1. 跨站请求返回 403 且不广播
  const crossSite = await webHandler(
    new Request('https://voicehub.school.invalid/api/music/state', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.invalid',
        'sec-fetch-site': 'cross-site'
      },
      body: JSON.stringify({ type: 'song_change', data: { title: 'x' } })
    })
  )
  assert.equal(crossSite.status, 403)
  assert.equal(broadcasted.length, 0)

  // 2. 合法同源请求清洗危险 cover 协议并截断超长标题
  const ok = await webHandler(
    new Request('https://voicehub.school.invalid/api/music/state', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://voicehub.school.invalid',
        'sec-fetch-site': 'same-origin'
      },
      body: JSON.stringify({
        type: 'song_change',
        data: { title: 'A'.repeat(300), artist: 'B', cover: 'javascript:alert(1)' }
      })
    })
  )
  assert.equal(ok.status, 200)
  assert.equal(broadcasted.length, 1)
  assert.equal(broadcasted[0].song.title.length, 200)
  assert.equal(broadcasted[0].song.cover, '')

  // 3. 触发限流返回 429
  allowed = false
  const limited = await webHandler(
    new Request('https://voicehub.school.invalid/api/music/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ type: 'song_change', data: { title: 'ok' } })
    })
  )
  assert.equal(limited.status, 429)
  assert.equal(broadcasted.length, 1)
})
