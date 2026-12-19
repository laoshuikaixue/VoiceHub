import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { build, transform } from 'esbuild'
import { createRenderer, createSSRApp, h, markRaw, nextTick, reactive, ref } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { convertToHttps, getCoverLargeUrl } from '../../app/utils/url.ts'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)
const coverFile = 'app/components/UI/AudioPlayer/PlayerCover.vue'
const descriptor = parse(readFileSync(resolve(root, coverFile), 'utf8')).descriptor
const compiled = compileScript(descriptor, { id: 'player-cover-test', inlineTemplate: true })
const { code: coverCode } = await transform(compiled.content, { format: 'cjs', loader: 'js' })
const flush = async () => { for (let i = 0; i < 12; i++) await nextTick() }

function deferred() {
  let resolve!: (value?: any) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

class HostNode {
  type: string
  props: Record<string, any> = {}
  children: HostNode[] = []
  parent: HostNode | null = null
  style: Record<string, string> = {}
  naturalWidth = 700
  naturalHeight = 700
  decode = () => Promise.resolve()
  constructor(type: string) { this.type = type }
  getAttribute(key: string) { return this.props[key] }
  get isConnected(): boolean { return this.type === 'root' || this.parent?.isConnected === true }
}

const renderer = createRenderer<HostNode, HostNode>({
  createElement: (type) => new HostNode(type),
  createText: () => new HostNode('text'),
  createComment: () => new HostNode('comment'),
  setText() {}, setElementText() {},
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] || null,
  patchProp: (node, key, _old, value) => { node.props[key] = value },
  insert(node, parent, anchor) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) parent.children.push(node)
    else parent.children.splice(index, 0, node)
  },
  remove(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = null
  }
})

function timers() {
  let id = 0
  const pending = new Map<number, () => void>()
  return {
    pending,
    setTimeout: (callback: () => void) => { pending.set(++id, callback); return id },
    clearTimeout: (id: number) => { pending.delete(id) },
    fire() { const [id, callback] = pending.entries().next().value!; pending.delete(id); callback() }
  }
}

function coverHarness(t, initial: Record<string, unknown> = {}) {
  const props = reactive({ src: 'https://image.example/a.jpg', fallbackSrc: '', alt: '歌曲A', active: true, ...initial })
  const listeners = new Set<() => void>()
  const document = {
    visibilityState: 'visible',
    addEventListener: (_type, callback) => listeners.add(callback),
    removeEventListener: (_type, callback) => listeners.delete(callback)
  }
  const clock = timers()
  const module = { exports: {} as any }
  const context = vm.createContext({ module, exports: module.exports, require, document, ...clock })
  new vm.Script(coverCode).runInContext(context)
  const node = new HostNode('root')
  const app = renderer.createApp({ setup: () => () => h(module.exports.default, props, {
    default: () => h('div', { class: 'fallback' }, '音')
  }) })
  app.mount(node)
  let mounted = true
  const unmount = () => { if (mounted) { mounted = false; app.unmount() } }
  t.after(unmount)
  const images = (): HostNode[] => {
    const walk = (node: HostNode): HostNode[] => [...(node.type === 'img' ? [node] : []), ...node.children.flatMap(walk)]
    return walk(node)
  }
  const visible = () => images().find(image => !String(image.props.class).includes('cover-pending'))
  const incoming = () => images().find(image => String(image.props.class).includes('cover-pending'))
  const load = (image = incoming()!) => image.props.onLoad({ currentTarget: image })
  const fail = (image = incoming()!) => image.props.onError({ currentTarget: image })
  const visibility = (value: string) => { document.visibilityState = value; listeners.forEach(callback => callback()) }
  return { props, images, visible, incoming, load, fail, clock, visibility, listeners, unmount }
}

test('首图与切歌均等待 decode，提交时复用同一图片节点', async (t) => {
  const f = coverHarness(t)
  await flush()
  const first = f.incoming()!
  const ready = deferred()
  first.decode = () => ready.promise
  const loading = f.load(first)
  assert.equal(f.visible(), undefined)
  ready.resolve()
  await loading
  await flush()
  assert.equal(f.visible(), first)
  f.props.src = 'https://image.example/b.jpg'
  await flush()
  const second = f.incoming()!
  const secondReady = deferred()
  second.decode = () => secondReady.promise
  const secondLoading = f.load(second)
  assert.equal(f.visible(), first)
  assert.equal(f.images().length, 2)
  secondReady.resolve()
  await secondLoading
  await flush()
  assert.equal(f.visible(), second)
  assert.equal(f.images().length, 1)
  assert.equal(first.isConnected, false)
  assert.equal(f.clock.pending.size, 0)
})

