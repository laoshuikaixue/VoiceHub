import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import bcrypt from 'bcryptjs'
import * as h3 from 'h3'
import { createApp, createRouter, eventHandler, toWebHandler } from 'h3'

process.env.JWT_SECRET = 'login-session-replacement-test-secret'

Object.assign(globalThis, {
  defineEventHandler: h3.defineEventHandler,
  readBody: h3.readBody,
  setCookie: h3.setCookie,
  deleteCookie: h3.deleteCookie,
  getRequestURL: h3.getRequestURL
})

const root = fileURLToPath(new URL('../..', import.meta.url))
const fixtureModules: Record<string, string> = {
  '~/drizzle/db': `
    export const users = { __table: 'users', id: 'id', username: 'username' };
    export const userIdentities = { __table: 'userIdentities', userId: 'userId', provider: 'provider', id: 'id' };
    export const authSessions = { __table: 'authSessions', id: 'id', userId: 'userId', revokedAt: 'revokedAt', revokedReason: 'revokedReason' };
    export const db = globalThis.__authLoginDb;
    export const eq = (column, value) => row => row[column] === value;
    export const and = (...predicates) => row => predicates.every(predicate => predicate(row));
  `,
  'drizzle-orm': `
    export const and = (...predicates) => row => predicates.every(predicate => predicate(row));
    export const isNull = column => row => row[column] == null;
    export const ne = (column, value) => row => row[column] !== value;
  `,
  '~/utils/timeUtils': `export const getBeijingTime = () => '2026-12-26 12:00:00';`,
  '~~/server/utils/ip-utils': `export const getClientIP = () => '127.0.0.1';`,
  '~~/server/utils/serverTime': `
    export const getServerTimestamp = () => Date.now();
    export const getServerDate = () => new Date();
  `,
  '~~/server/utils/jwt-enhanced': `
    export const JWTEnhanced = {
      generateToken: () => 'test-auth-token',
      sign: () => 'test-preauth-token'
    };
  `,
  '~~/server/utils/apiError': `
    export const createApiError = (statusCode, code, message, data) => {
      const error = new Error(message);
      error.statusCode = statusCode;
      error.statusMessage = code;
      error.data = { code, ...(data || {}) };
      return error;
    };
  `,
  '~~/server/config/constants': `export const SERVER_ERROR_CODES = { AUTH_DATABASE_UNAVAILABLE: 'AUTH_DATABASE_UNAVAILABLE' };`,
  '~~/server/utils/system-settings-helper': `
    export const getRolePermissionTemplatesCached = async () => [];
    export const resolveRequirePasswordChange = async () => false;
  `,
  '~~/app/utils/admin-permissions': `export const resolveEffectivePermissions = () => [];`,
  '~~/server/utils/esa-captcha-pass': `export const verifyEsaCaptchaPass = () => {};`,
  '~~/server/utils/initial-password-policy': `
    export const getPasswordSetupState = () => ({ hasSetPassword: true, needsInitialPasswordSetup: false });
  `,
  '~~/server/utils/captcha': `export const verifyAndConsumeCaptcha = async () => true;`,
  'services/securityService': `
    export const isIPBlocked = async () => false;
    export const getIPBlockRemainingTime = async () => 0;
    export const recordLoginFailure = async () => {};
    export const recordLoginSuccess = async () => {};
    export const recordAccountIpLogin = async () => false;
    export const blockUser = () => {};
    export const getUserBlockRemainingTime = () => 0;
    export const resolveCaptchaSettings = async () => ({ provider: 'none' });
    export const isPasswordLoginCaptchaRequired = async () => false;
  `
}

const compiled = await build({
  stdin: {
    resolveDir: root,
    contents: `export { default as login } from './server/api/auth/login.post.ts';`
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [{
    name: 'login-session-fixture',
    setup(plugin) {
      plugin.onResolve({ filter: /^(h3|bcryptjs)$/ }, ({ path }) => ({ path: import.meta.resolve(path), external: true }))
      plugin.onResolve({ filter: /\/services\/securityService$/ }, () => ({ path: 'services/securityService', namespace: 'fixture' }))
      plugin.onResolve(
        { filter: /^(~\/drizzle\/db|~\/utils\/timeUtils|drizzle-orm|~~\/server\/(utils\/(jwt-enhanced|ip-utils|serverTime|apiError|system-settings-helper|esa-captcha-pass|initial-password-policy|captcha)|config\/constants)|~~\/app\/utils\/admin-permissions)$/ },
        ({ path }) => ({ path, namespace: 'fixture' })
      )
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
        contents: fixtureModules[path],
        loader: 'js'
      }))
    }
  }]
})

type Row = Record<string, any>
type State = {
  users: Row[]
  userIdentities: Row[]
  authSessions: Row[]
  failRevoke: boolean
}

