import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { transform } from 'esbuild'
import { createRenderer, h, nextTick, reactive, ref, watch } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import {
  extractNeteaseVoice,
  formatVoiceDuration,
  normalizeNeteaseComment,
  normalizeNeteaseCommentPage,
  normalizeNeteaseFloorReplies
} from '../../app/utils/neteaseComments.ts'
import type { CommentVoiceAudioLike, CommentVoicePlayerDeps } from '../../app/utils/commentVoicePlayer.ts'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)

// commentVoicePlayer.ts 引用了 Nuxt 别名 ~/composables/*，在原生 node:test 中经 esbuild + vm 隔离加载
const voicePlayerSource = readFileSync(resolve(root, 'app/utils/commentVoicePlayer.ts'), 'utf8')
const { code: voicePlayerCode } = await transform(voicePlayerSource, { format: 'cjs', loader: 'ts' })
const voicePlayerModule = {
  exports: {} as {
    createCommentVoicePlayer: (deps: CommentVoicePlayerDeps) => any
  }
}
new vm.Script(voicePlayerCode).runInContext(
  vm.createContext({
    module: voicePlayerModule,
    exports: voicePlayerModule.exports,
    require: (specifier: string) => {
      if (specifier === 'vue') return require('vue')
      if (specifier === '~/composables/useAudioPlayer') return { useAudioPlayer: () => ({}) }
      if (specifier === '~/composables/useAudioPlayerControl') {
        return { useAudioPlayerControl: () => ({}), volumePositionToGain: (v: number) => v }
      }
      return require(specifier)
    },
    AbortController
  })
)
const { createCommentVoicePlayer } = voicePlayerModule.exports

// ─── 1. 评论归一化行为测试 ─────────────────────────────────────

test('extractNeteaseVoice 支持三种音频判定、毫秒优先时长、安全协议与转写完成校验', () => {
  const voiceByType = extractNeteaseVoice({
    contentResource: { resourceType: 1014, url: 'http://cdn.example/voice.bin', duration: 12 },
    voiceDurationMillSecond: 12480,
    voiceExt: { asrText: ' 谢谢大家支持 ', asrFinished: true, tagDisplayText: '2.1万人听过' }
  })
  assert.deepEqual(voiceByType, {
    url: 'https://cdn.example/voice.bin',
    duration: 12480,
    transcript: '谢谢大家支持',
    tag: '2.1万人听过'
  })

  // 未完成的语音转写不输出，回退使用秒级 duration
  const voiceByExt = extractNeteaseVoice({
    contentResource: { url: '//cdn.example/a.mp3?token=1', duration: 8.4 },
    voiceExt: { asrText: '识别中', asrFinished: false }
  })
  assert.deepEqual(voiceByExt, {
    url: 'https://cdn.example/a.mp3?token=1',
    duration: 8400
  })

  // 非 http/https 协议直接拒绝
  assert.equal(
    extractNeteaseVoice({
      contentResource: { resourceType: 1014, url: 'javascript:alert(1)' }
    }),
    undefined
  )
})

test('normalizeNeteaseComment 提取主创说标识、去重标签、单图与内嵌楼中楼回复', () => {
  const normalized = normalizeNeteaseComment({
    commentId: 1001,
    threadId: 'R_SO_4_99',
    content: '',
    user: { userId: 7, nickname: '创作人', userType: 4 },
    ipLocation: { location: '上海' },
    tag: { extDatas: [{ text: '主创说', type: 4 }, { text: '乐评达人', type: 1 }, { text: '乐评达人', type: 1 }] },
    contentPicUrl: 'http://img.example/pic.jpg',
    contentResource: { resourceType: 1014, url: 'http://cdn.example/v.m4a', duration: 15 },
    showFloorComment: {
      replyCount: 5,
      showReplyCount: true,
      comments: [
        { commentId: 2001, content: '好听', user: { nickname: '听众甲' }, owner: true }
      ]
    }
  })

  assert.ok(normalized)
  assert.equal(normalized.isCreator, true)
  assert.deepEqual(normalized.badges, ['主创说', '乐评达人'])
  assert.deepEqual(normalized.images, ['https://img.example/pic.jpg'])
  assert.equal(normalized.voice?.url, 'https://cdn.example/v.m4a')
  assert.equal(normalized.replyTotal, 5)
  assert.equal(normalized.hasMoreReplies, true)
  assert.equal(normalized.replies?.length, 1)
  assert.equal(normalized.replies?.[0]?.isCreator, true)
  assert.equal(normalized.user.location, '上海')

  // commentLocationType === 1 && userType === 4 同样识别为主创
  const artistByRole = normalizeNeteaseComment({
    commentId: 1002,
    content: '感谢收听',
    commentLocationType: 1,
    user: { nickname: '歌手', userType: 4 }
  })
  assert.equal(artistByRole?.isCreator, true)
})

