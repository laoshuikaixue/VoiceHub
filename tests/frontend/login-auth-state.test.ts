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

function walkTemplate(
  node: any,
  visit: (element: any, ancestors: any[]) => void,
  ancestors: any[] = []
) {
  if (!node) return
  if (node.type === 1) {
    visit(node, ancestors)
    for (const child of node.children || []) walkTemplate(child, visit, [...ancestors, node])
    return
  }
  for (const child of node.children || []) walkTemplate(child, visit, ancestors)
}

function staticAttr(element: any, name: string): string | undefined {
  const prop = (element.props || []).find((item: any) => item.type === 6 && item.name === name)
  return prop?.value?.content
}

function boundExpression(element: any, name: string): string | undefined {
  const prop = (element.props || []).find(
    (item: any) => item.type === 7 && item.name === 'bind' && item.arg?.content === name
  )
  return prop?.exp?.content
}

function directiveExpression(element: any, name: string): string | undefined {
  const prop = (element.props || []).find((item: any) => item.type === 7 && item.name === name)
  return prop?.exp?.content
}

const isLinkElement = (element: any) => ['NuxtLink', 'nuxt-link', 'a'].includes(element.tag)
const isHomeLink = (element: any) => element.tag === 'NuxtLink' && staticAttr(element, 'to') === '/'

test('返回首页入口位于登录表单之外，品牌 Logo 可点击返回首页且学校 Logo 保持独立', () => {
  const loginSource = readFileSync(new URL('../../app/pages/login.vue', import.meta.url), 'utf8')
  const { descriptor: loginDescriptor } = parse(loginSource)

  const homeLinks: Array<{ element: any; ancestors: any[] }> = []
  const images: Array<{ element: any; ancestors: any[] }> = []
  walkTemplate(loginDescriptor.template?.ast, (element, ancestors) => {
    if (isHomeLink(element)) homeLinks.push({ element, ancestors })
    if (element.tag === 'img') images.push({ element, ancestors })
  })

  assert.ok(homeLinks.length > 0, 'login.vue 应包含返回首页链接')
  for (const { element } of homeLinks) {
    assert.ok(
      boundExpression(element, 'aria-label') || staticAttr(element, 'aria-label'),
      '返回首页链接应有可读名称'
    )
  }
  assert.ok(
    homeLinks.some(
      ({ element, ancestors }) =>
        !ancestors.some((item) => item.tag === 'ClientOnly') && !directiveExpression(element, 'if')
    ),
    '应存在不依赖登录表单状态、始终渲染的返回首页入口'
  )

  const brandImage = images.find(({ element }) =>
    /brandLogoSrc/.test(boundExpression(element, 'src') || '')
  )
  assert.ok(brandImage, '应存在品牌 Logo 图片')
  assert.ok(brandImage.ancestors.some(isHomeLink), '品牌 Logo 应包在返回首页链接内')

  const schoolImage = images.find(({ element }) =>
    /schoolLogoHomeDisplayUrl/.test(boundExpression(element, 'src') || '')
  )
  assert.ok(schoolImage, '应存在学校 Logo 图片')
  assert.ok(!schoolImage.ancestors.some(isLinkElement), '学校 Logo 不应被包进链接')

  let noticeFound = false
  let formHomeLinkFound = false
  walkTemplate(descriptor.template?.ast, (element) => {
    if (directiveExpression(element, 'if') === 'showLoggedInNotice') noticeFound = true
    if (isHomeLink(element)) formHomeLinkFound = true
  })
  assert.ok(noticeFound, '应存在已登录提示条')
  assert.ok(!formHomeLinkFound, '登录表单内不应再包含返回首页链接')
})
