import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { transform } from 'esbuild'
import {
  convertMiguRingtoneUrlToSongUrl,
  getMiguSongMeta,
  isVipSong,
  normalizeMiguCdnUrl
} from '../../server/utils/migu-song-meta.ts'

const root = resolve(import.meta.dirname, '../..')

// ─── 元数据查询与缓存 ─────────────────────────────────────

function stubFetch(impl: (url: string, options: any) => Promise<any>) {
  const original = (globalThis as any).$fetch
  const originalWarn = console.warn
  ;(globalThis as any).$fetch = impl
  console.warn = () => {}
  return () => {
    ;(globalThis as any).$fetch = original
    console.warn = originalWarn
  }
}

test('getMiguSongMeta 解析 VIP 元数据、缓存结果并合并并发请求', async () => {
  const calls: any[] = []
  let release = () => {}
  const pending = new Promise<void>((resolvePending) => {
    release = resolvePending
  })
  const restore = stubFetch(async (url, options) => {
    calls.push({ url, params: options.params })
    if (options.params.contentId === '900000000000000002') await pending
    return {
      data: [
        {
          contentId: options.params.contentId,
          showTags: ['vip', 'isq'],
          audioFormats: [{ formatType: 'PQ', showTags: ['vip'] }],
          copyrightId: '60054701923',
          ringToneId: '600902000006889364'
        }
      ]
    }
  })
  try {
    const expected = { isVip: true, copyrightId: '60054701923', ringToneId: '600902000006889364' }
    assert.deepEqual(await getMiguSongMeta('900000000000000001'), expected)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://app.c.nf.migu.cn/resource/song/by-contentids/v2.0')

    assert.deepEqual(await getMiguSongMeta('900000000000000001'), expected)
    assert.equal(calls.length, 1, '缓存命中不应重复请求上游')

    assert.equal(await getMiguSongMeta('bad-id'), null)
    assert.equal(await getMiguSongMeta('123'), null)
    assert.equal(calls.length, 1, '非法 contentId 不应请求上游')

    const first = getMiguSongMeta('900000000000000002')
    const second = getMiguSongMeta('900000000000000002')
    release()
    assert.deepEqual(await Promise.all([first, second]), [expected, expected])
    assert.equal(
      calls.filter((call) => call.params.contentId === '900000000000000002').length,
      1,
      '并发请求应合并为一次上游调用'
    )
  } finally {
    restore()
  }
})

test('getMiguSongMeta 非 VIP 判定与空结果/请求失败负缓存', async () => {
  let calls = 0
  let currentImpl: (url: string, options: any) => Promise<any> = async (_url, options) => {
    calls++
    return {
      data: [
        {
          contentId: options.params.contentId,
          showTags: ['isq'],
          audioFormats: [{ formatType: 'PQ', showTags: ['asq'] }],
          copyrightId: 'c1',
          ringToneId: 'r1'
        }
      ]
    }
  }
  const restore = stubFetch((url, options) => currentImpl(url, options))
  try {
    assert.deepEqual(await getMiguSongMeta('900000000000000003'), {
      isVip: false,
      copyrightId: 'c1',
      ringToneId: 'r1'
    })
    await getMiguSongMeta('900000000000000003')
    assert.equal(calls, 1)

    currentImpl = async () => {
      calls++
      return { data: [] }
    }
    assert.equal(await getMiguSongMeta('900000000000000004'), null)
    assert.equal(await getMiguSongMeta('900000000000000004'), null)
    assert.equal(calls, 2, '空结果应缓存，避免重复请求')

    let failureCalls = 0
    currentImpl = async () => {
      failureCalls++
      throw new Error('upstream down')
    }
    assert.equal(await getMiguSongMeta('900000000000000005'), null)
    assert.equal(await getMiguSongMeta('900000000000000005'), null)
    assert.equal(failureCalls, 1, '失败结果应负缓存')
  } finally {
    restore()
  }
})

test('isVipSong 按显式布尔与 showTags/audioFormats 口径判定', () => {
  assert.equal(isVipSong({ isVip: true, showTags: [] }), true)
  assert.equal(isVipSong({ isVip: false, showTags: ['vip'] }), false)
  assert.equal(isVipSong({ showTags: ['isq', 'vip'] }), true)
  assert.equal(isVipSong({ audioFormats: [{ formatType: 'SQ', showTags: ['vip'] }] }), true)
  assert.equal(
    isVipSong({ showTags: ['isq'], audioFormats: [{ formatType: 'PQ', showTags: ['asq'] }] }),
    false
  )
  assert.equal(isVipSong(null), false)
})