test('normalizeNeteaseCommentPage 排除跨歌曲推荐与完全空评论，保留纯语音评论', () => {
  const page = normalizeNeteaseCommentPage(
    {
      totalCount: 42,
      hasMore: true,
      cursor: '1700000000',
      comments: [
        {
          commentId: 1,
          threadId: 'R_SO_4_100',
          content: '',
          contentResource: { tag: '音频', url: 'https://cdn.example/v1.mp3', duration: 6 },
          user: { nickname: 'A' }
        },
        {
          commentId: 2,
          threadId: 'R_SO_4_999',
          content: '其他歌曲的推荐评论',
          user: { nickname: 'B' }
        },
        {
          commentId: 3,
          threadId: 'R_SO_4_100',
          content: '   ',
          user: { nickname: '空评论' }
        }
      ]
    },
    'R_SO_4_100'
  )

  assert.equal(page.total, 42)
  assert.equal(page.hasMore, true)
  assert.equal(page.nextCursor, '1700000000')
  assert.deepEqual(
    page.comments.map((c) => c.commentId),
    [1]
  )
})

test('normalizeNeteaseFloorReplies 与 formatVoiceDuration 正确处理边界值', () => {
  const floor = normalizeNeteaseFloorReplies({
    totalCount: 8,
    hasMore: true,
    time: 1700001234,
    comments: [{ commentId: 301, content: '楼中楼', user: { nickname: 'C' } }]
  })
  assert.equal(floor.total, 8)
  assert.equal(floor.hasMore, true)
  assert.equal(floor.nextCursor, '1700001234')
  assert.equal(floor.replies.length, 1)

  assert.equal(formatVoiceDuration(0), '0:00')
  assert.equal(formatVoiceDuration(400), '0:01')
  assert.equal(formatVoiceDuration(65000), '1:05')
})

// ─── 2. 评论语音互斥播放器行为测试 ──────────────────────────────

class FakeVoiceAudio implements CommentVoiceAudioLike {
  src = ''
  preload = ''
  volume = 1
  currentTime = 0
  duration = 10
  paused = true
  playCalls = 0
  pauseCalls = 0
  loadCalls = 0
  removedAttrs: string[] = []
  listeners = new Map<string, Set<(...args: any[]) => void>>()
  playImpl: () => Promise<void> = async () => {
    this.paused = false
  }

  play() {
    this.playCalls++
    return this.playImpl()
  }

  pause() {
    this.pauseCalls++
    this.paused = true
  }

  load() {
    this.loadCalls++
  }

  removeAttribute(name: string) {
    this.removedAttrs.push(name)
    if (name === 'src') this.src = ''
  }

  addEventListener(type: string, listener: (...args: any[]) => void, options?: { signal?: AbortSignal }) {
    if (options?.signal?.aborted) return
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
    options?.signal?.addEventListener('abort', () => set?.delete(listener), { once: true })
  }

  emit(type: string, payload?: any) {
    for (const fn of [...(this.listeners.get(type) || [])]) fn(payload)
  }
}

