import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

/**
 * 分享链接歌曲解析：用替身隔离上游，验证各平台归一化字段与错误分支。
 */

const entry = fileURLToPath(new URL('../../server/utils/share-song-resolver.ts', import.meta.url))
const shareLinkSource = await (await import('node:fs/promises')).readFile(
  fileURLToPath(new URL('../../server/utils/share-link.ts', import.meta.url)),
  'utf8'
)

const modules: Record<string, string> = {
  '~~/server/utils/apiError': `export const createApiError = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, statusMessage: code, data: { code } });`,
  '~~/server/config/constants': `export const SERVER_ERROR_CODES = {
    SHARE_LINK_INVALID: 'SHARE_LINK_INVALID',
    SHARE_LINK_PLATFORM_DISABLED: 'SHARE_LINK_PLATFORM_DISABLED',
    SHARE_LINK_RESOLVE_FAILED: 'SHARE_LINK_RESOLVE_FAILED'
  };`,
  '~~/server/utils/music-source-plugins/resolver': `export const enabledCatalog = async catalog => globalThis.__enabledCatalogs.includes(catalog);`,
  '~~/server/utils/native_wy': `export const wyEapiRequest = async (url, data) => {
    globalThis.__wyCalls.push({ url, data });
    if (globalThis.__wyThrows) throw new Error('upstream boom');
    return globalThis.__wyResponse;
  };`,
  '~~/server/utils/native_tx': `export const TX_MUSICU_URL = 'https://tx.example';
    export const normalizeTxMusicId = id => ({ normalizedMusicId: String(id) });
    export const createTxSongDetailBody = () => ({});
    export const txRequest = async () => {
      if (globalThis.__txThrows) throw new Error('tx boom');
      return globalThis.__txResponse;
    };`,
  '~~/server/utils/migu-song-meta': `export const isVipSong = song => Array.isArray(song?.showTags) && song.showTags.includes('vip');`,
  '~~/server/utils/native_bilibili': `export const biConvertSong = (info, pages) => ({
      id: info.bvid, title: info.title, artist: info.author, cover: info.pic,
      duration: 125, album: 'Bilibili Video', pages: pages || []
    });`,
  '~~/server/utils/share-link': shareLinkSource
}

Object.assign(globalThis as any, {
  __enabledCatalogs: ['netease', 'tencent', 'bilibili', 'migu'],
  __wyCalls: [],
  __wyThrows: false,
  __wyResponse: {},
  __txThrows: false,
  __txResponse: {},
  $fetch: async () => ({ data: null })
})

const compiled = await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [{
    name: 'share-fixture',
    setup(b) {
      b.onResolve({ filter: /^~~\/server\// }, args => ({ path: args.path, namespace: 'fixture' }))
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: modules[args.path], loader: 'ts' }))
    }
  }]
})

const { resolveShareSong } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)

function reset() {
  const g = globalThis as any
  g.__enabledCatalogs = ['netease', 'tencent', 'bilibili', 'migu']
  g.__wyCalls = []
  g.__wyThrows = false
  g.__wyResponse = {}
  g.__txThrows = false
  g.__txResponse = {}
  g.$fetch = async () => ({ data: null })
}

test('网易云分享链接：归一化为投稿结果', async () => {
  reset()
  const g = globalThis as any
  g.__wyResponse = {
    code: 200,
    songs: [{
      id: 186016,
      name: '晴天',
      ar: [{ name: '周杰伦' }],
      al: { id: 18879, name: '叶惠美', picUrl: 'https://img.example/cover.jpg' },
      dt: 269000
    }]
  }
  const { platform, result } = await resolveShareSong('分享 https://music.163.com/song?id=186016 快听')
  assert.equal(platform, 'netease')
  assert.equal(result.id, '186016')
  assert.equal(result.musicId, '186016')
  assert.equal(result.title, '晴天')
  assert.equal(result.artist, '周杰伦')
  assert.equal(result.cover, 'https://img.example/cover.jpg')
  assert.equal(result.duration, 269000)
  assert.equal(result.musicPlatform, 'netease')
  assert.equal(result.sourceInfo.source, 'netease-backup')
  assert.equal(g.__wyCalls[0].data.ids, '[186016]')
})

