import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import * as Vue from 'vue'
import { admin as enAdmin } from '../../app/utils/locale/en-US.ts'
import { admin as zhAdmin, serverErrors as zhServerErrors } from '../../app/utils/locale/zh-CN.ts'
import * as permissions from '../../app/utils/admin-permissions.ts'
import * as storageProviders from '../../app/utils/storageProviders.ts'
import { storageCoverUrl } from '../../app/utils/storage-cover.ts'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

const storageManager = read('app/components/Admin/StorageManager.vue')
const passwordField = read('app/components/UI/Common/PasswordField.vue')
const collapsibleSection = read('app/components/UI/Common/CollapsibleSection.vue')
const dashboard = read('app/pages/dashboard.vue')
const sidebar = read('app/components/Admin/Sidebar.vue')

const assertIncludes = (source: string, snippets: string[], label: string) => {
  for (const snippet of snippets) assert.ok(source.includes(snippet), `${label}: 缺少 ${snippet}`)
}

// 16 个 storage* 配置字段：与后端 scope 白名单逐项对齐
const STORAGE_FIELDS = [
  'storageEnabled',
  'storageProvider',
  'storageAccessMode',
  'storageAccountId',
  'storageEndpoint',
  'storageRegion',
  'storageBucket',
  'storageAccessKey',
  'storageSecretKey',
  'storagePublicBaseUrl',
  'storagePathPrefix',
  'storageMaxFileSizeMb',
  'storageAllowedExtensions',
  'storagePresignPutExpiresSeconds',
  'storageSignedUrlTtlSeconds',
  'storageSignedContentType'
]

const REQUIRED_LOCALE_KEYS = [
  'title', 'desc', 'loading', 'loadFailed', 'saveFailed', 'saved', 'noPermission', 'configIncomplete',
  'enabled', 'enabledHint', 'provider', 'providerHint', 'providers', 'addressingPath', 'addressingVirtual',
  'region', 'regionPlaceholder', 'regionHint', 'accountId', 'accountIdPlaceholder', 'endpoint',
  'endpointPlaceholder', 'endpointHint', 'bucket', 'bucketPlaceholder', 'accessKey', 'secretKey',
  'secretKeyPlaceholder', 'secretKeyHint', 'accessMode', 'publicMode', 'privateMode', 'accessModeHint',
  'publicBaseUrl', 'publicBaseUrlPlaceholder', 'publicBaseUrlHint', 'advanced', 'pathPrefix', 'pathPrefixHint',
  'maxFileSizeMb', 'allowedExtensions', 'allowedExtensionsHint', 'presignPutExpires', 'signedUrlTtl',
  'signedContentType', 'signedContentTypeHint', 'test', 'testHint', 'testSecretReuseHint', 'testPassed', 'testFailed', 'testDegraded', 'docs',
  'save', 'saving', 'maintenance', 'maintenanceHint', 'cleanupRefresh', 'cleanupRun', 'cleanupRequeue', 'backfill', 'maintenanceDone', 'cleanupStates',
  'cleanupRecent', 'cleanupAttempts', 'groupConnection', 'groupCredentials', 'groupAccess'
]

test('存储配置页显式导入并渲染通用组件与图标', () => {
  for (const component of ['CustomSelect', 'AppSpinner', 'PasswordField', 'CollapsibleSection']) {
    assert.ok(
      storageManager.includes(`import ${component} from '~/components/UI/Common/${component}.vue'`),
      `缺失组件导入：${component}`
    )
    assert.match(storageManager, new RegExp(`<${component}[\\s>]`), `模板未使用：${component}`)
  }
  assertIncludes(storageManager, ["from '@lucide/vue'", "import { useLocale } from '~/utils/locale'"], '基础导入')
})

