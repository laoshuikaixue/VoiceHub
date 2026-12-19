import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import * as Vue from 'vue'
import * as zh from '../../app/utils/locale/zh-CN.ts'
import * as en from '../../app/utils/locale/en-US.ts'
import * as bot from '../../server/utils/astrbot-platforms.ts'
import * as group from '../../server/utils/astrbot-group.ts'
import * as weekly from '../../server/utils/astrbot-weekly-config.ts'
import { useSafeLocale } from '../../app/composables/useSafeLocale.ts'
import * as permissions from '../../app/utils/admin-permissions.ts'
import * as requestTime from '../../app/utils/requestTime.ts'
import { pickScopeSettings, isAdminSettingsScope } from '../../server/utils/admin-settings-scope.ts'
import { resolvePermissionRouteGuard } from '../../server/utils/admin-permission-routes.ts'

const require = createRequire(import.meta.url)
const { parse, compileScript } = require('vue/compiler-sfc')
const { compile, parse: parseDom } = createRequire(require.resolve('vue'))('@vue/compiler-dom')
const { renderToString } = require('vue/server-renderer')

const settings = { smtpEnabled: true, smtpHost: 'mail.example', smtpPort: 587, smtpPassword: '****************', smtpUsername: 'school', enabledPlatforms: '["netease"]', platformOrder: '["netease"]', enablePlayTimeSelection: true, playSlotRequired: false, enableRequestTimeLimitation: true }
const messages = Object.fromEntries(Object.entries(zh).map(([key, value]) => [key, Vue.ref(value)]))
const matrixHolders = Array.from({ length: 40 }, (_, i) => ({
  id: i + 1, name: `持有者${i + 1}`, username: `user${i + 1}`, role: 'CONTENT_EDITOR'
}))
const fixture = (path: string) => {
  if (path === '/api/admin/permissions/matrix') return { matrix: {
    roles: ['CONTENT_EDITOR'], groups: permissions.groupPermissionCodes(),
    templates: { CONTENT_EDITOR: ['priv:admin-console', 'songs:write'] },
    defaults: { CONTENT_EDITOR: [] }, protectedCodes: [], customizedRoles: [],
    codeHolders: { 'songs:write': matrixHolders.length },
    codeHolderUsers: { 'songs:write': matrixHolders }, holdersByRole: {},
    explicitGrantUsers: 0, holderTotal: matrixHolders.length
  } }
  const scope = path.split('/').at(-1)
  if (path.startsWith('/api/admin/system-settings/') && isAdminSettingsScope(scope)) return pickScopeSettings(scope, settings)
  if (path.endsWith('email-templates')) return { templates: [{ key: 'test', name: '测试模板', subject: '广播', html: '<p>test</p>', isBuiltin: true }] }
  if (path.endsWith('play-times') || path.endsWith('request-times')) return []
  if (path.endsWith('history')) return { success: true, notifications: [], senders: [], pagination: { total: 0, totalPages: 1 } }
  if (path.endsWith('grade-class-options')) return { success: true, classes: [{ grade: '高一', class: '1班' }] }
  return { success: true, responseTime: 5, activities: [], data: {} }
}