// ─── 播放链接路径转换 ─────────────────────────────────────

test('咪咕链接解码与彩铃转换保留查询参数，且不误改查询串', () => {
  assert.equal(
    convertMiguRingtoneUrlToSongUrl(
      'http://freetyst.nf.migu.cn/public/x/%E5%BD%A9%E9%93%83/6_mp3-128kbps/a.mp3?Tim=1&Key=2'
    ),
    'https://freetyst.nf.migu.cn/public/x/标清高清/MP3_128_16_Stero/a.mp3?Tim=1&Key=2'
  )
  assert.equal(
    convertMiguRingtoneUrlToSongUrl(
      'https://freetyst.nf.migu.cn/x/%E6%8C%AF%E9%93%83/3_mp3-128kbps/b.mp3'
    ),
    'https://freetyst.nf.migu.cn/x/标清高清/MP3_128_16_Stero/b.mp3'
  )
  const markerOnlyInQuery =
    'https://freetyst.nf.migu.cn/x/标清高清/MP3_128_16_Stero/c.mp3?from=彩铃/6_mp3-128kbps'
  assert.equal(convertMiguRingtoneUrlToSongUrl(markerOnlyInQuery), markerOnlyInQuery)
  assert.equal(
    normalizeMiguCdnUrl('http://freetyst.nf.migu.cn/a/%E6%A0%87%E6%B8%85.mp3?x=1'),
    'https://freetyst.nf.migu.cn/a/标清.mp3?x=1'
  )
  assert.equal(typeof normalizeMiguCdnUrl('https://freetyst.nf.migu.cn/a%E6/x.mp3'), 'string')
})

// ─── playurl 端点行为（隔离安全网络层与 geo） ─────────────────────────────────────

const playurlSource = readFileSync(resolve(root, 'server/api/native-api/migu/playurl.get.ts'), 'utf8')
const { code: playurlCode } = await transform(playurlSource, { format: 'cjs', loader: 'ts' })

interface HandlerState {
  openNetworkImpl: (url: string, options: any) => Promise<any>
  requestNetworkImpl: (url: string, options: any, limit?: number) => Promise<any>
  geoImpl: () => Promise<any>
  metaImpl: (contentId: string) => Promise<any>
}

function createHandlerHarness() {
  const state: HandlerState = {
    openNetworkImpl: async () => {
      throw new Error('openNetwork not stubbed')
    },
    requestNetworkImpl: async () => {
      throw new Error('requestNetwork not stubbed')
    },
    geoImpl: async () => ({
      country: 'Singapore',
      countryCode: 'SG',
      region: '',
      city: '',
      isInChina: false
    }),
    metaImpl: async () => null
  }
  const networkStub = {
    openNetwork: (url: string, options: any) => state.openNetworkImpl(url, options),
    requestNetwork: (url: string, options: any, limit?: number) =>
      state.requestNetworkImpl(url, options, limit)
  }
  const geoStub = { getServerLocation: () => state.geoImpl() }
  const metaStub = {
    getMiguSongMeta: (contentId: string) => state.metaImpl(contentId),
    normalizeMiguCdnUrl,
    convertMiguRingtoneUrlToSongUrl
  }
  const module = { exports: {} as { default?: (event: any) => Promise<any> } }
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: (specifier: string) => {
      if (specifier === '~~/server/utils/music-source-plugins/network') return networkStub
      if (specifier === '~~/server/utils/geo') return geoStub
      if (specifier === '~~/server/utils/migu-song-meta') return metaStub
      throw new Error(`unexpected import: ${specifier}`)
    },
    defineEventHandler: (fn: (event: any) => Promise<any>) => fn,
    getQuery: (event: any) => event.query,
    createError: (input: any) => Object.assign(new Error(input?.message || 'error'), input),
    console: { warn() {}, error() {}, log() {} },
    AbortSignal,
    URL,
    URLSearchParams,
    TextEncoder,
    setTimeout,
    clearTimeout
  })
  new vm.Script(playurlCode).runInContext(context)
  const handler = module.exports.default
  assert.equal(typeof handler, 'function')
  return { handler: handler!, state }
}

