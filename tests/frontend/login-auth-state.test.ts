import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, ref } from 'vue'

const require = createRequire(import.meta.url)
const { parse, compileScript } = require('vue/compiler-sfc')
const source = readFileSync(new URL('../../app/components/Auth/LoginForm.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const script = compileScript(descriptor, { id: 'login-auth-state' })
const declarations = script.scriptSetupAst.flatMap((node: any) => node.declarations || [])

function declarationSource(name: string) {
  const declaration = declarations.find((item: any) => item.id.name === name)
  assert.ok(declaration, `LoginForm.vue: ${name}`)
  return descriptor.scriptSetup.content.slice(declaration.init.start, declaration.init.end)
}

function evaluate(name: string, context: Record<string, unknown>) {
  vm.createContext(context)
  new vm.Script(`var ${name} = (${declarationSource(name)})`).runInContext(context)
}

function setupLoggedInNotice({
  authenticated = true,
  user = { name: '张三', username: 'zhangsan' },
  isBindMode = false,
  showRegisterMode = false,
  show2FA = false
}: Record<string, any> = {}) {
  const context: any = {
    computed,
    auth: { isAuthenticated: ref(authenticated), user: ref(user) },
    isBindMode: ref(isBindMode),
    showRegisterMode: ref(showRegisterMode),
    show2FA: ref(show2FA)
  }
  evaluate('showLoggedInNotice', context)
  return context
}

function setupRedirect({
  requirePasswordChange = false,
  redirect,
  isAdmin = false
}: { requirePasswordChange?: boolean; redirect?: string; isAdmin?: boolean } = {}) {
  const calls: Array<{ target: string; options: unknown }> = []
  const context: any = {
    ref,
    computed,
    route: { query: redirect ? { redirect } : {} },
    auth: { user: ref({ requirePasswordChange }) },
    canAccessAdmin: ref(isAdmin),
    ensureLegalConsent: async () => true,
    navigateTo: (target: string, options?: unknown) => {
      calls.push({ target, options })
    }
  }
  evaluate('getSafeRedirect', context)
  evaluate('redirectAfterLogin', context)
  return { context, calls }
}

function setupQueryError(query: Record<string, unknown>) {
  const replaced: unknown[] = []
  const context: any = {
    ref,
    computed,
    route: { path: '/login', query },
    router: {
      replace: async (location: unknown) => {
        replaced.push(location)
      }
    },
    error: ref(''),
    locale: computed(() => ({ sessionExpired: '登录状态已失效，请重新登录' }))
  }
  evaluate('consumeQueryError', context)
  return { context, replaced }
}

test('已登录提示仅在普通登录模式显示', () => {
  assert.equal(setupLoggedInNotice().showLoggedInNotice.value, true)
  assert.equal(setupLoggedInNotice({ authenticated: false }).showLoggedInNotice.value, false)
  assert.equal(setupLoggedInNotice({ user: null }).showLoggedInNotice.value, false)
  assert.equal(setupLoggedInNotice({ isBindMode: true }).showLoggedInNotice.value, false)
  assert.equal(setupLoggedInNotice({ showRegisterMode: true }).showLoggedInNotice.value, false)
  assert.equal(setupLoggedInNotice({ show2FA: true }).showLoggedInNotice.value, false)
})

test('登录成功跳转使用 replace 覆盖当前历史记录', async () => {
  const direct = setupRedirect()
  await direct.context.redirectAfterLogin()
  assert.deepEqual(JSON.parse(JSON.stringify(direct.calls)), [
    { target: '/', options: { replace: true } }
  ])

  const targeted = setupRedirect({ redirect: '/dashboard?tab=1', isAdmin: true })
  await targeted.context.redirectAfterLogin()
  assert.deepEqual(JSON.parse(JSON.stringify(targeted.calls)), [
    { target: '/dashboard?tab=1', options: { replace: true } }
  ])

  const passwordChange = setupRedirect({ requirePasswordChange: true })
  await passwordChange.context.redirectAfterLogin()
  assert.deepEqual(JSON.parse(JSON.stringify(passwordChange.calls)), [
    { target: '/change-password', options: { replace: true } }
  ])
})

test('登录页展示 SessionExpired 并清理错误参数', async () => {
  const { context, replaced } = setupQueryError({ error: 'SessionExpired', redirect: '/songs' })
  await context.consumeQueryError()
  assert.equal(context.error.value, '登录状态已失效，请重新登录')
  assert.deepEqual(JSON.parse(JSON.stringify(replaced)), [
    { path: '/login', query: { redirect: '/songs' } }
  ])
})

test('登录页忽略未知错误参数且不改动 URL', async () => {
  const { context, replaced } = setupQueryError({ error: 'Unknown' })
  await context.consumeQueryError()
  assert.equal(context.error.value, '')
  assert.deepEqual(replaced, [])
})

test('返回首页固定在登录页并始终可见，不放在已登录提示条里', () => {
  const loginPageSource = readFileSync(new URL('../../app/pages/login.vue', import.meta.url), 'utf8')
  const { descriptor: loginDescriptor } = parse(loginPageSource)
  const loginTemplate = loginDescriptor.template?.content || ''
  const formTemplate = descriptor.template?.content || ''

  assert.ok(loginTemplate.includes('class="login-home-link"'), 'login.vue 应包含页面级首页入口')
  assert.ok(/<NuxtLink\s+to="\/"/.test(loginTemplate), '首页入口应指向 /')
  const homeLinkIndex = loginTemplate.indexOf('login-home-link')
  const clientOnlyIndex = loginTemplate.indexOf('<ClientOnly')
  assert.ok(homeLinkIndex > -1 && homeLinkIndex < clientOnlyIndex, '首页入口应位于登录表单之外，不受表单状态控制')
  assert.ok(!/<NuxtLink[^>]*login-home-link[^>]*v-if=/.test(loginTemplate), '首页入口不应带条件渲染')

  assert.ok(!formTemplate.includes('back-home-link'), '已登录提示条中不应再包含返回首页按钮')
  assert.ok(!/<NuxtLink[^>]*to="\/"/.test(formTemplate), 'LoginForm 中不应包含返回首页链接')
})
