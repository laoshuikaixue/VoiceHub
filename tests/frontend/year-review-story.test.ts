import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { transform } from 'esbuild'
import { compileScript, parse } from 'vue/compiler-sfc'
import * as Vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import {
  getYearReviewChapters,
  clampYearReviewIndex,
  getYearReviewCoverSources
} from '../../app/utils/year-review.ts'
import { convertToHttps, getCoverLargeUrl } from '../../app/utils/url.ts'
import * as zh from '../../app/utils/locale/zh-CN.ts'
import * as en from '../../app/utils/locale/en-US.ts'

const root = resolve(import.meta.dirname, '../..')
const files = [
  'app/components/year-review/YearReviewStory.vue',
  'app/components/year-review/ShareCard.vue',
  'app/components/UI/AudioPlayer/PlayerCover.vue',
  'app/pages/year-review.vue'
]
const codes = new Map<string, string>()
for (const file of files) {
  const { descriptor } = parse(readFileSync(resolve(root, file), 'utf8'))
  const script = compileScript(descriptor, { id: file, inlineTemplate: true })
  codes.set(file, (await transform(script.content, { format: 'cjs', loader: 'js' })).code)
}
const sample = {
  year: 2026,
  asOf: '2026/12/19 8:00',
  totalRequests: 5,
  totalVotes: 7,
  playedRequests: 2,
  playedRate: 40,
  activeDays: 4,
  longestStreak: 3,
  receivedVotes: 15,
  topArtist: '年度歌手',
  artistCount: 2,
  firstSong: {
    id: 1,
    title: '第一首歌',
    artist: '年度歌手',
    requestedAt: '2026/1/1 0:00',
    cover: null
  },
  lastSong: {
    id: 2,
    title: '最近一首歌',
    artist: '另一位歌手',
    requestedAt: '2026/12/18 18:00',
    cover: null
  },
  months: Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    requests: index === 3 ? 5 : 0,
    votes: index === 4 ? 7 : 0
  })),
  activeMonth: 4,
  topPeriod: 'evening',
  periods: [{ key: 'evening', startHour: 18, endHour: 24, count: 5 }],
  popularSongs: [{ id: 1, title: '第一首歌', artist: '年度歌手', voteCount: 15, cover: null }],
  topArtists: [
    { name: '年度歌手', count: 3 },
    { name: '另一位歌手', count: 2 }
  ],
  platformDistribution: [{ platform: 'netease', count: 5, percentage: 100 }],
  collaborationCount: 2,
  replayRequestCount: 3,
  fulfilledReplayCount: 1,
  knownDurationCount: 3,
  totalDurationSeconds: 600,
  semesterDistribution: [{ name: '春季学期', count: 5 }],
  submissionNote: 'PRIVATE_NOTE',
  username: 'PRIVATE_ACCOUNT',
  voters: ['PRIVATE_VOTER']
}
function component(
  file: string,
  dictionary: typeof zh.yearReview,
  siteTitle = Vue.ref('校园之声'),
  reportData = sample
) {
  const module = { exports: {} as any }
  const context = vm.createContext({
    module,
    exports: module.exports,
    clearTimeout,
    useFetch: async () => ({
      data: Vue.ref({ data: reportData }),
      pending: Vue.ref(false),
      error: Vue.ref(null),
      refresh() {}
    }),
    require(name: string) {
      if (name === 'vue') return Vue
      if (name.endsWith('useLocale') || name.endsWith('/locale'))
        return {
          useLocale: () => ({
            yearReview: Vue.ref(dictionary),
            currentLocale: Vue.ref(dictionary === zh.yearReview ? 'zh-CN' : 'en-US')
          })
        }
      if (name.endsWith('/url')) return { convertToHttps, getCoverLargeUrl }
      if (name.endsWith('useSiteConfig'))
        return { useSiteConfig: () => ({ siteTitle, initSiteConfig: async () => {} }) }
      if (name.endsWith('useLocaleText'))
        return { useServerErrors: () => ({ localize: (_: unknown, fallback: string) => fallback }) }
      if (name.endsWith('/year-review'))
        return { getYearReviewChapters, clampYearReviewIndex, getYearReviewCoverSources }
      if (name.endsWith('.css')) return {}
      if (name.endsWith('ShareCard.vue'))
        return { __esModule: true, default: component(files[1], dictionary, siteTitle, reportData) }
      if (name.endsWith('PlayerCover.vue'))
        return { __esModule: true, default: component(files[2], dictionary, siteTitle, reportData) }
      if (name.endsWith('YearReviewStory.vue'))
        return { __esModule: true, default: component(files[0], dictionary, siteTitle, reportData) }
      if (name.endsWith('Icon.vue') || name.endsWith('AppSpinner.vue'))
        return { __esModule: true, default: { render: () => Vue.h('span') } }
      throw new Error(`未隔离依赖：${name}`)
    }
  })
  new vm.Script(codes.get(file)!).runInContext(context)
  return module.exports.default
}

