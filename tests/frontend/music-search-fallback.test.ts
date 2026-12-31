import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'
import { computed, readonly, ref } from 'vue'

const root = path.resolve(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)

type SearchResult = {
  success: boolean
  source: string
  data: Array<{ id: string; title: string }>
  error?: string
}
type SearchHarness = {
  searchSongs: (params: {
    keywords: string
    platform: string
    limit?: number
  }) => Promise<SearchResult>
}
type Fetcher = (url: string) => unknown

async function createSearchHarness(fetcher: Fetcher): Promise<SearchHarness> {
  const sources = [
    { id: 'vkeys-v3', name: 'Vkeys V3', baseUrl: 'https://v3.example', timeout: 5000 },
    { id: 'vkeys', name: 'Vkeys V2', baseUrl: 'https://v2.example', timeout: 5000 },
    { id: 'netease-backup-1', name: '网易云备用', baseUrl: 'https://ne.example', timeout: 5000 }
  ]
  const mocks: Record<string, string> = {
    '~/utils/musicSources': `const sources=${JSON.stringify(sources)};export const MUSIC_SOURCE_CONFIG={primarySource:'vkeys-v3',timeout:5000};export const getEnabledSources=()=>sources;export const getSourceById=id=>sources.find(x=>x.id===id);export const getVkeysIdParam=(platform,id)=>({key:'id',value:id})`,
    '~/utils/bilibiliSource':
      'export const getBilibiliTrackUrl=async()=>({url:""});export const searchBilibili=async()=>[];export const parseBilibiliId=id=>({bvid:id})',
    '~/utils/lyric/lyricMatchQuality':
      'export const evaluateLyricDataMatch=()=>0;export const hasWordTiming=()=>true',
    '~/utils/invalidPlaybackUrls': 'export const isPlaybackUrlInvalid=()=>false',
    './useLyricSettings': 'export const useLyricSettings=()=>({})',
    './useSyncedTime': 'export const getSyncedTimestamp=()=>1000',
    '~/composables/useSyncedTime': 'export const getSyncedTimestamp=()=>1000',
    './usePlatformConfig':
      'export const usePlatformConfig=()=>({enabledPlatforms:{value:["netease","tencent","bilibili"]}})',
    './useLocaleText':
      'export const useServerErrors=()=>({localize:()=>"错误"});export const useLocaleText=()=>({t:k=>k})',
    '~/utils/locale':
      'export const useLocale=()=>({audioPlayer:{value:{}},ui:{value:{}},siteConfig:{value:{}},currentLocale:{value:"zh-CN"}})',
    '~/utils/pluginPlatform':
      'export const getPluginId=()=>"";export const getPluginQuality=x=>x;export const isPluginPlatform=()=>false;export const LEGACY_PLUGIN_PLATFORM_PREFIX="musicfree:";export const PLUGIN_PLATFORM_PREFIX="plugin:"',
    '~/utils/neteaseApi': 'export const getLoginStatus=async()=>({})'
  }
  const bundle = await build({
    entryPoints: [path.join(root, 'app/composables/useMusicSources.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vue'],
    define: { 'import.meta.client': 'false', 'import.meta.server': 'false' },
    plugins: [
      {
        name: '搜索依赖替身',
        setup(builder) {
          builder.onResolve({ filter: /^(~\/|\.\/)/ }, (args) =>
            mocks[args.path]
              ? { path: args.path, namespace: 'mock' }
              : args.path.startsWith('~/')
                ? { path: path.join(root, 'app', args.path.slice(2)) + '.ts' }
                : null
          )
          builder.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
            contents: mocks[args.path],
            loader: 'js'
          }))
        }
      }
    ]
  })
  const module = { exports: {} as { useMusicSources: () => SearchHarness } }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  const context = vm.createContext({
    module,
    exports: module.exports,
    require,
    ref,
    computed,
    readonly,
    URL,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    localStorage: storage,
    setTimeout,
    clearTimeout,
    window: {
      location: { origin: 'http://localhost:3100' },
      localStorage: storage,
      addEventListener: () => {}
    },
    $fetch: (url: string) => {
      if (url === '/api/system/location')
        return Promise.resolve({ success: true, data: { isInChina: true } })
      // 原生搜索默认未命中，进入第三方音源回退链
      if (url === '/api/native-api/search/tx') return Promise.resolve({ list: [] })
      return Promise.resolve().then(() => fetcher(url))
    }
  })
  new vm.Script(bundle.outputFiles[0].text).runInContext(context)
  return module.exports.useMusicSources()
}

const v3Empty = { code: 0, data: { list: [] } }
const v2Empty = { code: 200, data: [] }
const v3Song = {
  code: 0,
  data: { list: [{ songMID: 'mid-v3', title: 'V3歌曲', singerList: [{ name: '歌手A' }] }] }
}
const v2Song = { code: 200, data: [{ mid: 'mid-v2', song: 'V2歌曲', singer: '歌手B' }] }

function thirdPartyUrls(urls: string[]) {
  return urls.filter((url) => url.startsWith('https://'))
}