test('playurl 非 VIP 普通音质直接返回 listenSong 302 地址且不探测', async () => {
  const { handler, state } = createHandlerHarness()
  const metaCalls: string[] = []
  state.metaImpl = async (contentId) => {
    metaCalls.push(contentId)
    return null
  }
  state.openNetworkImpl = async () => {
    throw new Error('不应请求 listenSong')
  }
  state.requestNetworkImpl = async () => {
    throw new Error('不应探测链接')
  }
  const result = await handler({
    query: { contentId: '600902000006889366', toneFlag: 'PQ' }
  })
  assert.equal(result.success, true)
  assert.equal(result.quality, 'PQ')
  const listenUrl = new URL(result.url)
  assert.equal(
    `${listenUrl.origin}${listenUrl.pathname}`,
    'https://app.pd.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do'
  )
  assert.equal(listenUrl.searchParams.get('resourceType'), '2')
  assert.equal(listenUrl.searchParams.get('contentId'), '600902000006889366')
  assert.equal(listenUrl.searchParams.get('copyrightId'), '0')
  assert.deepEqual(metaCalls, ['600902000006889366'])
})

test('playurl 曲库 VIP 境外：补查元数据后转换彩铃链接并探测最终可用性', async () => {
  const { handler, state } = createHandlerHarness()
  const metaCalls: string[] = []
  state.metaImpl = async (contentId) => {
    metaCalls.push(contentId)
    return { isVip: true, copyrightId: '60054701923', ringToneId: '600902000006889364' }
  }
  const openCalls: Array<{ url: string; options: any }> = []
  let destroyed = 0
  state.openNetworkImpl = async (url, options) => {
    openCalls.push({ url, options })
    return {
      statusCode: 302,
      headers: {
        location:
          'http://freetyst.nf.migu.cn/public/x/%E5%BD%A9%E9%93%83/6_mp3-128kbps/a.mp3?Tim=1&Key=2'
      },
      destroy() {
        destroyed++
      }
    }
  }
  const probes: Array<{ url: string; method: string }> = []
  state.requestNetworkImpl = async (url, options) => {
    probes.push({ url, method: options.method })
    return { status: 200, headers: {}, bytes: new Uint8Array() }
  }
  const result = await handler({ query: { contentId: '600902000006889366', toneFlag: 'PQ' } })
  assert.deepEqual(metaCalls, ['600902000006889366'])
  assert.equal(openCalls.length, 1)
  const listenUrl = new URL(openCalls[0].url)
  assert.equal(listenUrl.searchParams.get('contentId'), '600902000006889364')
  assert.equal(listenUrl.searchParams.get('copyrightId'), '60054701923')
  assert.equal(listenUrl.searchParams.get('resourceType'), '0')
  assert.equal(openCalls[0].options.method, 'GET')
  assert.equal(openCalls[0].options.followRedirects, false)
  assert.equal(destroyed, 1)
  assert.equal(probes.length, 1)
  assert.equal(probes[0].method, 'HEAD')
  assert.equal(
    probes[0].url,
    'https://freetyst.nf.migu.cn/public/x/标清高清/MP3_128_16_Stero/a.mp3?Tim=1&Key=2'
  )
  assert.equal(result.success, true)
  assert.equal(result.quality, 'PQ')
  assert.equal(
    result.url,
    'https://freetyst.nf.migu.cn/public/x/标清高清/MP3_128_16_Stero/a.mp3?Tim=1&Key=2'
  )
})

test('playurl 境外 VIP 彩铃转换后 404 时返回失败', async () => {
  const { handler, state } = createHandlerHarness()
  state.metaImpl = async () => ({
    isVip: true,
    copyrightId: '60054701923',
    ringToneId: '600902000006889364'
  })
  state.openNetworkImpl = async () => ({
    statusCode: 302,
    headers: {
      location:
        'http://freetyst.nf.migu.cn/public/x/%E5%BD%A9%E9%93%83/6_mp3-128kbps/a.mp3?Tim=1&Key=2'
    },
    destroy() {}
  })
  state.requestNetworkImpl = async () => ({ status: 404, headers: {}, bytes: new Uint8Array() })
  const result = await handler({ query: { contentId: '600902000006889366', toneFlag: 'PQ' } })
  assert.equal(result.success, false)
  assert.equal(result.url, '')
  assert.equal(result.source, 'migu')
})