async function component(name: string, codes: string[], overrides: Record<string, unknown> = {}) {
  const perms = [permissions.PRIV_ADMIN_CONSOLE, ...codes]
  const can = (code: string) => permissions.hasAdminPermission({ perms }, code)
  const requests: string[] = [], denied: string[] = [], mounted: (() => unknown)[] = []
  const fetchData = async (path: string, options: any = {}) => {
    const pathname = path.split('?')[0], method = options.method || 'GET'
    requests.push(`${method} ${pathname}`)
    const guard = resolvePermissionRouteGuard(pathname, method)
    if (guard && (guard.deny || !permissions.hasAllPermissions(perms, guard.all) || !permissions.hasAnyPermission(perms, guard.any))) {
      denied.push(`${method} ${pathname}`)
      throw new Error('发生无权限请求')
    }
    return fixture(pathname)
  }
  const noop = () => {}
  const stub = Vue.defineComponent({ setup: (_: any, context: any) => () => Vue.h('span', context.slots.default?.()) })
  const text = (value: any, ...args: any[]) => typeof value === 'function' ? value(...args) : String(value ?? '').replace(/\{(\d+)\}/g, (_: string, i: string) => args[Number(i)] ?? '')
  const localeText = (section: any) => {
    const get = (key: string, ...args: any[]) => text(section.value?.[key], ...args)
    return { t: get, msg: get, format: text, nested: (sectionKey: string, key: string, ...args: any[]) => text(section.value?.[sectionKey]?.[key], ...args) }
  }
  const deps: Record<string, any> = {
    ...Vue, ...bot, ...group, ...weekly, ...permissions, ...requestTime,
    onMounted: (fn: () => unknown) => mounted.push(fn), onUnmounted: noop,
    usePermissions: () => ({
      can, canAccessPage: (page: string) => permissions.canAccessAdminPage(perms, page),
      canUsePage: (page: string) => permissions.canUseAdminPage(perms, page),
      canAccessAdmin: Vue.computed(() => permissions.canAccessAdminConsole(perms)),
      getUserPages: Vue.computed(() => permissions.accessiblePages(perms).filter(page => page !== 'password'))
    }),
    useAuth: () => ({ user: Vue.ref({ id: 9, role: 'TEST', perms }), isAuthenticated: Vue.ref(true), getAuthConfig: () => ({}) }),
    useSiteConfig: () => ({
      siteTitle: Vue.ref('VoiceHub'),
      enableCardCodeRequests: Vue.ref(false),
      requireCardCodeForRequests: Vue.ref(false),
      isLoaded: Vue.ref(true),
      initSiteConfig: async () => {}
    }),
    useScrollMemory: noop, definePageMeta: noop, provide: noop, navigateTo: noop,
    useLocale: () => ({ ...messages, currentLocale: Vue.ref('zh-CN') }), useSafeLocale, useLocaleText: localeText,
    formatLocale: text, getThrownMessage: (error: any) => error.message,
    useServerErrors: () => ({ localize: (_: unknown, fallback = '错误') => fallback }),
    useToast: () => ({ showToast: noop, success: noop, error: noop }),
    useAdmin: () => ({ sendAdminNotification: () => fetchData('/api/admin/notifications/send', { method: 'POST' }) }),
    usePlatformConfig: () => ({ refreshPlatformConfig: async () => {} }),
    BUILTIN_PLATFORMS: ['netease', 'tencent', 'bilibili', 'migu'], getPlatformDisplayName: (key: string) => key,
    packageJson: { version: 'test' }, getSyncedDate: () => new Date('2026-11-02T00:00:00Z'),
    setInterval: () => 1, clearInterval: noop, setTimeout: () => 1, clearTimeout: noop,
    defineProps: () => ({ refreshKey: 0 }), defineEmits: () => noop,
    $fetch: fetchData,
    fetch: async (path: string, options: any) => ({ ok: true, json: () => fetchData(path, options) }),
    window: { $showNotification: noop, addEventListener: noop, innerWidth: 1280 },
    document: { addEventListener: noop, title: '' }, renderMarkdown: (value: string) => value,
    ...overrides
  }
  const file = name === 'Dashboard' ? 'app/pages/dashboard.vue' : `app/components/Admin/${name}.vue`
  const { descriptor } = parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))
  const compiled = compileScript(descriptor, { id: name })
  const bindings = compiled.bindings
  const imported = compiled.scriptSetupAst.filter((node: any) => node.type === 'ImportDeclaration')
    .flatMap((node: any) => node.specifiers.map((item: any) => item.local.name))
  for (const key of imported) if (/^[A-Z]/.test(key) && !(key in deps)) deps[key] = stub
  const script = descriptor.scriptSetup.content.replace(/^import[\s\S]*?from\s*['"][^'"]+['"]\s*;?\r?$/gm, '')
  const parameters = Object.entries(deps).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key) && key !== 'default' && (!(key in bindings) || imported.includes(key)))
  const exposed = Object.keys(bindings).filter(key => !['props', 'props-aliased'].includes(bindings[key]))
  const values = new Function(...parameters.map(([key]) => key), `${script}; return { ${exposed.join(',')} }`)(...parameters.map(([, value]) => value))
  for (const hook of mounted) await hook()
  await new Promise<void>((resolve) => setImmediate(resolve))
  const render = new Function('Vue', compile(descriptor.template.content, { mode: 'function' }).code)(Vue)
  const app = Vue.createSSRApp({ setup: () => values, render })
  app.config.warnHandler = noop
  const registered = new Set<string>()
  function register(node: any) {
    if (node.type === 1 && /^[A-Z]/.test(node.tag) && !registered.has(node.tag)) {
      registered.add(node.tag)
      app.component(node.tag, stub)
    }
    for (const child of node.children || []) register(child)
  }
  register(parseDom(descriptor.template.content))
  const html = await renderToString(app)
  return { html, requests, denied, values }
}