test('内容完整时生成八个章节，空维度、仅投票与仅合作用户不虚构章节', () => {
  assert.deepEqual(getYearReviewChapters(sample), [
    'intro',
    'first',
    'rhythm',
    'popular',
    'taste',
    'community',
    'duration',
    'outro'
  ])
  assert.deepEqual(getYearReviewChapters({ totalVotes: 1 }), ['intro', 'rhythm', 'outro'])
  assert.deepEqual(getYearReviewChapters({ collaborationCount: 1 }), [
    'intro',
    'community',
    'outro'
  ])
  assert.deepEqual(getYearReviewChapters({ platformDistribution: [1] }), [
    'intro',
    'taste',
    'outro'
  ])
  assert.deepEqual(getYearReviewChapters(null), [])
  assert.equal(clampYearReviewIndex(7, 3), 2)
  assert.equal(clampYearReviewIndex(-1, 8), 0)
  assert.equal(clampYearReviewIndex(1.5, 8), 0)
})

test('封面预加载只包含会展示的两处图片，同址去重并保留原图回退', () => {
  const cover = 'http://y.gtimg.cn/music/photo_new/T002R1000x1000M000album.jpg'
  const sources = getYearReviewCoverSources({
    firstSong: { cover },
    popularSongs: [{ cover }, { cover: 'https://unused.example/image.jpg' }]
  })
  assert.deepEqual(sources, [{ src: getCoverLargeUrl(cover), fallbackSrc: convertToHttps(cover) }])
  assert.equal(
    getYearReviewCoverSources({
      firstSong: { cover },
      popularSongs: [{ cover: 'https://other.example/cover.jpg' }]
    }).length,
    2
  )
  assert.deepEqual(getYearReviewCoverSources({ firstSong: { cover: null }, popularSongs: [] }), [])
})

test('报告页和最后一页总结卡使用站点名称，数据到达时已渲染封面预加载器', async () => {
  const siteTitle = Vue.ref('学校广播站')
  const reportData = {
    ...sample,
    firstSong: { ...sample.firstSong, cover: 'https://image.example/first.jpg' },
    popularSongs: [{ ...sample.popularSongs[0], cover: 'https://image.example/popular.jpg' }]
  }
  const reader = component(files[3], zh.yearReview, siteTitle, reportData)
  const app = Vue.createSSRApp(reader)
  for (const name of ['Head', 'Title'])
    app.component(name, {
      setup: (_: unknown, ctx: any) => () => Vue.h('div', ctx.slots.default?.())
    })
  app.component('NuxtLink', {
    props: ['to'],
    setup: (props: any, ctx: any) => () => Vue.h('a', { href: props.to }, ctx.slots.default?.())
  })
  const html = await renderToString(app)
  assert.ok(html.includes('学校广播站'))
  const preload = html.match(
    /<div class="yr-cover-preload"[^>]*>([\s\S]*?)<\/div><div class="yr-reader-viewport"/
  )
  assert.equal((preload?.[1].match(/class="decoded-cover"/g) || []).length, 2)
  const card = component(files[1], zh.yearReview, siteTitle)
  let cardHtml = await renderToString(Vue.createSSRApp(card, { data: sample }))
  assert.ok(cardHtml.includes('学校广播站'))
  assert.ok(!cardHtml.includes('VoiceHub'))
  siteTitle.value = '新的站点名称'
  cardHtml = await renderToString(Vue.createSSRApp(card, { data: sample }))
  assert.ok(cardHtml.includes('新的站点名称'))
})