function voicePlayerHarness(initialMainPlaying = true) {
  const mainPlaying = ref(initialMainPlaying)
  const mainVolume = ref(0.5)
  const audios: FakeVoiceAudio[] = []
  let pauseMainCount = 0
  let resumeMainCount = 0
  let rafId = 0
  const rafs = new Map<number, () => void>()

  const player = createCommentVoicePlayer({
    createAudio: () => {
      const a = new FakeVoiceAudio()
      audios.push(a)
      return a
    },
    isMainPlaying: () => mainPlaying.value,
    pauseMain: () => {
      pauseMainCount++
      mainPlaying.value = false
    },
    resumeMain: () => {
      resumeMainCount++
      mainPlaying.value = true
    },
    getVolume: () => mainVolume.value,
    watchMainPlaying: (onChange) => watch(mainPlaying, (v) => onChange(v)),
    watchVolume: (onChange) => watch(mainVolume, (v) => onChange(v)),
    requestFrame: (cb) => {
      const id = ++rafId
      rafs.set(id, cb)
      return id
    },
    cancelFrame: (id) => {
      rafs.delete(id)
    }
  })

  return {
    player,
    audios,
    mainPlaying,
    mainVolume,
    rafs,
    get pauseMainCount() {
      return pauseMainCount
    },
    get resumeMainCount() {
      return resumeMainCount
    }
  }
}

test('语音播放暂停主播放器，切换另一条语音不提前恢复，播完后恢复主播放并释放资源', async () => {
  const env = voicePlayerHarness(true)
  await env.player.toggleVoice('v1', 'https://cdn.example/1.mp3', { duration: 10000 })

  assert.equal(env.pauseMainCount, 1)
  assert.equal(env.resumeMainCount, 0)
  assert.equal(env.player.activeVoiceId.value, 'v1')
  assert.equal(env.player.voicePlaying.value, true)
  assert.equal(env.audios[0].volume, 0.5)

  // 音量联动
  env.mainVolume.value = 0.25
  await nextTick()
  assert.equal(env.audios[0].volume, 0.25)

  // 切到第二条语音：旧音频应卸载释放，主播放器不中途恢复
  await env.player.toggleVoice('v2', 'https://cdn.example/2.mp3', { duration: 8000 })
  assert.equal(env.resumeMainCount, 0)
  assert.ok(env.audios[0].removedAttrs.includes('src'))
  assert.equal(env.audios[0].listeners.get('ended')?.size, 0)
  assert.equal(env.player.activeVoiceId.value, 'v2')

  // seek 夹紧在有效范围内
  env.player.seekVoice('v2', 4500)
  assert.equal(env.audios[1].currentTime, 4.5)
  assert.equal(env.player.voiceCurrentTimeMs.value, 4500)

  // 播完后停止并恢复主播放
  env.audios[1].emit('ended')
  assert.equal(env.player.activeVoiceId.value, null)
  assert.equal(env.player.voicePlaying.value, false)
  assert.equal(env.resumeMainCount, 1)
  assert.equal(env.rafs.size, 0)
})

test('语音播放期间主播放器恢复播放时自动暂停语音且不重复恢复主播放器', async () => {
  const env = voicePlayerHarness(true)
  await env.player.playVoice('v1', 'https://cdn.example/1.mp3', { duration: 10000 })
  assert.equal(env.player.voicePlaying.value, true)

  // 用户主动点亮主播放器
  env.mainPlaying.value = true
  await nextTick()

  assert.equal(env.player.voicePlaying.value, false)
  assert.equal(env.audios[0].paused, true)
  assert.equal(env.resumeMainCount, 0)
})