test('SMTP 单功能角色只加载 SMTP 配置，保存可用，测试、机器人和模板面板不发起请求', async () => {
  const view = await component('SmtpManager', ['smtp:write'])
  assert.deepEqual(view.requests, ['GET /api/admin/system-settings/smtp'])
  assert.deepEqual(view.denied, [])
  assert.match(view.html, /SMTP/)
  assert.doesNotMatch(view.html, /邮件模板管理/)
  await view.values.saveConfig()
  assert.ok(view.requests.includes('POST /api/admin/system-settings/smtp'))
  const before = view.requests.length
  await view.values.sendTestEmail()
  await view.values.saveAstrbotConfig()
  assert.equal(view.requests.length, before)
})

test('机器人、模板和音源插件可独立进入组合页面，不请求其他模块配置', async () => {
  const botView = await component('SmtpManager', ['astrbot:write'])
  assert.deepEqual(botView.requests, ['GET /api/admin/system-settings/astrbot'])
  const templates = await component('EmailTemplateManager', ['email-templates:read'])
  assert.deepEqual(templates.requests, ['GET /api/admin/email-templates'])
  await templates.values.save()
  await templates.values.restore()
  assert.deepEqual(templates.requests, ['GET /api/admin/email-templates'])
  const plugins = await component('MusicSourceController', ['music-source-plugins:read'])
  assert.deepEqual(plugins.requests, [])
  assert.equal(plugins.values.loading.value, false)
})

test('时段模块只读账号正常加载，保存与开关操作不会发送写请求', async () => {
  for (const [name, code, deniedAction] of [
    ['PlayTimeManager', 'play-times:read', 'toggleGlobalEnabled'],
    ['RequestTimeManager', 'request-times:read', 'toggleGlobalRequest']
  ]) {
    const view = await component(name, [code])
    assert.deepEqual(view.denied, [])
    assert.ok(view.requests.some(path => path.includes(`/system-settings/${code.split(':')[0]}`)))
    const before = view.requests.length
    await view.values[deniedAction]()
    assert.equal(view.requests.length, before)
    assert.match(view.html, /disabled/)
  }
})

test('概览按数据权限加载面板，数据库只读账号不能打开维护或备份弹窗', async () => {
  const overview = await component('OverviewDashboard', ['activities:read'])
  assert.deepEqual(overview.requests, ['GET /api/admin/activities'])
  assert.deepEqual(overview.denied, [])
  const database = await component('DatabaseManager', ['database:read'])
  assert.deepEqual(database.requests, [])
  for (const card of ['backup', 'restore', 'reset-db', 'reset-seq', 'auto-backup']) database.values.openModal(card)
  assert.equal(database.values.activeModal.value, 'none')
})

test('通知只读账号仅查看历史，通知操作员的用户选择不依赖完整用户管理权限', async () => {
  const readonly = await component('NotificationSender', ['notifications:read'])
  assert.deepEqual(readonly.requests, [])
  await readonly.values.sendNotification()
  assert.deepEqual(readonly.requests, [])
  const history = await component('NotificationHistory', ['notifications:read'])
  assert.deepEqual(history.denied, [])
  assert.deepEqual(history.requests, ['GET /api/admin/notifications/history'])
  const operator = await component('NotificationSender', ['notifications:write'])
  await operator.values.searchUsers('同学')
  assert.deepEqual(operator.denied, [])
  assert.ok(operator.requests.includes('GET /api/admin/recipients'))
  assert.equal(operator.requests.some(path => path.includes('/api/admin/users')), false)
})

test('控制台自动选择可用功能，没有模块或仅有页面码时显示明确提示', async () => {
  const smtp = await component('Dashboard', ['smtp:write'])
  assert.equal(smtp.values.activeTab.value, 'smtp-config')
  const empty = await component('Dashboard', [])
  assert.equal(empty.values.activeTab.value, null)
  assert.match(empty.html, /尚未分配可用模块/)
  const pageOnly = await component('Dashboard', ['page:users'])
  assert.equal(pageOnly.values.activeTab.value, 'users')
  assert.match(pageOnly.html, /缺少模块权限/)
  assert.deepEqual(pageOnly.requests, [])
})