test('快速切歌时旧 decode 晚到不覆盖新封面', async (t) => {
  const f = coverHarness(t)
  await flush()
  const old = f.incoming()!
  const gate = deferred()
  old.decode = () => gate.promise
  const pending = f.load(old)
  f.props.src = 'https://image.example/b.jpg'
  await flush()
  const latest = f.incoming()!
  await f.load(latest)
  await flush()
  gate.resolve()
  await pending
  await flush()
  assert.equal(f.visible(), latest)
  assert.equal(f.images().length, 1)
})

test('切走再切回已显示封面时不重载，迟到失败不清空当前图', async (t) => {
  const f = coverHarness(t)
  await flush()
  await f.load()
  await flush()
  const first = f.visible()
  f.props.src = 'https://image.example/b.jpg'
  await flush()
  const old = f.incoming()!
  f.props.src = 'https://image.example/a.jpg'
  await flush()
  f.fail(old)
  await flush()
  assert.equal(f.visible(), first)
  assert.equal(f.images().length, 1)
  f.props.alt = '同专辑另一首歌'
  await flush()
  assert.equal(f.visible(), first)
  assert.equal(first?.props.alt, '同专辑另一首歌')
})

test('大图失败先尝试同曲缩略图，全部失败后显示占位且下一首可恢复', async (t) => {
  const f = coverHarness(t, { fallbackSrc: 'https://image.example/thumb.jpg' })
  await flush()
  f.fail()
  await flush()
  assert.equal(f.incoming()?.props.src, f.props.fallbackSrc)
  f.fail()
  await flush()
  assert.equal(f.images().length, 0)
  f.props.src = 'https://image.example/b.jpg'
  await flush()
  await f.load()
  await flush()
  assert.equal(f.visible()?.props.src, f.props.src)
})

test('启用一次重试后先重载原地址，再回退候选；全部失败有上限且不响应旧事件', async (t) => {
  const f = coverHarness(t, { retryOnce: true, fallbackSrc: 'https://image.example/original.jpg' })
  await flush()
  const first = f.incoming()!
  f.fail(first)
  await flush()
  const retried = f.incoming()!
  assert.notEqual(retried, first)
  assert.equal(retried.props.src, first.props.src)
  f.fail(retried)
  await flush()
  const fallback = f.incoming()!
  assert.equal(fallback.props.src, f.props.fallbackSrc)
  f.fail(fallback)
  await flush()
  assert.equal(f.images().length, 0)
  assert.equal(f.clock.pending.size, 0)
  f.fail(first)
  await flush()
  assert.equal(f.images().length, 0)
})

test('decode 拒绝与零尺寸图片均回退，不显示破图', async (t) => {
  for (const rejectDecode of [true, false]) {
    const f = coverHarness(t, { fallbackSrc: 'https://image.example/thumb.jpg' })
    await flush()
    const image = f.incoming()!
    if (rejectDecode) image.decode = () => Promise.reject(new Error('解码失败'))
    else image.naturalWidth = 0
    await f.load(image)
    await flush()
    assert.equal(f.visible(), undefined)
    assert.equal(f.incoming()?.props.src, f.props.fallbackSrc)
    await f.load()
    await flush()
    assert.equal(f.visible()?.props.src, f.props.fallbackSrc)
  }
})

test('空封面立即清除旧图，不发起空地址请求', async (t) => {
  const f = coverHarness(t)
  await flush()
  await f.load()
  await flush()
  f.props.src = ''
  await flush()
  assert.equal(f.images().length, 0)
  assert.equal(f.clock.pending.size, 0)
})

test('隐藏期间不加载，重新打开只请求当前封面', async (t) => {
  const f = coverHarness(t, { active: false })
  await flush()
  assert.equal(f.images().length, 0)
  f.props.src = 'https://image.example/b.jpg'
  await flush()
  assert.equal(f.images().length, 0)
  f.props.active = true
  await flush()
  assert.equal(f.incoming()?.props.src, f.props.src)
})