test('QQ 搜索 v3 返回空列表时继续尝试 v2，v2 命中后返回结果', async () => {
  const urls: string[] = []
  const sources = await createSearchHarness((url) => {
    urls.push(url)
    if (url.includes('/tencent/search/song')) return v3Empty
    if (url.includes('/tencent?')) return v2Song
    throw new Error(`未预期的请求: ${url}`)
  })

  const result = await sources.searchSongs({ keywords: '测试歌曲', platform: 'tencent' })
  assert.equal(result.success, true)
  assert.equal(result.source, 'vkeys')
  assert.equal(result.data.length, 1)
  assert.equal(result.data[0].id, 'mid-v2')
  const thirdParty = thirdPartyUrls(urls)
  assert.equal(thirdParty.length, 2)
  assert.match(thirdParty[0], /^https:\/\/v3\.example\/tencent\/search\/song\?/)
  assert.match(thirdParty[1], /^https:\/\/v2\.example\/tencent\?/)
})

test('QQ 搜索 v3 优先命中非空结果时不请求 v2', async () => {
  const urls: string[] = []
  const sources = await createSearchHarness((url) => {
    urls.push(url)
    if (url.includes('/tencent/search/song')) return v3Song
    throw new Error(`未预期的请求: ${url}`)
  })

  const result = await sources.searchSongs({ keywords: '测试歌曲', platform: 'tencent' })
  assert.equal(result.source, 'vkeys-v3')
  assert.equal(result.data[0].id, 'mid-v3')
  assert.equal(thirdPartyUrls(urls).length, 1)
})

test('QQ 搜索 v3 与 v2 均返回空列表时不触发跨平台回退，返回空结果而非报错', async () => {
  const urls: string[] = []
  const sources = await createSearchHarness((url) => {
    urls.push(url)
    if (url.includes('/tencent/search/song')) return v3Empty
    if (url.includes('/tencent?')) return v2Empty
    throw new Error(`跨平台音源不应被调用: ${url}`)
  })

  const result = await sources.searchSongs({ keywords: '不存在的歌名', platform: 'tencent' })
  assert.equal(result.success, true)
  assert.deepEqual(result.data, [])
  assert.equal(result.error, undefined)
  const thirdParty = thirdPartyUrls(urls)
  assert.equal(thirdParty.length, 2)
  assert.ok(thirdParty[0].startsWith('https://v3.example/'))
  assert.ok(thirdParty[1].startsWith('https://v2.example/'))
  assert.ok(!urls.some((u) => u.includes('/cloudsearch')))
})

test('QQ 搜索部分源异常、其余源返回空列表时不触发跨平台回退', async () => {
  const urls: string[] = []
  const sources = await createSearchHarness((url) => {
    urls.push(url)
    if (url.includes('/tencent/search/song')) throw new Error('v3 网络超时')
    if (url.includes('/tencent?')) return v2Empty
    throw new Error(`跨平台音源不应被调用: ${url}`)
  })

  const result = await sources.searchSongs({ keywords: '测试歌曲', platform: 'tencent' })
  assert.equal(result.success, true)
  assert.equal(result.source, 'vkeys')
  assert.deepEqual(result.data, [])
  assert.ok(!urls.some((u) => u.includes('/cloudsearch')))
})

test('QQ 搜索 v3 空列表、v2 异常时不触发跨平台回退，也不误报所有音源不可用', async () => {
  const urls: string[] = []
  const sources = await createSearchHarness((url) => {
    urls.push(url)
    if (url.includes('/tencent/search/song')) return v3Empty
    if (url.includes('/tencent?')) throw new Error('v2 网络异常')
    throw new Error(`跨平台音源不应被调用: ${url}`)
  })

  const result = await sources.searchSongs({ keywords: '测试歌曲', platform: 'tencent' })
  assert.equal(result.success, true)
  assert.equal(result.source, 'vkeys-v3')
  assert.deepEqual(result.data, [])
  assert.ok(!urls.some((u) => u.includes('/cloudsearch')))
})

test('QQ 搜索 v3 与 v2 均请求失败时触发跨平台回退', async () => {
  const urls: string[] = []
  const sources = await createSearchHarness((url) => {
    urls.push(url)
    if (url.includes('/tencent/search/song')) throw new Error('v3 网络异常')
    if (url.includes('/tencent?')) throw new Error('v2 网络异常')
    if (url.includes('https://ne.example/cloudsearch')) return { code: 200, result: { songs: [] } }
    throw new Error(`未预期的请求: ${url}`)
  })

  const result = await sources.searchSongs({ keywords: '测试歌曲', platform: 'tencent' })
  assert.equal(result.success, true)
  assert.equal(result.source, 'netease-backup-1')
  const thirdParty = thirdPartyUrls(urls)
  assert.ok(thirdParty[0].startsWith('https://v3.example/'))
  assert.ok(thirdParty[1].startsWith('https://v2.example/'))
  assert.ok(thirdParty[2].startsWith('https://ne.example/cloudsearch'))
})

test('QQ 搜索同平台与跨平台音源全部请求失败时抛出所有音源不可用', async () => {
  const sources = await createSearchHarness((url) => {
    throw new Error(`请求失败: ${url}`)
  })

  await assert.rejects(
    sources.searchSongs({ keywords: '测试歌曲', platform: 'tencent' }),
    /所有音源均不可用/
  )
})