function eventHub() {
  const listeners = new Map<string, Map<(event: any) => void, boolean>>()
  return {
    addEventListener(type: string, listener: (event: any) => void, capture = false) {
      if (!listeners.has(type)) listeners.set(type, new Map())
      listeners.get(type)!.set(listener, capture)
    },
    removeEventListener(type: string, listener: (event: any) => void, capture = false) {
      if (listeners.get(type)?.get(listener) === capture) listeners.get(type)!.delete(listener)
    },
    emit(type: string, event: any) {
      for (const listener of [...(listeners.get(type)?.keys() || [])]) listener(event)
    },
    count() {
      return [...listeners.values()].reduce((total, entries) => total + entries.size, 0)
    },
    captures(type: string) {
      return [...(listeners.get(type)?.values() || [])]
    }
  }
}

class TestNode {
  children = new Set<TestNode>()
  contains(target: unknown) {
    return target === this || this.children.has(target as TestNode)
  }
  getBoundingClientRect() {
    return { left: 500, top: 300, bottom: 320 }
  }
}

async function holderPopover() {
  const window = { ...eventHub(), innerWidth: 1280, innerHeight: 800 }
  const document = eventHub()
  const unmount: Array<() => void> = []
  const view = await component('PermissionMatrix', ['priv:role-template'], {
    window, document, Node: TestNode, useId: () => 'test-id',
    onBeforeUnmount: (fn: () => void) => unmount.push(fn)
  })
  const anchor = Vue.markRaw(new TestNode())
  const popover = Vue.markRaw(new TestNode())
  const child = Vue.markRaw(new TestNode())
  popover.children.add(child)
  view.values.holderPopoverEl.value = popover
  const open = (code = 'songs:write') => view.values.openHolderPopover(code, { currentTarget: anchor })
  const assertClosed = () => {
    assert.equal(view.values.holderPopover.value, null)
    assert.equal(window.count() + document.count(), 0)
  }
  return { ...view, window, document, popover, child, anchor, open, assertClosed,
    unmount: () => unmount.forEach(fn => fn()) }
}

test('持有者长名单及内部节点滚动保持浮窗开启，页面滚动关闭并清理监听', async () => {
  const view = await holderPopover()
  assert.deepEqual(view.requests, ['GET /api/admin/permissions/matrix'])
  assert.deepEqual(view.denied, [])
  view.open()
  assert.equal(view.values.holderPopover.value.users.length, 40)
  assert.deepEqual(view.window.captures('scroll'), [true])
  for (const target of [view.popover, view.child]) {
    view.window.emit('scroll', { target })
    assert.equal(view.values.holderPopover.value?.users.length, 40)
  }
  for (const target of [new TestNode(), view.document, view.window]) {
    view.open()
    view.window.emit('scroll', { target })
    view.assertClosed()
  }
})

test('持有者浮窗的关闭、重复打开和卸载均清理监听，空名单不开启', async () => {
  const view = await holderPopover()
  view.open('songs:delete')
  view.assertClosed()
  view.open()
  view.open()
  assert.equal(view.window.count() + view.document.count(), 4)
  for (const target of [view.popover, view.child, view.anchor]) {
    view.document.emit('mousedown', { target })
    assert.ok(view.values.holderPopover.value)
  }
  for (const close of [
    () => view.document.emit('mousedown', { target: new TestNode() }),
    () => view.document.emit('keydown', { key: 'Escape' }),
    () => view.window.emit('resize', {}),
    () => view.values.closeHolderPopover(),
    () => view.unmount()
  ]) {
    view.open()
    close()
    view.assertClosed()
  }
})

test('权限说明覆盖完整权限目录，中英文结构一致且说明非空', () => {
  const codes = [...permissions.ADMIN_PERMISSION_CODES].sort()
  for (const locale of [zh, en]) {
    const descriptions = locale.admin.permissionMatrix.codeDescriptions
    assert.deepEqual(Object.keys(descriptions).sort(), codes)
    for (const value of Object.values(descriptions)) assert.ok(value.trim())
  }
  const keys = (value: unknown, prefix = ''): string[] =>
    value && typeof value === 'object'
      ? Object.entries(value).flatMap(([key, child]) => keys(child, `${prefix}.${key}`))
      : [prefix]
  assert.deepEqual(keys(zh).sort(), keys(en).sort())
})

test('投稿绕过说明明确数量、投稿计划、重复冷却、关闭与点歌券限制', () => {
  for (const [text, patterns] of [
    [zh.admin.permissionMatrix.codeDescriptions['songs:bypass-limits'], [/数量/, /投稿计划/, /重复/, /冷却/, /关闭/, /点歌券/]],
    [en.admin.permissionMatrix.codeDescriptions['songs:bypass-limits'], [/quotas/, /submission plans/, /duplicate/, /cooldown/, /closed/, /card/]]
  ] as const) {
    for (const pattern of patterns) assert.match(text, pattern)
  }
})