test('配置页使用 storageManager 分区键，模板不硬编码中文文案', () => {
  assert.match(storageManager, /admin\.value\?\.storageManager/)
  const template = storageManager.slice(storageManager.indexOf('<template>'), storageManager.indexOf('</template>'))
  const withoutComments = template.replace(/<!--[\s\S]*?-->/g, '')
  assert.doesNotMatch(withoutComments, /[\u4e00-\u9fa5]/)
  assertIncludes(storageManager, [
    'locale.save',
    'locale.testPassed',
    'locale.testFailed',
    'locale.docs',
    'locale.value.saved',
    'locale.value.testPassed'
  ], '按钮文案')
})

test('读取与保存走模块作用域接口，按权限禁用保存并本地化错误', () => {
  assertIncludes(storageManager, [
    "$fetch('/api/admin/system-settings/storage')",
    "$fetch('/api/admin/system-settings/storage', { method: 'POST', body: buildSettingsBody() })",
    "can('storage:read')",
    "can('storage:write')",
    'useServerErrors()',
    'localizeServerError(error, locale.value.loadFailed)',
    'localizeServerError(error, locale.value.saveFailed)',
    'v-if="!loaded"',
    'v-if="loadError"',
    ':disabled="saving || !canWrite"'
  ], '接口与权限')
})

test('表单覆盖 16 个 storage* 字段，SecretKey 只提交新输入值', () => {
  for (const field of STORAGE_FIELDS) assert.ok(storageManager.includes(field), `缺少字段：${field}`)
  assertIncludes(storageManager, [
    'if (secretKeyInput.value) body.storageSecretKey = secretKeyInput.value',
    'secretConfigured.value = Boolean(response.storageSecretKey)',
    ":placeholder=\"secretConfigured ? locale.secretKeyPlaceholder : ''\""
  ], '密钥处理')
  assert.ok(!storageManager.includes('SECRET_FIELD_MASK'), '不应把掩码常量带入前端比较')
  assert.ok(!storageManager.includes('storageSecretKey:'), '不应把掩码写入提交体')
})

test('厂商预设驱动字段显隐、端点预览与文档链接', () => {
  assertIncludes(storageManager, [
    'STORAGE_PROVIDER_DISPLAY',
    'getStorageProviderDisplay',
    'previewStorageEndpoint',
    'previewStoragePublicBaseUrl',
    'preset.value?.requiredFields',
    'preset?.docsUrl',
    'target="_blank"',
    'rel="noopener"',
    'locale.value.addressingPath',
    'locale.value.addressingVirtual',
    'locale.value.providers',
    'CollapsibleSection variant="card" :title="locale.advanced"'
  ], '厂商预设')
})

test('输入控件统一外观，占位与标签不使用最暗文字层级', () => {
  // 灰底配最暗一级文字在深色主题下几乎不可读
  assert.ok(!storageManager.includes('placeholder-text-disabled'), '占位文字不得使用 text-disabled')
  assert.ok(!storageManager.includes('font-black text-text-disabled uppercase'), '字段标签不得使用 text-disabled')
  assert.match(storageManager, /placeholder-text-tertiary/)
  assert.match(storageManager, /const inputClass = '[^']*bg-bg-tertiary[^']*placeholder-text-tertiary/)
  assert.match(storageManager, /const labelClass = '[^']*text-text-secondary/)
  // 普通输入框与密钥框共用同一套外观，密钥框通过 variant 切换而不改动备份页
  assert.match(storageManager, /<PasswordField[\s\S]*?variant="field"/)
  assert.match(passwordField, /variant: \{ type: String, default: 'panel' \}/)
  assert.match(passwordField, /placeholder-text-tertiary/)
  assert.match(storageManager, /<CollapsibleSection variant="card"/)
  assert.match(collapsibleSection, /variant: \{ type: String, default: 'panel' \}/)
})