let state: State
const aliceHash = await bcrypt.hash('AlicePass123!', 4)
const bobHash = await bcrypt.hash('BobPass123!', 4)

function createState(): State {
  return {
    users: [
      {
        id: 1, username: 'alice', name: 'Alice', password: aliceHash, role: 'USER', status: 'active',
        tokenVersion: 0, forcePasswordChange: false, email: null, emailVerified: false, permissions: null
      },
      {
        id: 2, username: 'bob', name: 'Bob', password: bobHash, role: 'USER', status: 'active',
        tokenVersion: 0, forcePasswordChange: false, email: null, emailVerified: false, permissions: null
      }
    ],
    userIdentities: [],
    authSessions: [
      { id: 'sess-a', userId: 1, revokedAt: null, revokedReason: null, expiresAt: new Date(Date.now() + 60_000) }
    ],
    failRevoke: false
  }
}

function rowsOf(table: { __table: keyof State }) {
  return (state as any)[table.__table] as Row[]
}

function project(row: Row, fields?: Record<string, unknown>) {
  return fields ? Object.fromEntries(Object.keys(fields).map(key => [key, row[key]])) : { ...row }
}

const dbFixture = {
  select(fields?: Record<string, unknown>) {
    return {
      from(table: { __table: keyof State }) {
        let predicate: (row: Row) => boolean = () => true
        let limit = Infinity
        const chain = {
          where(next: (row: Row) => boolean) { predicate = next; return chain },
          limit(count: number) { limit = count; return chain },
          then(resolve: (value: Row[]) => unknown, reject: (reason: unknown) => unknown) {
            return Promise.resolve()
              .then(() => rowsOf(table).filter(predicate).slice(0, limit).map(row => project(row, fields)))
              .then(resolve, reject)
          }
        }
        return chain
      }
    }
  },
  insert(table: { __table: keyof State }) {
    return {
      values(row: Row) {
        rowsOf(table).push({ ...row })
        return Promise.resolve()
      }
    }
  },
  update(table: { __table: keyof State }) {
    let values: Row | ((row: Row) => Row) = {}
    let predicate: (row: Row) => boolean = () => true
    const run = () => {
      if (table.__table === 'authSessions' && state.failRevoke) {
        throw new Error('simulated session revocation failure')
      }
      const matched = rowsOf(table).filter(predicate)
      matched.forEach(row => Object.assign(row, typeof values === 'function' ? values(row) : values))
      return matched
    }
    const chain = {
      set(next: Row | ((row: Row) => Row)) { values = next; return chain },
      where(next: (row: Row) => boolean) { predicate = next; return chain },
      returning(selection?: Record<string, unknown>) {
        return Promise.resolve().then(() => run().map(row => project(row, selection)))
      },
      then(resolve: (value: Row[]) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve().then(run).then(resolve, reject)
      },
      catch(reject: (reason: unknown) => unknown) {
        return Promise.resolve().then(run).catch(reject)
      }
    }
    return chain
  },
  query: {
    userIdentities: {
      findFirst({ where }: { where: (row: Row) => boolean }) {
        return Promise.resolve(state.userIdentities.find(where) || null)
      }
    }
  }
}
Object.assign(globalThis, { __authLoginDb: dbFixture })

const { login } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)

const app = createApp({
  onError: (error: any, event: any) => {
    h3.setResponseStatus(event, error.statusCode || 500)
    h3.setResponseHeader(event, 'content-type', 'application/json')
    return JSON.stringify({ message: error.message, code: error.data?.code })
  }
})
app.use(eventHandler((event) => {
  const oldLogin = event.node.req.headers['x-test-old-login']
  if (oldLogin === 'alice') {
    event.context.user = { id: 1, role: 'USER' }
    event.context.authSessionId = 'sess-a'
  } else if (oldLogin === 'bob-with-alice-session') {
    event.context.user = { id: 2, role: 'USER' }
    event.context.authSessionId = 'sess-a'
  }
}))
app.use(createRouter().post('/api/auth/login', login))
const handle = toWebHandler(app)

async function loginAsBob(options: { oldLogin?: string } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (options.oldLogin) headers.set('x-test-old-login', options.oldLogin)
  const res = await handle(new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers,
    body: JSON.stringify({ username: 'bob', password: 'BobPass123!' })
  }))
  return {
    status: res.status,
    setCookie: res.headers.get('set-cookie') || '',
    body: await res.json()
  }
}

test.beforeEach((t) => {
  state = createState()
  t.mock.method(console, 'log', () => {})
  t.mock.method(console, 'error', () => {})
})

