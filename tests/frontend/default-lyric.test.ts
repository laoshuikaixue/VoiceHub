import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { transform } from 'esbuild'
import { createRenderer, h, nextTick, reactive, ref } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)
const lyricFile = 'app/components/Player/PlayerLyric/DefaultLyric.vue'
const descriptor = parse(readFileSync(resolve(root, lyricFile), 'utf8')).descriptor
const compiled = compileScript(descriptor, { id: 'default-lyric-test', inlineTemplate: true })
const { code: lyricCode } = await transform(compiled.content, { format: 'cjs', loader: 'ts' })
const flush = async () => {
  for (let i = 0; i < 8; i++) await nextTick()
}

class MockStyle {
  values = new Map<string, string>()
  setCount = new Map<string, number>()

  setProperty(key: string, value: string) {
    this.values.set(key, value)
    this.setCount.set(key, (this.setCount.get(key) || 0) + 1)
  }

  removeProperty(key: string) {
    this.values.delete(key)
  }

  getPropertyValue(key: string) {
    return this.values.get(key) || ''
  }
}

class HostNode {
  type: string
  props: Record<string, any> = {}
  childNodes: HostNode[] = []
  parent: HostNode | null = null
  style = new MockStyle()
  scrollTop = 0
  clientHeight = 400
  scrollHeight = 1200
  offsetTop = 100
  offsetHeight = 40

  constructor(type: string) {
    this.type = type
  }

  get children(): HostNode[] {
    return this.childNodes.filter((child) => child.type !== 'text' && child.type !== 'comment')
  }
}

const renderer = createRenderer<HostNode, HostNode>({
  createElement: (type) => new HostNode(type),
  createText: () => new HostNode('text'),
  createComment: () => new HostNode('comment'),
  setText() {},
  setElementText() {},
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.childNodes[node.parent.childNodes.indexOf(node) + 1] || null,
  patchProp: (node, key, _old, value) => {
    node.props[key] = value
  },
  insert(node, parent, anchor) {
    if (node.parent) node.parent.childNodes.splice(node.parent.childNodes.indexOf(node), 1)
    node.parent = parent
    const index = anchor ? parent.childNodes.indexOf(anchor) : -1
    if (index < 0) parent.childNodes.push(node)
    else parent.childNodes.splice(index, 0, node)
  },
  remove(node) {
    if (node.parent) node.parent.childNodes.splice(node.parent.childNodes.indexOf(node), 1)
    node.parent = null
  }
})

function findById(node: HostNode, id: string): HostNode | null {
  if (node.props.id === id) return node
  for (const child of node.children) {
    const found = findById(child, id)
    if (found) return found
  }
  return null
}

function findWordNodes(lineNode: HostNode | null): HostNode[] {
  if (!lineNode) return []
  const result: HostNode[] = []
  const visit = (node: HostNode) => {
    const cls = node.props.class
    const isWordContainer =
      (typeof cls === 'string' && cls.includes('content-text')) ||
      (cls && typeof cls === 'object' && cls['content-text'])
    if (isWordContainer) result.push(node)
    for (const child of node.children) visit(child)
  }
  visit(lineNode)
  return result
}

function sampleLyrics() {
  return [
    {
      startTime: 1000,
      endTime: 3000,
      translatedLyric: '',
      romanLyric: '',
      isBG: false,
      isDuet: false,
      words: [
        { word: '你', startTime: 1000, endTime: 2000 },
        { word: '好', startTime: 2000, endTime: 3000 }
      ]
    },
    {
      startTime: 3000,
      endTime: 5000,
      translatedLyric: '',
      romanLyric: '',
      isBG: false,
      isDuet: false,
      words: [
        { word: '世', startTime: 3000, endTime: 4000 },
        { word: '界', startTime: 4000, endTime: 5000 }
      ]
    }
  ]
}