test('文件维护是与自检并列的独立卡片', () => {
  const template = storageManager.slice(storageManager.indexOf('<template>'), storageManager.indexOf('</template>'))
  const testHeading = template.indexOf('{{ locale.test }}')
  const maintenanceHeading = template.indexOf('{{ locale.maintenance }}')
  assert.ok(testHeading > 0 && maintenanceHeading > testHeading)
  // 两个标题之间必须先关闭自检卡片，维护内容不得混在自检卡片里
  assert.ok(template.slice(testHeading, maintenanceHeading).includes('</section>'))
  assertIncludes(storageManager, [
    "runMaintenance('status')",
    "runMaintenance('cleanup')",
    "runMaintenance('requeue')",
    "runMaintenance('backfill')",
    "'/api/admin/storage/cleanup/requeue'",
    'cleanupStatus.recent',
    'cleanupStatus.counts'
  ], '文件维护')
})

test('一键自检提交当前表单并可先测后存，展示步骤与通过状态', () => {
  assertIncludes(storageManager, [
    "$fetch('/api/admin/storage/test', { method: 'POST', body: buildTestBody() })",
    'const buildTestBody = () => {',
    'provider: current.storageProvider',
    'accessMode: current.storageAccessMode',
    'body.secretKey = secretKeyInput.value',
    'locale.testSteps?.[step.id]',
    'locale.testSecretReuseHint',
    'locale.testPassed',
    'locale.testFailed',
    ':disabled="testing || !canWrite"'
  ], '自检')
})

test('dashboard 注册 storage 页面分支', () => {
  assertIncludes(dashboard, [
    "activeTab === 'storage' && permissions.canAccessPage('storage')",
    '<LazyAdminStorageManager />'
  ], 'dashboard')
})

test('侧边栏系统设置分组注册存储配置入口', () => {
  assertIncludes(sidebar, ["id: 'storage'", 'label: locale.value.menu?.storage'], '侧边栏入口')
  const lucideImport = sidebar.slice(sidebar.indexOf('import {'), sidebar.indexOf("} from '@lucide/vue'"))
  assert.ok(lucideImport.includes('HardDrive'), '图标 HardDrive 必须从 @lucide/vue 导入')
})

test('存储配置文案键在 zh-CN 与 en-US 词典中一致存在', () => {
  assert.deepEqual(Object.keys(zhAdmin.imageUpload).sort(), Object.keys(enAdmin.imageUpload).sort())
  for (const key of REQUIRED_LOCALE_KEYS) {
    assert.ok(Object.hasOwn(zhAdmin.storageManager, key), `zh-CN 缺少 ${key}`)
    assert.ok(Object.hasOwn(enAdmin.storageManager, key), `en-US 缺少 ${key}`)
  }
  for (const step of ['config', 'upload', 'read', 'copy', 'delete', 'public', 'cors', 'corsRead']) {
    assert.ok(Object.hasOwn(zhAdmin.storageManager.testSteps, step), `zh-CN 缺少 testSteps.${step}`)
    assert.ok(Object.hasOwn(enAdmin.storageManager.testSteps, step), `en-US 缺少 testSteps.${step}`)
  }
})

// ---- 组件替身渲染：验证加载、保存、自检与权限分支的实际行为 ----