test('关闭和卸载后，迟到解码不提交且计时器监听器均清理', async (t) => {
  for (const unmount of [false, true]) {
    const f = coverHarness(t)
    await flush()
    const gate = deferred()
    f.incoming()!.decode = () => gate.promise
    const pending = f.load()
    if (unmount) f.unmount()
    else { f.props.active = false; await flush() }
    gate.resolve()
    await pending
    await flush()
    assert.equal(f.visible(), undefined)
    assert.equal(f.clock.pending.size, 0)
    if (unmount) assert.equal(f.listeners.size, 0)
  }
})

test('切换浏览器后台取消未完成图片，回前台加载最新封面', async (t) => {
  const f = coverHarness(t)
  await flush()
  f.visibility('hidden')
  await flush()
  assert.equal(f.images().length, 0)
  assert.equal(f.clock.pending.size, 0)
  f.props.src = 'https://image.example/latest.jpg'
  await flush()
  f.visibility('visible')
  await flush()
  assert.equal(f.incoming()?.props.src, f.props.src)
})

test('超时回退不会无限保留上一首封面，迟到 load 无效', async (t) => {
  const f = coverHarness(t)
  await flush()
  await f.load()
  await flush()
  f.props.src = 'https://image.example/timeout.jpg'
  await flush()
  const old = f.incoming()!
  f.clock.fire()
  await flush()
  assert.equal(f.images().length, 0)
  await f.load(old)
  await flush()
  assert.equal(f.visible(), undefined)
})

test('封面请求保留 no-referrer 且不强制 CORS，同地址回退去重', async (t) => {
  const f = coverHarness(t, { fallbackSrc: 'https://image.example/a.jpg' })
  await flush()
  const image = f.incoming()!
  assert.equal(image.props.referrerpolicy, 'no-referrer')
  assert.equal(image.props.decoding, 'async')
  assert.equal(image.props.crossorigin, undefined)
  f.fail()
  await flush()
  assert.equal(f.images().length, 0)
})

test('年度首歌实际封面先重试大图再回退原图，后续章节同曲仍正常加载', async (t) => {
  const original = 'http://y.gtimg.cn/music/photo_new/T002R1000x1000M000album.jpg'
  const props = reactive({ chapter: 'first', data: {
    firstSong: { id: 7, title: '第一首歌', artist: '歌手', cover: original, requestedAt: '2026/1/1 0:00' },
    popularSongs: [{ id: 7, title: '第一首歌', artist: '歌手', cover: original, voteCount: 1 }]
  } })
  const listeners = new Set<() => void>()
  const document = { visibilityState: 'visible', addEventListener: (_type, callback) => listeners.add(callback), removeEventListener: (_type, callback) => listeners.delete(callback) }
  const clock = timers()
  const childModule = { exports: {} as any }
  new vm.Script(coverCode).runInContext(vm.createContext({ module: childModule, exports: childModule.exports, require, document, ...clock }))
  const { descriptor } = parse(readFileSync(resolve(root, 'app/components/year-review/YearReviewStory.vue'), 'utf8'))
  const script = compileScript(descriptor, { id: 'story-cover', inlineTemplate: true })
  const { code } = await transform(script.content, { format: 'cjs', loader: 'js' })
  const module = { exports: {} as any }
  const context = vm.createContext({ module, exports: module.exports, require(name) {
    if (name === 'vue') return require('vue')
    if (name.endsWith('PlayerCover.vue')) return { __esModule: true, default: childModule.exports.default }
    if (name.endsWith('/url')) return { convertToHttps, getCoverLargeUrl }
    if (name.endsWith('/locale')) return { useLocale: () => ({ yearReview: ref({ chapters: { first: '首歌', popular: '人气' }, receivedSummary: n => String(n) }), currentLocale: ref('zh-CN') }) }
    return { __esModule: true, default: { render: () => h('span') } }
  } })
  new vm.Script(code).runInContext(context)
  const rootNode = new HostNode('root')
  const app = renderer.createApp({ setup: () => () => h(module.exports.default, { ...props, key: props.chapter }) })
  app.mount(rootNode)
  t.after(() => app.unmount())
  const nodes = () => { const walk = (node: HostNode): HostNode[] => [node, ...node.children.flatMap(walk)]; return walk(rootNode) }
  const pendingImage = () => nodes().find(node => node.type === 'img' && String(node.props.class).includes('cover-pending'))!
  await flush()
  assert.equal(pendingImage().props.src, getCoverLargeUrl(original))
  assert.equal(pendingImage().props.referrerpolicy, 'no-referrer')
  pendingImage().props.onError()
  await flush()
  assert.equal(pendingImage().props.src, getCoverLargeUrl(original))
  pendingImage().props.onError()
  await flush()
  const fallback = pendingImage()
  assert.equal(fallback.props.src, convertToHttps(original))
  await fallback.props.onLoad({ currentTarget: fallback })
  await flush()
  assert.ok(!nodes().some(node => String(node.props.class).includes('yr-empty-cover')))
  assert.equal(nodes().find(node => node.type === 'img'), fallback)
  props.chapter = 'popular'
  await flush()
  const next = pendingImage()
  assert.equal(next.props.src, getCoverLargeUrl(original))
  await next.props.onLoad({ currentTarget: next })
  await flush()
  assert.ok(!nodes().some(node => String(node.props.class).includes('yr-empty-cover')))
})