function mountDefaultLyric(t: test.TestContext, options: { playing?: boolean; currentTime?: number } = {}) {
  const props = reactive({ currentTime: options.currentTime ?? 1.0 })
  const playing = ref(options.playing ?? true)
  const lyrics = ref(sampleLyrics())
  const loading = ref(false)
  const lyricFormat = ref('word-by-word')
  const showYrc = ref(true)
  const countDownShow = ref(false)
  const audioEl = ref<any>({ currentTime: props.currentTime, paused: !playing.value })
  const isDragging = ref(false)
  const isLoadingNewSong = ref(false)
  const seekCalls: number[] = []

  let nowValue = 1000
  let rafId = 0
  const rafQueue = new Map<number, (time: number) => void>()
  const visibilityListeners = new Set<() => void>()
  const rootNode = new HostNode('root')

  const doc = {
    visibilityState: 'visible',
    addEventListener(type: string, fn: () => void) {
      if (type === 'visibilitychange') visibilityListeners.add(fn)
    },
    removeEventListener(type: string, fn: () => void) {
      if (type === 'visibilitychange') visibilityListeners.delete(fn)
    },
    getElementById(id: string) {
      return findById(rootNode, id)
    }
  }

  const customRequire = (specifier: string) => {
    if (specifier === 'vue') return require('vue')
    if (specifier === '~/composables/useLyricManager') {
      return {
        useLyricManager: () => ({ lyrics, loading, lyricFormat })
      }
    }
    if (specifier === '~/composables/useLyricSettings') {
      return {
        useLyricSettings: () => ({
          showYrc,
          countDownShow,
          showTranslation: ref(false),
          showRoma: ref(false),
          swapTranRoma: ref(false),
          lyricsBlur: ref(false),
          lyricsScrollOffset: ref(0.5),
          lyricOffset: ref(0),
          lyricFontSize: ref(32),
          lyricFontSizeMode: ref('fixed'),
          lyricTranFontSize: ref(20),
          lyricRomaFontSize: ref(16),
          lyricFontWeight: ref(700),
          lyricHorizontalOffset: ref(10),
          lyricAlignRight: ref(false),
          LyricFont: ref('follow')
        })
      }
    }
    if (specifier === '~/composables/useAudioPlayer') {
      return {
        useAudioPlayer: () => ({
          getPlayingStatus: () => playing
        })
      }
    }
    if (specifier === '~/composables/useAudioPlayerControl') {
      return {
        useAudioPlayerControl: () => ({
          audioPlayer: audioEl,
          isDragging,
          isLoadingNewSong,
          seekAndPlay: (sec: number) => seekCalls.push(sec)
        })
      }
    }
    if (specifier === '~/utils/lyric/lyricLanguage') {
      return {
        detectLyricLanguages: (list: unknown[]) => list.map(() => 'zh-CN')
      }
    }
    if (specifier === '~/utils/locale') {
      return {
        useLocale: () => ({
          ui: ref({ lyrics: { loading: '加载中', empty: '暂无歌词' } })
        })
      }
    }
    return require(specifier)
  }

  const module = { exports: {} as any }
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: customRequire,
    document: doc,
    performance: { now: () => nowValue },
    requestAnimationFrame: (cb: (time: number) => void) => {
      const id = ++rafId
      rafQueue.set(id, cb)
      return id
    },
    cancelAnimationFrame: (id: number) => {
      rafQueue.delete(id)
    },
    setTimeout,
    clearTimeout
  })
  new vm.Script(lyricCode).runInContext(context)

  const app = renderer.createApp({
    setup: () => () => h(module.exports.default, props)
  })
  app.mount(rootNode)
  let mounted = true
  t.after(() => {
    if (mounted) app.unmount()
  })

  return {
    props,
    playing,
    lyrics,
    showYrc,
    audioEl,
    isDragging,
    isLoadingNewSong,
    seekCalls,
    doc,
    rootNode,
    rafQueue,
    visibilityListeners,
    setNow(ms: number) {
      nowValue = ms
    },
    stepFrame(deltaMs = 16) {
      nowValue += deltaMs
      const entries = [...rafQueue.entries()]
      rafQueue.clear()
      for (const [, cb] of entries) cb(nowValue)
    },
    setVisibility(state: 'visible' | 'hidden') {
      doc.visibilityState = state
      for (const fn of [...visibilityListeners]) fn()
    },
    unmount() {
      mounted = false
      app.unmount()
    }
  }
}

test('播放中通过 rAF 直读 audio.currentTime 逐帧推进逐字高亮且仅增量写入变更属性', async (t) => {
  const env = mountDefaultLyric(t, { playing: true, currentTime: 1.0 })
  await flush()

  const line0Words = findWordNodes(findById(env.rootNode, 'lrc-0'))
  assert.equal(line0Words.length, 2)
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '100%')
  assert.ok(env.rafQueue.size > 0, '播放态应已启动 rAF 帧循环')

  // props.currentTime 仍停留在 1.0（模拟两次 timeupdate 之间），仅音频实时时间推进到 1.25s
  env.audioEl.value.currentTime = 1.25
  env.stepFrame(16)
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '75%')
  assert.equal(line0Words[1].style.getPropertyValue('--yrc-mask-x'), '100%')

  // 下一帧音频停留在 1.25s 时不重复写入相同的 --yrc-mask-x
  const maskWriteCountBefore = line0Words[0].style.setCount.get('--yrc-mask-x') || 0
  env.stepFrame(16)
  assert.equal(line0Words[0].style.setCount.get('--yrc-mask-x'), maskWriteCountBefore)

  // 继续平滑推进到 1.5s
  env.audioEl.value.currentTime = 1.5
  env.stepFrame(16)
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '50%')
})