test('playurl 非 VIP 高音质：解码路径保留查询参数并升级到可用音质', async () => {
  const { handler, state } = createHandlerHarness()
  state.metaImpl = async () => null
  const openCalls: Array<{ url: string; options: any }> = []
  state.openNetworkImpl = async (url, options) => {
    openCalls.push({ url, options })
    return {
      statusCode: 302,
      headers: {
        location:
          'http://freetyst.nf.migu.cn/public/x/%E6%A0%87%E6%B8%85%E9%AB%98%E6%B8%85/MP3_128_16_Stero/a.mp3?Tim=1'
      },
      destroy() {}
    }
  }
  const probes: Array<{ url: string; method: string }> = []
  state.requestNetworkImpl = async (url, options) => {
    probes.push({ url, method: options.method })
    return {
      status: url.includes('MP3_320_16_Stero') ? 200 : 404,
      headers: {},
      bytes: new Uint8Array()
    }
  }
  const result = await handler({ query: { contentId: '600902000006889366', toneFlag: 'HQ' } })
  assert.equal(openCalls.length, 1)
  assert.equal(new URL(openCalls[0].url).searchParams.get('resourceType'), '2')
  assert.equal(openCalls[0].options.method, 'GET')
  assert.equal(probes.length, 1)
  assert.equal(
    probes[0].url,
    'https://freetyst.nf.migu.cn/public/x/标清高清/MP3_320_16_Stero/a.mp3?Tim=1'
  )
  assert.equal(result.success, true)
  assert.equal(result.quality, 'HQ')
  assert.equal(
    result.url,
    'https://freetyst.nf.migu.cn/public/x/标清高清/MP3_320_16_Stero/a.mp3?Tim=1'
  )
})

test('playurl 非 VIP 高音质升级全部不可用时回退 302 标准音质', async () => {
  const { handler, state } = createHandlerHarness()
  state.metaImpl = async () => null
  state.openNetworkImpl = async () => ({
    statusCode: 302,
    headers: {
      location:
        'http://freetyst.nf.migu.cn/public/x/%E6%A0%87%E6%B8%85%E9%AB%98%E6%B8%85/MP3_128_16_Stero/a.mp3?Tim=1'
    },
    destroy() {}
  })
  const probes: string[] = []
  state.requestNetworkImpl = async (url) => {
    probes.push(url)
    return { status: 404, headers: {}, bytes: new Uint8Array() }
  }
  const result = await handler({ query: { contentId: '600902000006889366', toneFlag: 'SQ' } })
  assert.equal(probes.length, 3, 'SQ → HQ → PQ 逐级探测')
  assert.equal(result.success, true)
  assert.equal(result.quality, 'PQ')
  const fallbackUrl = new URL(result.url)
  assert.equal(
    `${fallbackUrl.origin}${fallbackUrl.pathname}`,
    'https://app.pd.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do'
  )
  assert.equal(fallbackUrl.searchParams.get('contentId'), '600902000006889366')
})

// ─── 搜索分页与接口优先级 ─────────────────────────────────────

const nativeMgSource = readFileSync(resolve(root, 'server/utils/native_mg.ts'), 'utf8')
const { code: nativeMgCode } = await transform(nativeMgSource, { format: 'cjs', loader: 'ts' })

function createSearchHarness() {
  let fetchImpl: (url: string, options: any) => Promise<any> = async () => []
  const module = { exports: {} as any }
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: (specifier: string) => {
      if (specifier === '~~/server/utils/native_common') {
        return { formatPlayTime: (seconds: number) => `${seconds}s` }
      }
      if (specifier === '~~/server/utils/migu-song-meta') return { isVipSong }
      throw new Error(`unexpected import: ${specifier}`)
    },
    $fetch: (url: string, options: any) => fetchImpl(url, options),
    createError: (input: any) => Object.assign(new Error(input?.message || 'error'), input),
    console: { warn() {}, error() {}, log() {} }
  })
  new vm.Script(nativeMgCode).runInContext(context)
  return {
    searchMiguSongs: module.exports.searchMiguSongs as (
      str: string,
      page: number,
      limit: number
    ) => Promise<{ list: any[]; total: number }>,
    setFetch(impl: (url: string, options: any) => Promise<any>) {
      fetchImpl = impl
    }
  }
}