test('服务端仅渲染占位，不创建图片或访问 document', async () => {
  const module = { exports: {} as any }
  const context = vm.createContext({ module, exports: module.exports, require, clearTimeout() {} })
  new vm.Script(coverCode).runInContext(context)
  const { renderToString } = require('vue/server-renderer')
  const html = await renderToString(createSSRApp({ render: () => h(module.exports.default,
    { src: 'https://image.example/a.jpg' }, { default: () => h('div', '封面占位') }) }))
  assert.doesNotMatch(html, /<img/)
  assert.match(html, /封面占位/)
})

test('三个调用方显式导入封面组件，保留尺寸接口并移除永久隐藏错误处理', () => {
  for (const file of ['app/components/UI/AudioPlayer.vue', 'app/components/UI/LyricsModal.vue', 'app/components/UI/AudioPlayer/PlayerInfo.vue']) {
    const { descriptor } = parse(readFileSync(resolve(root, file), 'utf8'))
    const script = compileScript(descriptor, { id: file })
    assert.ok(script.bindings.PlayerCover)
    const template = compileTemplate({ source: descriptor.template!.content, filename: file, id: file })
    assert.deepEqual(template.errors, [])
    assert.match(descriptor.template!.content, /<PlayerCover/)
    assert.doesNotMatch(descriptor.scriptSetup!.content, /img\.style\.display = 'none'/)
    assert.match(descriptor.template!.content, /getCoverThumbUrl\(/)
    if (file.endsWith('LyricsModal.vue')) assert.match(descriptor.template!.content, /getCoverLargeUrl\(/)
  }
})

const backgroundBundle = await build({
  entryPoints: [resolve(root, 'app/composables/useBackgroundRenderer.ts')], bundle: true, write: false,
  format: 'cjs', platform: 'node', packages: 'external', define: { 'import.meta.client': 'false' },
  plugins: [{ name: '背景依赖替身', setup(builder) {
    const mocks = {
      '@applemusic-like-lyrics/core': 'export const BackgroundRender=__core.BackgroundRender; export const MeshGradientRenderer=class {};',
      '@applemusic-like-lyrics/core/style.css': '',
      '~/composables/useTheme': 'export const useTheme=()=>({isDark:__dark})',
      '~/utils/cover-theme': 'export const extractCoverTheme=(_core,image)=>image.src; export const applyCoverTheme=value=>__themes.push(value)'
    }
    builder.onResolve({ filter: /^(~\/|@applemusic-like-lyrics\/)/ }, args => args.path in mocks
      ? { path: args.path, namespace: 'fixture' }
      : { path: resolve(root, 'app', args.path.slice(2) + '.ts') })
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js' }))
  } }]
})

async function backgroundHarness(t) {
  const images: any[] = [], themes: unknown[] = [], albums: any[] = [], errors: unknown[][] = []
  const clock = timers()
  class ImageFixture {
    src = ''
    naturalWidth = 300
    naturalHeight = 300
    onload: (() => Promise<void>) | null = null
    onerror: (() => void) | null = null
    decode = () => Promise.resolve()
    constructor() { images.push(this) }
    removeAttribute() { this.src = '' }
  }
  let setAlbum = async (_image) => {}
  const instance = { getElement: () => new HostNode('canvas'), setAlbum: (image) => { albums.push(image); return setAlbum(image) },
    setFPS() {}, setRenderScale() {}, setHasLyric() {}, pause() {}, resume() {}, dispose() {}, setFlowSpeed() {}, setStaticMode() {} }
  const module = { exports: {} as any }
  const context = vm.createContext({ module, exports: module.exports, require, window: {}, Image: ImageFixture,
    URL, AbortController, DOMException, console: { error: (...args) => errors.push(args) }, ...clock, __dark: ref(true), __themes: themes,
    __core: { BackgroundRender: { new: () => instance } } })
  new vm.Script(backgroundBundle.outputFiles[0].text).runInContext(context)
  let background
  const app = renderer.createApp({ setup() { background = module.exports.useBackgroundRenderer(); return () => null } })
  app.mount(new HostNode('root'))
  t.after(() => app.unmount())
  const children: HostNode[] = []
  const container = markRaw({ appendChild: (node) => children.push(node) })
  await background.initializeBackground(container)
  assert.equal(background.isInitialized.value, true)
  albums.length = 0
  return { background, images, albums, themes, errors, clock, children, container,
    setAlbum: (callback) => { setAlbum = callback } }
}

test('背景等待解码才提交，配置刷新复用同一次封面加载', async (t) => {
  const f = await backgroundHarness(t)
  const pending = f.background.setCoverBackground('https://music.126.net/a.jpg')
  const config = f.background.updateConfig({ flowSpeed: 3 })
  assert.equal(f.images.length, 1)
  const image = f.images[0]
  assert.match(decodeURIComponent(image.src), /param=300y300/)
  const gate = deferred()
  image.decode = () => gate.promise
  const loading = image.onload()
  await flush()
  assert.equal(f.albums.length, 0)
  assert.equal(f.background.hasCover.value, false)
  gate.resolve()
  await loading
  await Promise.all([pending, config])
  assert.deepEqual(f.albums, [image])
  assert.equal(f.background.hasCover.value, true)
  assert.equal(f.clock.pending.size, 0)
})

test('背景旧图解码晚到不能覆盖新封面或取色', async (t) => {
  const f = await backgroundHarness(t)
  const first = f.background.setCoverBackground('https://image.example/a.jpg')
  const old = f.images[0]
  const gate = deferred()
  old.decode = () => gate.promise
  const loading = old.onload()
  const second = f.background.setCoverBackground('https://image.example/b.jpg')
  const latest = f.images[1]
  await latest.onload()
  await second
  gate.resolve()
  await loading
  await first
  assert.deepEqual(f.albums, [latest])
  assert.equal(f.themes.at(-1), latest.src)
})

test('渲染器内部异步提交串行执行，最终只保留最新封面', async (t) => {
  const f = await backgroundHarness(t)
  const gate = deferred()
  f.setAlbum(image => image.src.endsWith('/a.jpg') ? gate.promise : Promise.resolve())
  const first = f.background.setCoverBackground('https://image.example/a.jpg')
  await f.images[0].onload()
  await flush()
  const second = f.background.setCoverBackground('https://image.example/b.jpg')
  await f.images[1].onload()
  await flush()
  assert.equal(f.albums.length, 1)
  gate.resolve()
  await Promise.all([first, second])
  assert.equal(f.albums.at(-1), f.images[1])
  assert.equal(f.themes.at(-1), f.images[1].src)
})

test('背景失败显示回退，下一张封面成功后清除错误状态', async (t) => {
  const f = await backgroundHarness(t)
  const failed = f.background.setCoverBackground('https://image.example/broken.jpg')
  f.images[0].onerror()
  await failed
  assert.equal(f.background.hasRenderError.value, true)
  assert.equal(f.background.hasCover.value, false)
  assert.equal(f.errors.length, 1)
  const recovered = f.background.setCoverBackground('https://image.example/good.jpg')
  await f.images[1].onload()
  await recovered
  assert.equal(f.background.hasRenderError.value, false)
  assert.equal(f.background.hasCover.value, true)
})

test('关闭背景后取消取图，迟到结果不修改已销毁渲染器', async (t) => {
  const f = await backgroundHarness(t)
  const pending = f.background.setCoverBackground('https://image.example/a.jpg')
  const image = f.images[0]
  const gate = deferred()
  image.decode = () => gate.promise
  const loading = image.onload()
  f.background.dispose()
  gate.resolve()
  await loading
  await pending
  assert.equal(f.albums.length, 0)
  assert.equal(f.themes.at(-1), null)
  assert.equal(f.errors.length, 0)
  assert.equal(f.clock.pending.size, 0)
  assert.equal(f.background.isInitialized.value, false)
})

test('关闭后迟到的初始化不能挂载画布', async (t) => {
  const f = await backgroundHarness(t)
  f.background.dispose()
  f.children.length = 0
  const pending = f.background.initializeBackground(f.container)
  f.background.dispose()
  await pending
  assert.equal(f.children.length, 0)
  assert.equal(f.background.isInitialized.value, false)
})