test('八个章节执行真实模板渲染，双语统计文案一致且不包含账号、投票者或留言', async () => {
  for (const dictionary of [zh.yearReview, en.yearReview]) {
    const story = component(files[0], dictionary)
    for (const chapter of getYearReviewChapters(sample)) {
      const html = await renderToString(Vue.createSSRApp(story, { data: sample, chapter }))
      assert.ok(html.includes(`yr-story-${chapter}`), chapter)
      assert.ok(!html.includes('PRIVATE_'), chapter)
      assert.ok(!html.includes('undefined'), chapter)
      if (chapter === 'intro') {
        const label = html.match(/<div class="yr-record-label"[^>]*>([\s\S]*?)<\/div>/)?.[1]
        assert.ok(label?.includes('yr-record-hole'))
        assert.equal(label?.replace(/<[^>]*>/g, '').trim(), '')
      }
      if (chapter === 'first') {
        assert.ok(html.includes('2026/1/1 0:00'))
        assert.ok(html.includes('最近一首歌'))
        assert.ok(html.includes('春季学期'))
      }
      if (chapter === 'rhythm') assert.equal((html.match(/aria-pressed=/g) || []).length, 12)
      if (chapter === 'duration') assert.ok(html.includes(dictionary.durationSummary(3, 5)))
      if (chapter === 'outro') assert.ok(html.includes(dictionary.saveCard))
    }
  }
  assert.deepEqual(Object.keys(zh.yearReview).sort(), Object.keys(en.yearReview).sort())
})

const page = parse(readFileSync(resolve(root, 'app/pages/year-review.vue'), 'utf8')).descriptor
const ast = compileScript(page, { id: 'year-review-page' }).scriptSetupAst!
async function expressions(names: string[], globals: Record<string, unknown>) {
  const declarations = ast.flatMap((node: any) => node.declarations || [])
  const context = vm.createContext({
    computed: Vue.computed,
    ref: Vue.ref,
    nextTick: Vue.nextTick,
    ...globals
  })
  for (const name of names) {
    const node: any = declarations.find((node: any) => node.id.name === name)
    assert.ok(node, name)
    const source = page.scriptSetup!.content.slice(node.init.start, node.init.end)
    const compiled = await transform(`var ${name} = (${source})`, {
      format: 'cjs',
      loader: 'js',
      supported: { 'dynamic-import': false }
    })
    new vm.Script(compiled.code).runInContext(context)
  }
  return context
}

test('页面翻页执行真实事件逻辑，滚动正文和控件不触发翻页，动画中重复操作无效', async () => {
  const callbacks: Array<() => void> = []
  const viewport = Vue.ref({ scrollTop: 20, clientHeight: 400, scrollHeight: 800 })
  const index = Vue.ref(0)
  const busy = Vue.ref(false)
  const context = await expressions(['goToSlide', 'canTurn', 'handleWheel', 'handleKeydown'], {
    viewportRef: viewport,
    currentIndex: index,
    isAnimating: busy,
    chapters: Vue.ref(['intro', 'first', 'rhythm']),
    setTimeout: (callback: () => void) => callbacks.push(callback),
    transitionTimer: null
  })
  vm.runInContext('handleWheel({ deltaY: 100, target: { closest: () => false } })', context)
  assert.equal(index.value, 0)
  viewport.value.scrollTop = 400
  vm.runInContext('handleWheel({ deltaY: 100, target: { closest: () => true } })', context)
  assert.equal(index.value, 0)
  vm.runInContext('handleWheel({ deltaY: 100, target: { closest: () => false } })', context)
  await Vue.nextTick()
  assert.equal(index.value, 1)
  await vm.runInContext('goToSlide(2)', context)
  assert.equal(index.value, 1)
  callbacks.shift()!()
  vm.runInContext('handleKeydown({ key: "ArrowRight", target: { closest: () => true } })', context)
  assert.equal(index.value, 1)
  vm.runInContext(
    'handleKeydown({ key: "ArrowRight", target: { closest: () => false }, preventDefault() {} })',
    context
  )
  assert.equal(index.value, 2)
})