test('过时语音 play 失败或延迟完成不会污染新语音状态，当前语音错误触发回调并恢复主播放', async () => {
  const env = voicePlayerHarness(true)
  let rejectFirst!: (err: Error) => void
  const errors: string[] = []

  const firstPlay = env.player.playVoice('v1', 'https://cdn.example/1.mp3', {
    onError: () => errors.push('v1')
  })
  // 在第一条尚未开始前注入挂起 promise
  env.audios[0].playImpl = () => new Promise<void>((_, reject) => { rejectFirst = reject })
  await firstPlay

  // 启动新的挂起语音播放场景
  const env2 = voicePlayerHarness(true)
  const originalCreate = env2.audios
  let rejectPending!: (err: Error) => void
  const player2 = createCommentVoicePlayer({
    createAudio: () => {
      const a = new FakeVoiceAudio()
      if (originalCreate.length === 0) {
        a.playImpl = () => new Promise<void>((_, reject) => { rejectPending = reject })
      }
      originalCreate.push(a)
      return a
    },
    isMainPlaying: () => env2.mainPlaying.value,
    pauseMain: () => { env2.mainPlaying.value = false },
    resumeMain: () => { env2.mainPlaying.value = true },
    getVolume: () => 1,
    watchMainPlaying: () => () => {},
    watchVolume: () => () => {},
    requestFrame: () => 1,
    cancelFrame: () => {}
  })

  const p1 = player2.playVoice('old', 'https://cdn.example/old.mp3', {
    onError: () => errors.push('old')
  })
  const p2 = player2.playVoice('new', 'https://cdn.example/new.mp3', {
    onError: () => errors.push('new')
  })
  rejectPending(new Error('stale abort'))
  await Promise.all([p1, p2])

  assert.equal(player2.activeVoiceId.value, 'new')
  assert.equal(player2.voicePlaying.value, true)
  assert.deepEqual(errors, [])

  // 当前播放语音触发 error 事件时回调 onError 并恢复主播放
  originalCreate[1].emit('error', new Error('decode failed'))
  assert.deepEqual(errors, ['new'])
  assert.equal(player2.activeVoiceId.value, null)
  assert.equal(env2.mainPlaying.value, true)
})

// ─── 3. SongComments.vue 组件编译与交互回归测试 ──────────────────

const commentsSfcPath = resolve(root, 'app/components/UI/SongComments.vue')
const commentsDescriptor = parse(readFileSync(commentsSfcPath, 'utf8')).descriptor
const compiledComments = compileScript(commentsDescriptor, {
  id: 'song-comments-test',
  inlineTemplate: true
})
const { code: commentsCode } = await transform(compiledComments.content, {
  format: 'cjs',
  loader: 'js'
})

class TextHostNode {
  type: string
  text = ''
  props: Record<string, any> = {}
  childNodes: TextHostNode[] = []
  parent: TextHostNode | null = null

  constructor(type: string, text = '') {
    this.type = type
    this.text = text
  }
}

const teleportBody = new TextHostNode('body')