async function mountImageUpload(options: { enabled?: boolean; disabled?: boolean; english?: boolean; fail?: boolean; noCanvas?: boolean } = {}) {
  const props = { modelValue: 'https://example.com/old.png', placeholder: '', inputClass: [], maxSize: 384,
    disabled: options.disabled === true, uploadEnabled: options.enabled !== false }
  const emitted: { name: string; value: any }[] = []
  const errors: string[] = []
  const uploads: any[] = []
  const canvas = { width: 0, height: 0, getContext: () => options.noCanvas ? null : { drawImage: () => {} },
    toBlob: (resolve: any) => resolve(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })) }
  const deps: Record<string, any> = {
    ...Vue, Upload: stub, Camera: stub, X: stub, ImageIcon: stub, ProgressBar: stub,
    defineProps: () => props, defineEmits: () => (name: string, value: any) => emitted.push({ name, value }),
    onBeforeUnmount: () => {},
    useLocale: () => ({ admin: Vue.ref(options.english ? enAdmin : zhAdmin) }),
    useLocaleText: useLocaleTextStub,
    useToast: () => ({ error: (value: string) => errors.push(value), success: () => {} }),
    useServerErrors: () => ({ localize: (_error: any, fallback: string) => fallback }),
    console: { error: () => {} },
    storageCoverUrl, AbortController, File, Blob,
    FileReader: class {
      result = 'data:image/png;base64,AA'
      onload: any
      readAsDataURL() { queueMicrotask(() => this.onload()) }
    },
    Image: class {
      width = 800
      height = 400
      onload: any
      set src(_value: string) { queueMicrotask(() => this.onload()) }
    },
    document: { createElement: () => canvas },
    uploadStorageFile: async (path: string, file: any, settings: any) => {
      uploads.push({ path, file })
      settings.onProgress(50)
      settings.onPhase('verifying')
      if (options.fail) throw new Error('upstream failed')
      return { fileId: '12345678-1234-4234-8234-123456789abc' }
    }
  }
  const { descriptor } = parse(read('app/components/UI/Common/ImageUploadInput.vue'))
  const script = descriptor.scriptSetup.content.replace(/^import[\s\S]*?from\s*['"][^'"]+['"]\s*;?\r?$/gm, '')
  const values = new Function('deps', `with (deps) { ${script}; return { handleFile, busy, processing, progress, text } }`)(deps)
  const render = new Function('Vue', compile(descriptor.template.content, {
    mode: 'function', isCustomElement: (tag: string) => /^[A-Z]/.test(tag)
  }).code)(Vue)
  const context = Vue.proxyRefs({ ...props, ...values, emit: deps.defineEmits(),
    fileInput: null, cameraInput: null, progressMessage: '' })
  const vnode = render.call(context, context, [])
  const nodes: any[] = []
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    nodes.push(node)
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
  }
  visit(vnode)
  return { props, values, nodes, emitted, errors, uploads, canvas }
}

test('对象存储未启用时禁用上传和拍照，手动 URL 输入与移除仍可用', async () => {
  const view = await mountImageUpload({ enabled: false })
  const fileInputs = view.nodes.filter(node => node.type === 'input' && node.props.type === 'file')
  assert.equal(fileInputs.length, 2)
  assert.ok(fileInputs.every(node => node.props.disabled === true))
  const input = view.nodes.find(node => node.type === 'input' && node.props.type === 'text')
  assert.equal(input.props.disabled, false)
  assert.equal(input.props.value, view.props.modelValue)
  input.props.onInput({ target: { value: 'https://example.com/new.png' } })
  assert.deepEqual(view.emitted, [{ name: 'update:modelValue', value: 'https://example.com/new.png' }])
  const remove = view.nodes.filter(node => node.type === 'button').at(-1)
  assert.equal(remove.props.disabled, false)
  remove.props.onClick()
  assert.equal(view.emitted.at(-1)!.value, '')
  await view.values.handleFile({ target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } })
  assert.equal(view.uploads.length, 0)
})

test('站点图片执行压缩和上传后写回固定地址，并报告上传忙碌状态', async () => {
  const view = await mountImageUpload()
  await view.values.handleFile({ target: { value: 'file', files: [new File(['x'], 'logo.png', { type: 'image/png' })] } })
  assert.equal(view.canvas.width, 384)
  assert.equal(view.canvas.height, 192)
  assert.equal(view.uploads[0].path, '/api/admin/storage/site-image/uploads')
  assert.equal(view.uploads[0].file.type, 'image/png')
  assert.deepEqual(view.emitted.filter(event => event.name === 'busy-change').map(event => event.value), [true, false])
  assert.equal(view.emitted.find(event => event.name === 'update:modelValue')!.value,
    '/api/storage/files/12345678-1234-4234-8234-123456789abc/content')
  assert.equal(view.values.busy.value, false)
})