test('换行首帧同步进入旧行淡出且不清空样式，250ms 淡出结束后自动清理内联变量', async (t) => {
  const env = mountDefaultLyric(t, { playing: true, currentTime: 2.9 })
  env.audioEl.value.currentTime = 2.9
  await flush()

  const line0Words = findWordNodes(findById(env.rootNode, 'lrc-0'))
  const line1Words = findWordNodes(findById(env.rootNode, 'lrc-1'))

  // 进入第 1 行瞬间（3.1s）
  env.audioEl.value.currentTime = 3.1
  env.stepFrame(16)
  assert.equal(line0Words[1].style.getPropertyValue('--yrc-opacity'), '1', '换行首帧旧行应保留淡出样式')
  assert.equal(line0Words[1].style.getPropertyValue('--yrc-bright-alpha'), '1')
  assert.equal(line1Words[0].style.getPropertyValue('--yrc-mask-x'), '90%')

  // 淡出过半（+125ms）
  env.audioEl.value.currentTime = 3.225
  env.stepFrame(125)
  const midAlpha = Number(line0Words[1].style.getPropertyValue('--yrc-bright-alpha'))
  assert.ok(midAlpha > 0.3 && midAlpha < 1, `期望半程淡出透明度介于 0.3 和 1，实际为 ${midAlpha}`)

  // 超过 250ms 后淡出完成并彻底清理旧行内联样式
  env.audioEl.value.currentTime = 3.4
  env.stepFrame(150)
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '')
  assert.equal(line0Words[1].style.getPropertyValue('--yrc-opacity'), '')
})

test('暂停后停止 rAF 帧循环，暂停态 seek 立即对齐到 props.currentTime', async (t) => {
  const env = mountDefaultLyric(t, { playing: true, currentTime: 1.5 })
  env.audioEl.value.currentTime = 1.5
  await flush()
  assert.ok(env.rafQueue.size > 0)

  env.playing.value = false
  env.audioEl.value.paused = true
  await flush()
  assert.equal(env.rafQueue.size, 0, '暂停后应取消全部待执行 rAF')

  // 暂停状态下用户跳转到第 1 行 3.5s
  env.props.currentTime = 3.5
  await flush()

  const line0Words = findWordNodes(findById(env.rootNode, 'lrc-0'))
  const line1Words = findWordNodes(findById(env.rootNode, 'lrc-1'))
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '', '旧行样式应被清理')
  assert.equal(line1Words[0].style.getPropertyValue('--yrc-mask-x'), '50%')
})

test('进度条拖拽期间回退使用 props.currentTime，不被旧 audio.currentTime 覆盖', async (t) => {
  const env = mountDefaultLyric(t, { playing: true, currentTime: 1.2 })
  env.audioEl.value.currentTime = 1.2
  await flush()

  env.isDragging.value = true
  env.props.currentTime = 3.5
  await flush()
  env.stepFrame(16)

  const line1Words = findWordNodes(findById(env.rootNode, 'lrc-1'))
  assert.equal(line1Words[0].style.getPropertyValue('--yrc-mask-x'), '50%')
})

test('页面隐藏时停止帧循环，恢复可见后重启；卸载清理帧循环与可见性监听', async (t) => {
  const env = mountDefaultLyric(t, { playing: true, currentTime: 1.0 })
  await flush()
  assert.ok(env.rafQueue.size > 0)
  assert.equal(env.visibilityListeners.size, 1)

  env.setVisibility('hidden')
  await flush()
  assert.equal(env.rafQueue.size, 0, '标签页隐藏后应停止 rAF')

  env.audioEl.value.currentTime = 1.75
  env.setVisibility('visible')
  await flush()
  assert.ok(env.rafQueue.size > 0, '标签页恢复可见后应重启 rAF')

  const line0Words = findWordNodes(findById(env.rootNode, 'lrc-0'))
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '25%')

  env.unmount()
  assert.equal(env.rafQueue.size, 0, '卸载后不应残留 rAF')
  assert.equal(env.visibilityListeners.size, 0, '卸载后应移除 visibilitychange 监听')
})

test('关闭逐字开关后立即清除已写入的内联 --yrc-* 样式', async (t) => {
  const env = mountDefaultLyric(t, { playing: true, currentTime: 1.5 })
  env.audioEl.value.currentTime = 1.5
  await flush()

  const line0Words = findWordNodes(findById(env.rootNode, 'lrc-0'))
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '50%')

  env.showYrc.value = false
  await flush()
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-mask-x'), '')
  assert.equal(line0Words[0].style.getPropertyValue('--yrc-opacity'), '')
})