test('QQ 音乐分享链接：mid 作为主标识并保留 vkeys-v3 音源', async () => {
  reset()
  const g = globalThis as any
  g.__txResponse = {
    req: {
      data: {
        track_info: {
          id: 4830342,
          mid: '001J5QJL1pLQRE',
          name: '晴天',
          singer: [{ name: '周杰伦' }],
          album: { mid: '002fRO0N4FftzY', name: '叶惠美' },
          interval: 269,
          file: { media_mid: '001J5QJL1pLQRE' }
        }
      }
    }
  }
  const { platform, result } = await resolveShareSong('https://y.qq.com/n/ryqq/songDetail/001J5QJL1pLQRE')
  assert.equal(platform, 'tencent')
  assert.equal(result.id, '001J5QJL1pLQRE')
  assert.equal(result.musicId, '001J5QJL1pLQRE')
  assert.equal(result.title, '晴天')
  assert.equal(result.artist, '周杰伦')
  assert.equal(result.album, '叶惠美')
  assert.equal(result.duration, 269)
  assert.equal(result.sourceInfo.source, 'vkeys-v3')
  assert.equal(result.sourceInfo.originalSongId, '4830342')
})

test('B站分享链接：保留分 P 列表', async () => {
  reset()
  ;(globalThis as any).$fetch = async () => ({
    data: {
      aid: 1001,
      bvid: 'BV1xx411c7mD',
      title: '晴天 MV',
      owner: { name: 'UP主' },
      pic: '//i0.hdslb.com/cover.jpg',
      duration: 125,
      pages: [{ cid: 111, page: 1, part: 'P1', duration: 60 }, { cid: 222, page: 2, part: 'P2', duration: 65 }]
    }
  })
  const { platform, result } = await resolveShareSong('https://www.bilibili.com/video/BV1xx411c7mD')
  assert.equal(platform, 'bilibili')
  assert.equal(result.id, 'BV1xx411c7mD')
  assert.equal(result.musicId, 'BV1xx411c7mD')
  assert.equal(result.title, '晴天 MV')
  assert.equal(result.duration, 125)
  assert.equal(result.pages.length, 2)
  assert.equal(result.pages[0].cid, 111)
  assert.equal(result.sourceInfo.source, 'bilibili')
})

test('咪咕分享链接：保留 VIP 与版权标识供取链使用', async () => {
  reset()
  ;(globalThis as any).$fetch = async () => ({
    data: [{
      contentId: '600911000012345678',
      songName: '晴天',
      singerList: [{ name: '周杰伦' }],
      album: '叶惠美',
      albumId: '113827',
      img2: '/data/cover.jpg',
      duration: 269,
      showTags: ['vip'],
      copyrightId: '60091100001',
      ringToneId: '60091100002',
      audioFormats: [{ formatType: 'PQ' }, { formatType: 'HQ' }]
    }]
  })
  const { platform, result } = await resolveShareSong('https://h5.nf.migu.cn/song-new/?id=600911000012345678')
  assert.equal(platform, 'migu')
  assert.equal(result.id, '600911000012345678')
  assert.equal(result.musicId, '600911000012345678')
  assert.equal(result.title, '晴天')
  assert.equal(result.artist, '周杰伦')
  assert.equal(result.cover, 'https://d.musicapp.migu.cn/data/cover.jpg')
  assert.equal(result.album, '叶惠美')
  assert.equal(result.duration, 269)
  assert.equal(result.musicPlatform, 'migu')
  assert.equal(result.isVip, true)
  assert.equal(result.copyrightId, '60091100001')
  assert.equal(result.ringToneId, '60091100002')
  assert.equal(result.sourceInfo.source, 'migu')
  assert.deepEqual(result.sourceInfo.types, ['PQ', 'HQ'])
})

test('音源停用时拒绝导入', async () => {
  reset()
  ;(globalThis as any).__enabledCatalogs = ['tencent']
  await assert.rejects(
    () => resolveShareSong('https://music.163.com/song?id=1'),
    (error: any) => error.data.code === 'SHARE_LINK_PLATFORM_DISABLED'
  )
})

test('无法识别链接或缺少歌曲标识时返回 SHARE_LINK_INVALID', async () => {
  reset()
  await assert.rejects(
    () => resolveShareSong('https://example.com/song?id=1'),
    (error: any) => error.data.code === 'SHARE_LINK_INVALID'
  )
  await assert.rejects(
    () => resolveShareSong('https://music.163.com/playlist?id=1'),
    (error: any) => error.data.code === 'SHARE_LINK_INVALID'
  )
})

test('上游异常或未返回歌曲时返回 SHARE_LINK_RESOLVE_FAILED', async () => {
  reset()
  ;(globalThis as any).__wyThrows = true
  await assert.rejects(
    () => resolveShareSong('https://music.163.com/song?id=1'),
    (error: any) => error.data.code === 'SHARE_LINK_RESOLVE_FAILED'
  )

  reset()
  ;(globalThis as any).__wyResponse = { code: 200, songs: [] }
  await assert.rejects(
    () => resolveShareSong('https://music.163.com/song?id=1'),
    (error: any) => error.data.code === 'SHARE_LINK_RESOLVE_FAILED'
  )
})