test('图片上传或画布处理失败不覆盖原图片，英文界面显示英文错误并恢复可编辑状态', async () => {
  for (const options of [{ fail: true }, { noCanvas: true }]) {
    const view = await mountImageUpload({ ...options, english: true })
    await view.values.handleFile({ target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } })
    assert.ok(!view.emitted.some(event => event.name === 'update:modelValue'))
    assert.equal(view.props.modelValue, 'https://example.com/old.png')
    assert.equal(view.errors[0], enAdmin.imageUpload.uploadFailed)
    assert.equal(view.values.busy.value, false)
    assert.equal(view.values.processing.value, false)
  }
})

const require = createRequire(import.meta.url)
const { parse, compileScript } = require('vue/compiler-sfc')
const { compile, parse: parseDom } = createRequire(require.resolve('vue'))('@vue/compiler-dom')
const { renderToString } = require('vue/server-renderer')

const noop = () => {}
const stub = Vue.defineComponent({ setup: (_: any, context: any) => () => Vue.h('span', context.slots.default?.()) })

// useLocaleText/useServerErrors 依赖 ~ 别名，节点测试无法解析，这里用等价替身
const formatLocaleValue = (value: any, fallback = '', ...args: any[]) => {
  if (typeof value === 'function') return value(...args) || fallback
  if (typeof value === 'string') {
    return value.replace(/\{(\d+)\}|\{count\}/g, (match: string, index: string) => {
      const arg = args[match === '{count}' ? 0 : Number(index)]
      return arg === undefined ? '' : String(arg)
    }) || fallback
  }
  return (value as string) || fallback
}
const useLocaleTextStub = (source: any) => {
  const lookup = (path: string): any => String(path).split('.').reduce((target: any, key: string) => (target == null ? undefined : target[key]), source.value)
  const t = (path: string, fallback = '', ...args: any[]) => formatLocaleValue(lookup(path), fallback, ...args)
  return { t, msg: (key: string, ...args: any[]) => t(key, '', ...args), nested: (section: string, key: string, ...args: any[]) => t(`${section}.${key}`, '', ...args), format: formatLocaleValue, lookup }
}
const useServerErrorsStub = () => ({
  localize: (error: any, fallback = '') => {
    const code = error?.data?.data?.code || error?.data?.code || error?.data?.statusMessage || error?.statusMessage
    const entry = code ? (zhServerErrors as Record<string, any>)[code] : undefined
    if (entry !== undefined && entry !== null) return formatLocaleValue(entry)
    return error?.data?.message || fallback
  }
})

const savedConfig = {
  storageEnabled: true,
  storageProvider: 'r2',
  storageAccessMode: 'private',
  storageAccountId: 'acc123',
  storageEndpoint: '',
  storageRegion: '',
  storageBucket: 'voicehub-songs',
  storageAccessKey: 'AKTEST',
  storageSecretKey: '********',
  storagePublicBaseUrl: '',
  storagePathPrefix: 'songs',
  storageMaxFileSizeMb: 200,
  storageAllowedExtensions: 'mp3,m4a',
  storagePresignPutExpiresSeconds: 900,
  storageSignedUrlTtlSeconds: 43200,
  storageSignedContentType: true
}