test('已登录 A 再登录 B 时撤销 A 的旧会话并签发 B 的新会话', async () => {
  const res = await loginAsBob({ oldLogin: 'alice' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.match(res.setCookie, /auth-token=/)
  assert.equal(res.body.user.username, 'bob')

  const oldSession = state.authSessions.find(row => row.id === 'sess-a')
  assert.ok(oldSession.revokedAt instanceof Date, 'A 的旧会话应写入 revokedAt')
  assert.equal(oldSession.revokedReason, 'replaced_by_login')

  const newSessions = state.authSessions.filter(row => row.id !== 'sess-a')
  assert.equal(newSessions.length, 1)
  assert.equal(newSessions[0].userId, 2)
  assert.equal(newSessions[0].loginMethod, 'password')
})

test('撤销旧会话失败时中止登录，不签发 Cookie 也不创建新会话', async () => {
  state.failRevoke = true
  const res = await loginAsBob({ oldLogin: 'alice' })
  assert.equal(res.status, 500)
  assert.doesNotMatch(res.setCookie, /auth-token=/)

  const oldSession = state.authSessions.find(row => row.id === 'sess-a')
  assert.equal(oldSession.revokedAt, null)
  assert.equal(state.authSessions.length, 1, '失败时不应遗留未交付的新会话记录')
})

test('匿名登录不触碰已有会话', async () => {
  const res = await loginAsBob()
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.match(res.setCookie, /auth-token=/)

  const oldSession = state.authSessions.find(row => row.id === 'sess-a')
  assert.equal(oldSession.revokedAt, null)
  assert.equal(state.authSessions.filter(row => row.userId === 2).length, 1)
})

test('旧会话不属于当前上下文用户时不会跨账号撤销', async () => {
  const res = await loginAsBob({ oldLogin: 'bob-with-alice-session' })
  assert.equal(res.status, 200, JSON.stringify(res.body))

  const aliceSession = state.authSessions.find(row => row.id === 'sess-a')
  assert.equal(aliceSession.revokedAt, null, '不能借不匹配的会话上下文撤销其他账号会话')
  assert.equal(state.authSessions.filter(row => row.userId === 2).length, 1)
})

const read = (relative: string) => readFileSync(join(import.meta.dirname, relative), 'utf8')
const LOGIN_ENTRYPOINTS = [
  '../../server/api/auth/login.post.ts',
  '../../server/api/auth/2fa/verify.post.ts',
  '../../server/api/auth/webauthn/login/verify.post.ts',
  '../../server/api/auth/register.post.ts',
  '../../server/api/auth/oauth-register.post.ts',
  '../../server/api/auth/bind.post.ts',
  '../../server/api/auth/[provider]/callback.get.ts'
]
const SAME_SESSION_ENDPOINTS = [
  '../../server/api/auth/change-password.post.ts',
  '../../server/api/auth/set-initial-password.post.ts',
  '../../server/api/auth/logout.post.ts'
]

test('静态接线：覆盖登录 Cookie 的入口都在签发 Cookie 前撤销被替换会话', () => {
  for (const file of LOGIN_ENTRYPOINTS) {
    const source = read(file)
    const revokeMatch = source.match(/revokeReplacedAuthSession\(\s*event\b/)
    const cookieIndex = source.indexOf("setCookie(event, 'auth-token'")
    assert.ok(revokeMatch, `${file} 未调用被替换会话撤销`)
    assert.ok(cookieIndex > -1 && revokeMatch.index! < cookieIndex, `${file} 应在设置新 Cookie 前完成旧会话撤销`)
  }
})

test('静态接线：沿用当前会话的接口不调用被替换会话撤销', () => {
  for (const file of SAME_SESSION_ENDPOINTS) {
    assert.doesNotMatch(read(file), /revokeReplacedAuthSession/, file)
  }
})

test('OAuth 回调仅在实际登录分支撤销被替换会话，绑定分支保留当前会话', () => {
  const source = read('../../server/api/auth/[provider]/callback.get.ts')
  const bindStart = source.indexOf("if (callbackMode === 'bind' && currentUser)")
  const loginStart = source.indexOf('// 未登录，则是登录或新绑定流程')
  assert.ok(bindStart > -1 && loginStart > bindStart, '回调应包含绑定分支与登录分支')

  const bindBranch = source.slice(bindStart, loginStart)
  assert.doesNotMatch(bindBranch, /revokeReplacedAuthSession/, '绑定分支不得撤销当前登录会话')

  const loginBranch = source.slice(loginStart)
  const revokeIndex = loginBranch.indexOf('revokeReplacedAuthSession(event)')
  const cookieIndex = loginBranch.indexOf("setCookie(event, 'auth-token'")
  assert.ok(revokeIndex > -1 && revokeIndex < cookieIndex, '登录分支应在签发 Cookie 前撤销旧会话')
})