function pcItems(page: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    contentId: `pc-${page}-${index}`,
    songName: `歌曲${page}-${index}`,
    singerList: [{ name: '歌手' }],
    duration: 200,
    audioFormats: [{ formatType: 'PQ' }],
    showTags: [],
    copyrightId: `cp-${page}-${index}`,
    ringToneId: `rt-${page}-${index}`
  }))
}

function mobileItems(page: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    song: {
      contentId: `mb-${page}-${index}`,
      songName: `移动歌曲${page}-${index}`,
      singerList: [{ name: '歌手' }],
      duration: 180,
      audioFormats: [{ formatType: 'PQ', showTags: ['vip'] }],
      showTags: ['vip'],
      copyrightId: `mc-${page}-${index}`,
      ringToneId: `mr-${page}-${index}`
    }
  }))
}

test('searchMiguSongs 网页 v5 优先并跨页拼接，结果为空时不回落移动端', async () => {
  const { searchMiguSongs, setFetch } = createSearchHarness()
  const requested: string[] = []
  setFetch(async (url, options) => {
    requested.push(`${url}|${options?.pageNo ?? ''}`)
    if (url.includes('/bmw/search/')) throw new Error('不应请求移动端接口')
    const pageNo = Number(new URL(url).searchParams.get('pageNo'))
    if (url.includes('empty-query')) return []
    return pageNo === 1 ? pcItems(1, 20) : pageNo === 2 ? pcItems(2, 5) : []
  })

  const firstPage = await searchMiguSongs('周杰伦', 1, 30)
  assert.equal(firstPage.list.length, 25)
  assert.equal(firstPage.total, 25)
  assert.equal(firstPage.list[0].songmid, 'pc-1-0')
  assert.equal(firstPage.list[19].songmid, 'pc-1-19')
  assert.equal(firstPage.list[20].songmid, 'pc-2-0')
  assert.equal(firstPage.list[24].songmid, 'pc-2-4')
  assert.equal(firstPage.list[0].copyrightId, 'cp-1-0')
  assert.equal(firstPage.list[0].ringToneId, 'rt-1-0')
  assert.equal(
    requested.filter((entry) => entry.includes('/pc/resource/')).length,
    2,
    '应按 20 条一页连续取两页'
  )

  requested.length = 0
  const secondPage = await searchMiguSongs('周杰伦', 2, 30)
  assert.equal(secondPage.list.length, 0)
  assert.equal(secondPage.total, 25, '超出末页时 total 仍应反映上游总数')
  assert.deepEqual(requested, [
    'https://app.u.nf.migu.cn/pc/resource/song/item/search/v1.0?text=%E5%91%A8%E6%9D%B0%E4%BC%A6&pageSize=20&pageNo=2|'
  ])

  const emptyResult = await searchMiguSongs('empty-query', 1, 30)
  assert.equal(emptyResult.list.length, 0)
  assert.equal(emptyResult.total, 0)
})

test('searchMiguSongs 网页 v5 失败时回退移动端并保留分页切片与 VIP 字段', async () => {
  const { searchMiguSongs, setFetch } = createSearchHarness()
  const requested: string[] = []
  setFetch(async (url, options) => {
    requested.push(`${url}|${options?.pageNo ?? ''}`)
    if (url.includes('/pc/resource/')) throw new Error('pc blocked')
    if (url.includes('/bmw/search/')) {
      const pageNo = Number(options?.params?.pageNo)
      return {
        data: {
          hasNext: pageNo === 1,
          items: pageNo === 1 ? mobileItems(1, 20) : pageNo === 2 ? mobileItems(2, 10) : []
        }
      }
    }
    throw new Error(`unexpected url: ${url}`)
  })

  const result = await searchMiguSongs('周杰伦', 1, 30)
  assert.equal(result.list.length, 30)
  assert.equal(result.total, 30)
  assert.equal(result.list[0].songmid, 'mb-1-0')
  assert.equal(result.list[19].songmid, 'mb-1-19')
  assert.equal(result.list[20].songmid, 'mb-2-0')
  assert.equal(result.list[0].isVip, true)
  assert.equal(result.list[0].copyrightId, 'mc-1-0')
  assert.equal(result.list[0].ringToneId, 'mr-1-0')
  assert.equal(
    requested.filter((entry) => entry.includes('/bmw/search/')).length,
    2,
    '移动端也应跨页拼接到 limit'
  )
})