async function mountStorage(codes: string[], options: { get?: any; getError?: any } = {}) {
  const perms = [permissions.PRIV_ADMIN_CONSOLE, ...codes]
  const requests: { path: string; options: any }[] = []
  const mounted: (() => unknown)[] = []
  const fetchData = async (path: string, request: any = {}) => {
    requests.push({ path, options: request })
    if (path === '/api/admin/storage/test') return { success: false, steps: [{ id: 'config', ok: false, message: '配置不完整' }] }
    if (request.method === 'POST') return { success: true }
    if (options.getError) throw options.getError
    return options.get ?? {}
  }
  const deps: Record<string, any> = {
    ...Vue,
    ...permissions,
    ...storageProviders,
    useLocaleText: useLocaleTextStub,
    useServerErrors: useServerErrorsStub,
    onMounted: (fn: () => unknown) => mounted.push(fn),
    onUnmounted: noop,
    usePermissions: () => ({ can: (code: string) => permissions.hasAdminPermission({ perms }, code) }),
    useToast: () => ({ showToast: noop, success: noop, error: noop }),
    useLocale: () => ({ admin: Vue.ref(zhAdmin), serverErrors: Vue.ref(zhServerErrors), currentLocale: Vue.ref('zh-CN') }),
    $fetch: fetchData
  }
  const file = 'app/components/Admin/StorageManager.vue'
  const { descriptor } = parse(read(file))
  const compiled = compileScript(descriptor, { id: 'StorageManager' })
  const bindings = compiled.bindings
  const imported = compiled.scriptSetupAst
    .filter((node: any) => node.type === 'ImportDeclaration')
    .flatMap((node: any) => node.specifiers.map((item: any) => item.local.name))
  for (const key of imported) if (/^[A-Z]/.test(key) && !(key in deps)) deps[key] = stub
  const script = descriptor.scriptSetup.content.replace(/^import[\s\S]*?from\s*['\"][^'\"]+['\"]\s*;?\r?$/gm, '')
  const parameters = Object.entries(deps).filter(([key]) =>
    /^[A-Za-z_$][\w$]*$/.test(key) && key !== 'default' && (!(key in bindings) || imported.includes(key)))
  const exposed = Object.keys(bindings).filter((key) => !['props', 'props-aliased'].includes(bindings[key]))
  const values = new Function(...parameters.map(([key]) => key), `${script}; return { ${exposed.join(',')} }`)(...parameters.map(([, value]) => value))
  for (const hook of mounted) await hook()
  for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve))
  const render = new Function('Vue', compile(descriptor.template.content, { mode: 'function' }).code)(Vue)
  const app = Vue.createSSRApp({ setup: () => values, render })
  app.config.warnHandler = noop
  const registered = new Set<string>()
  const register = (node: any) => {
    if (node.type === 1 && /^[A-Z]/.test(node.tag) && !registered.has(node.tag)) {
      registered.add(node.tag)
      app.component(node.tag, stub)
    }
    for (const child of node.children || []) register(child)
  }
  register(parseDom(descriptor.template.content))
  const html = await renderToString(app)
  return { html, requests, values }
}

test('加载成功后渲染表单，保存只提交 storage* 字段且密钥仅在新输入时提交', async () => {
  const view = await mountStorage(['storage:read', 'storage:write'], { get: savedConfig })
  assert.equal(view.values.loaded.value, true)
  assert.equal(view.values.form.value.storageProvider, 'r2')
  assert.equal(view.values.form.value.storageMaxFileSizeMb, 200)
  assert.equal(view.values.secretConfigured.value, true)
  assert.equal(view.values.secretKeyInput.value, '')
  assert.match(view.html, /存储配置/)
  assert.match(view.html, /保存配置/)
  assert.match(view.html, /一键自检/)
  // 端点与公网地址按厂商模板预览
  assert.equal(view.values.endpointPlaceholder.value, 'https://acc123.r2.cloudflarestorage.com')
  assert.match(view.html, /target="_blank" rel="noopener"/)

  await view.values.saveConfig()
  const saveRequest = view.requests.find((request) => request.options.method === 'POST' && request.path === '/api/admin/system-settings/storage')
  assert.ok(saveRequest, '保存请求')
  const body = saveRequest!.options.body
  assert.deepEqual(Object.keys(body).filter((key) => key.startsWith('storage')).sort(),
    STORAGE_FIELDS.filter((field) => field !== 'storageSecretKey').sort())
  assert.ok(!Object.values(body).includes('********'), '掩码不得回传')
  assert.equal(body.storageProvider, 'r2')
  assert.equal(body.storageAccessMode, 'private')

  view.values.secretKeyInput.value = 'NEWSECRET'
  await view.values.saveConfig()
  const saves = view.requests.filter((request) => request.options.method === 'POST' && request.path === '/api/admin/system-settings/storage')
  const latest = saves.at(-1)!.options.body
  assert.equal(Object.keys(latest).filter((key) => key.startsWith('storage')).length, 16)
  assert.equal(latest.storageSecretKey, 'NEWSECRET')
})