test('移动端滚动到正文末尾不误翻页，从边界开始的上滑可以翻页', async () => {
  const viewport = Vue.ref({ scrollTop: 20, clientHeight: 400, scrollHeight: 800 })
  const index = Vue.ref(0)
  const context = await expressions(
    ['goToSlide', 'canTurn', 'handleTouchStart', 'handleTouchEnd'],
    {
      viewportRef: viewport,
      currentIndex: index,
      isAnimating: Vue.ref(false),
      chapters: Vue.ref(['intro', 'first']),
      setTimeout: () => 1,
      transitionTimer: null,
      touchStart: null
    }
  )
  vm.runInContext(
    'handleTouchStart({ target: { closest: () => false }, touches: [{ clientX: 50, clientY: 300 }] })',
    context
  )
  viewport.value.scrollTop = 400
  vm.runInContext('handleTouchEnd({ changedTouches: [{ clientX: 50, clientY: 100 }] })', context)
  assert.equal(index.value, 0)
  vm.runInContext(
    'handleTouchStart({ target: { closest: () => false }, touches: [{ clientX: 50, clientY: 300 }] })',
    context
  )
  vm.runInContext('handleTouchEnd({ changedTouches: [{ clientX: 50, clientY: 100 }] })', context)
  await Vue.nextTick()
  assert.equal(index.value, 1)
})

test('导出仅处理总结卡，去除旋转且禁用重复导出；迟到结果不触发下载', async () => {
  let release: (value: unknown) => void = () => {}
  let calls = 0
  let clicked = 0
  const options: any[] = []
  const busy = Vue.ref(false)
  const error = Vue.ref('')
  const anchor: any = { click: () => clicked++, remove() {} }
  const context = await expressions(['clearExport', 'exportCard'], {
    exporting: busy,
    exportError: error,
    storyRef: Vue.ref({ getShareElement: () => ({}) }),
    data: Vue.ref(sample),
    locale: Vue.ref(zh.yearReview),
    initSiteConfig: async () => {},
    localize: (_: unknown, fallback: string) => fallback,
    exportTimer: null,
    exportUrl: '',
    disposed: false,
    setTimeout: () => 1,
    clearTimeout() {},
    URL: { createObjectURL: () => 'blob:summary', revokeObjectURL() {} },
    document: { body: { appendChild() {} }, createElement: () => anchor },
    require: () => ({
      toBlob: (_: unknown, value: unknown) => {
        calls++
        options.push(value)
        return new Promise((done) => {
          release = done
        })
      }
    })
  })
  const pending = vm.runInContext('exportCard()', context)
  for (let i = 0; i < 8; i++) await Promise.resolve()
  await vm.runInContext('exportCard()', context)
  assert.equal(calls, 1)
  release({})
  await pending
  assert.equal(clicked, 1)
  assert.equal(anchor.download, 'VoiceHub-2026.png')
  assert.equal(options[0].style.transform, 'none')
  assert.equal(options[0].skipFonts, true)
  assert.equal(busy.value, false)
  const late = vm.runInContext('exportCard()', context)
  for (let i = 0; i < 8; i++) await Promise.resolve()
  vm.runInContext('disposed = true', context)
  release({})
  await late
  assert.equal(clicked, 1)
})