const sfcRenderer = createRenderer<TextHostNode, TextHostNode>({
  createElement: (type) => new TextHostNode(type),
  createText: (text) => new TextHostNode('text', text),
  createComment: () => new TextHostNode('comment'),
  setText(node, text) {
    node.text = text
  },
  setElementText(node, text) {
    node.childNodes = [new TextHostNode('text', text)]
  },
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.childNodes[node.parent.childNodes.indexOf(node) + 1] || null,
  querySelector: () => teleportBody,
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

function collectText(node: TextHostNode): string {
  if (node.type === 'text') return node.text
  return node.childNodes.map(collectText).join('')
}

function findAll(node: TextHostNode, predicate: (n: TextHostNode) => boolean): TextHostNode[] {
  const out: TextHostNode[] = []
  if (predicate(node)) out.push(node)
  for (const child of node.childNodes) out.push(...findAll(child, predicate))
  return out
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await nextTick()
}

function mountSongComments(
  t: test.TestContext,
  fetchNeteaseMock: (endpoint: string, params: Record<string, any>) => Promise<any>,
  initialProps: Record<string, any> = {}
) {
  const props = reactive({
    song: { musicPlatform: 'netease', musicId: '12345' },
    visible: true,
    panelActive: true,
    ...initialProps
  })

  const stopVoiceCalls: boolean[] = []
  const toggleVoiceCalls: Array<{ id: string; url: string }> = []
  const mockVoicePlayer = {
    activeVoiceId: ref<string | null>(null),
    voicePlaying: ref(false),
    voiceCurrentTimeMs: ref(0),
    voiceDurationMs: ref(0),
    playVoice: async () => {},
    pauseVoice: () => {},
    stopVoice: (resumeMain = true) => {
      stopVoiceCalls.push(resumeMain)
    },
    toggleVoice: async (id: string, url: string) => {
      toggleVoiceCalls.push({ id, url })
      mockVoicePlayer.activeVoiceId.value = id
      mockVoicePlayer.voicePlaying.value = true
    },
    seekVoice: () => {}
  }

  const StubIcon = { name: 'Icon', props: ['name', 'size'], setup: () => () => h('span') }
  const StubSpinner = { name: 'AppSpinner', props: ['size'], setup: () => () => h('span') }

  const customRequire = (specifier: string) => {
    if (specifier === 'vue') return require('vue')
    if (specifier === '~/components/UI/Icon.vue') return { __esModule: true, default: StubIcon }
    if (specifier === '~/components/UI/Common/AppSpinner.vue') {
      return { __esModule: true, default: StubSpinner }
    }
    if (specifier === '~/utils/neteaseApi') return { fetchNetease: fetchNeteaseMock }
    if (specifier === '~/utils/neteaseComments') {
      return {
        formatVoiceDuration,
        normalizeNeteaseComment,
        normalizeNeteaseCommentPage,
        normalizeNeteaseFloorReplies
      }
    }
    if (specifier === '~/utils/commentVoicePlayer') {
      return { useCommentVoicePlayer: () => mockVoicePlayer }
    }
    if (specifier === '~/utils/url') {
      return { convertToHttps: (u: string) => u, getNeteaseCookie: () => '' }
    }
    if (specifier === '~/utils/locale') {
      return {
        useLocale: () => ({
          ui: ref({
            songComments: {
              eyebrow: '网易云评论',
              title: '听友评论',
              hotSort: '热门评论',
              latest: '最新评论',
              creatorBadge: '主创说',
              voiceComment: '语音评论',
              playVoice: '播放语音',
              pauseVoice: '暂停语音',
              voicePlayFailed: '语音评论播放失败',
              showMoreReplies: '展开更多回复',
              loadMoreReplies: '加载更多回复',
              loadingReplies: '加载回复中...',
              repliesLoadFailed: '加载回复失败',
              hideReplies: '收起回复',
              showTranscript: '展开转写',
              hideTranscript: '收起转写',
              commentsCount: (c: string) => `${c} 条评论`,
              minutesAgo: (m: number) => `${m} 分钟前`,
              hoursAgo: (h: number) => `${h} 小时前`,
              tenThousand: '万',
              justNow: '刚刚',
              dateLocale: 'zh-CN',
              loadFailed: '评论加载失败'
            }
          })
        })
      }
    }
    if (specifier === '~/composables/useLocaleText') {
      return { useServerErrors: () => ({ localize: (_err: unknown, fallback: string) => fallback }) }
    }
    return require(specifier)
  }

  const formatLocaleValue = (fn: any, ...args: any[]) => (typeof fn === 'function' ? fn(...args) : '')
  const module = { exports: {} as any }
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: customRequire,
    useSafeLocale: (obj: any) => obj,
    formatLocaleValue,
    getSyncedDate: () => new Date(1700000000000)
  })
  new vm.Script(commentsCode).runInContext(context)

  const rootNode = new TextHostNode('root')
  const app = sfcRenderer.createApp({
    setup: () => () => h(module.exports.default, props)
  })
  app.config.globalProperties.formatLocaleValue = formatLocaleValue
  app.mount(rootNode)
  t.after(() => {
    app.unmount()
  })

  return { props, rootNode, stopVoiceCalls, toggleVoiceCalls }
}