test('一键自检提交配置字段并展示步骤与失败状态', async () => {
  const view = await mountStorage(['storage:read', 'storage:write'], { get: savedConfig })
  await view.values.runTest()
  const testRequest = view.requests.find((request) => request.path === '/api/admin/storage/test')
  assert.ok(testRequest, '自检请求')
  const body = testRequest!.options.body
  assert.equal(body.provider, 'r2')
  assert.equal(body.bucket, 'voicehub-songs')
  assert.equal(body.accessKey, 'AKTEST')
  assert.ok(!('secretKey' in body), '密钥留空时不上送')
  assert.equal(view.values.testResult.value.success, false)
  assert.deepEqual(view.values.testResult.value.steps.map((step: any) => step.id), ['config'])
})

test('只读权限禁用保存与自检，读取失败展示本地化错误且不渲染表单', async () => {
  const readOnly = await mountStorage(['storage:read'], { get: savedConfig })
  assert.equal(readOnly.values.canWrite.value, false)
  assert.match(readOnly.html, /disabled/)
  await readOnly.values.saveConfig()
  await readOnly.values.runTest()
  assert.equal(readOnly.requests.filter((request) => request.options.method === 'POST').length, 0)

  const failed = await mountStorage(['storage:read'], {
    getError: { data: { code: 'SONG_STORAGE_NOT_CONFIGURED' }, message: '失败' }
  })
  assert.equal(failed.values.loaded.value, false)
  assert.ok(failed.values.loadError.value)
  assert.ok(failed.html.includes(failed.values.loadError.value))
  assert.doesNotMatch(failed.html, /保存配置/)
})

test('未启用时保存空配置不被必需字段校验拦截，自检仍要求字段完整', async () => {
  const emptyConfig = {
    storageEnabled: false,
    storageProvider: 'custom-s3',
    storageAccessMode: 'public',
    storageAccountId: null,
    storageEndpoint: null,
    storageRegion: null,
    storageBucket: null,
    storageAccessKey: null,
    storageSecretKey: null,
    storagePublicBaseUrl: null,
    storagePathPrefix: 'songs',
    storageMaxFileSizeMb: 100,
    storageAllowedExtensions: 'mp3,m4a,flac,wav,ogg,aac',
    storagePresignPutExpiresSeconds: 900,
    storageSignedUrlTtlSeconds: 43200,
    storageSignedContentType: true
  }
  const view = await mountStorage(['storage:read', 'storage:write'], { get: emptyConfig })
  assert.equal(view.values.form.value.storageEnabled, false)
  await view.values.saveConfig()
  const saveRequest = view.requests.find((request) => request.options.method === 'POST' && request.path === '/api/admin/system-settings/storage')
  assert.ok(saveRequest, '关闭开关时应能保存')
  assert.equal(saveRequest!.options.body.storageEnabled, false)
  assert.equal(saveRequest!.options.body.storageProvider, 'custom-s3')
  // 自检需要完整目标，缺失时直接给出本地提示且不发送请求
  await view.values.runTest()
  assert.equal(view.requests.filter((request) => request.path === '/api/admin/storage/test').length, 0)
  assert.ok(view.values.testResult.value.error)
})