test('SongComments 优先调用 /comment/new 渲染主创说与语音评论，并按需拉取 /comment/floor 楼中楼', async (t) => {
  const calls: Array<{ endpoint: string; params: Record<string, any> }> = []
  const env = mountSongComments(t, async (endpoint, params) => {
    calls.push({ endpoint, params })
    if (endpoint === '/comment/new') {
      return {
        code: 200,
        body: {
          totalCount: 12,
          hasMore: true,
          cursor: 'next-1',
          comments: [
            {
              commentId: 501,
              threadId: 'R_SO_4_12345',
              content: '',
              time: 1699999990000,
              likedCount: 88,
              user: { nickname: '原作者', userType: 4 },
              tag: { extDatas: [{ text: '主创说', type: 4 }, { text: '官方认证', type: 1 }] },
              contentResource: {
                resourceType: 1014,
                url: 'http://cdn.example/creator.mp3',
                duration: 15
              },
              voiceExt: { asrText: '这首歌写于冬天', asrFinished: true, tagDisplayText: '1万人听过' },
              showFloorComment: {
                replyCount: 3,
                showReplyCount: true,
                comments: [{ commentId: 601, content: '沙发', user: { nickname: '粉丝1' } }]
              }
            }
          ]
        }
      }
    }
    if (endpoint === '/comment/floor') {
      return {
        code: 200,
        body: {
          totalCount: 3,
          hasMore: false,
          time: 0,
          comments: [
            { commentId: 601, content: '沙发', user: { nickname: '粉丝1' } },
            { commentId: 602, content: '二楼回复', user: { nickname: '粉丝2' } }
          ]
        }
      }
    }
    return { code: 500 }
  })

  await flush()
  assert.equal(calls[0].endpoint, '/comment/new')
  assert.equal(calls[0].params.type, 0)
  assert.equal(calls[0].params.sortType, 99)

  // 主创说徽章只展示一次，官方认证标签一并展示
  const badges = findAll(
    env.rootNode,
    (n) => typeof n.props.class === 'string' && n.props.class.includes('comment-badge')
  ).map((n) => collectText(n).trim())
  assert.deepEqual(badges, ['主创说', '官方认证'])

  // 语音转写与播放按钮渲染且可触发播放
  const fullText = collectText(env.rootNode)
  assert.ok(fullText.includes('这首歌写于冬天'))
  assert.ok(fullText.includes('1万人听过'))

  const voiceBtn = findAll(
    env.rootNode,
    (n) => n.type === 'button' && String(n.props.class || '').includes('voice-toggle')
  )[0]
  assert.ok(voiceBtn)
  voiceBtn.props.onClick()
  assert.equal(env.toggleVoiceCalls.length, 1)
  assert.equal(env.toggleVoiceCalls[0].url, 'https://cdn.example/creator.mp3')

  // 点击展开更多回复触发 /comment/floor 并合并去重显示二楼回复
  const expandBtn = findAll(
    env.rootNode,
    (n) => n.type === 'button' && String(n.props.class || '').includes('replies-toggle')
  )[0]
  assert.ok(expandBtn)
  expandBtn.props.onClick()
  await flush()

  assert.ok(calls.some((c) => c.endpoint === '/comment/floor' && c.params.parentCommentId === '501'))
  assert.ok(collectText(env.rootNode).includes('二楼回复'))

  // 切离评论面板恢复主播放，切歌不强制恢复主播放
  env.stopVoiceCalls.length = 0
  env.props.panelActive = false
  await flush()
  assert.deepEqual(env.stopVoiceCalls, [true])

  env.stopVoiceCalls.length = 0
  env.props.song = { musicPlatform: 'netease', musicId: '99999' }
  await flush()
  assert.equal(env.stopVoiceCalls[0], false)
})

test('SongComments 在 /comment/new 首屏失败时自动降级到 /comment/music', async (t) => {
  const endpoints: string[] = []
  const env = mountSongComments(t, async (endpoint) => {
    endpoints.push(endpoint)
    if (endpoint === '/comment/new') {
      throw new Error('v2 unavailable')
    }
    return {
      code: 200,
      body: {
        total: 1,
        more: false,
        hotComments: [{ commentId: 701, content: '兜底热评', user: { nickname: '老听众' } }],
        comments: []
      }
    }
  })

  await flush()
  assert.deepEqual(endpoints, ['/comment/new', '/comment/music'])
  assert.ok(collectText(env.rootNode).includes('兜底热评'))
})
