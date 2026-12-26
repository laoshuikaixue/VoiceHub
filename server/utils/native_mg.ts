import { formatPlayTime } from '~~/server/utils/native_common'

/**
 * 咪咕搜索的共用实现（原 native-api/search/mg.get.ts 内联逻辑外移）。
 *
 * 抽出的原因：机器人点歌需要在**不**自请求 /api/... 的前提下复用同一套上游调用，
 * 放在 utils 里可让 HTTP 端点与机器人回调共用一份实现，避免两处漂移。
 */

// 移动端搜索接口固定每页 20 条，客户端 limit 更大时需连续取页
const MOBILE_PAGE_SIZE = 20

/** 判断歌曲是否为 VIP（与咪咕 showTags 口径一致） */
function isVipSong(song: any): boolean {
  if (typeof song?.isVip === 'boolean') return song.isVip
  if (Array.isArray(song?.showTags) && song.showTags.includes('vip')) return true
  return (
    Array.isArray(song?.audioFormats) &&
    song.audioFormats.some(
      (format: any) => Array.isArray(format?.showTags) && format.showTags.includes('vip')
    )
  )
}

/**
 * 咪咕网页 v5 搜索接口
 */
async function searchPC(str: string, page: number, limit: number) {
  const response: any = await $fetch(
    `https://app.u.nf.migu.cn/pc/resource/song/item/search/v1.0?text=${encodeURIComponent(str)}` +
      `&pageSize=${limit}&pageNo=${page}`,
    {
      headers: {
        Origin: 'https://music.migu.cn',
        Referer: 'https://music.migu.cn/v5',
        birth: 'h5page',
        channel: '014X031'
      },
      timeout: 10000
    }
  )

  // v5 接口直接返回歌曲扁平数组，无 total 字段
  if (!Array.isArray(response)) throw createError({ statusCode: 502, message: 'Migu PC API Error' })

  const list = await Promise.all(
    response
      .filter((item: any) => item?.contentId)
      .map(async (item: any) => {
        // 歌手列表处理
        const singerList = item.singerList || []
        const singer = singerList.map((s: any) => s.name).join('/') || '未知艺术家'

        // 封面图（相对路径补全域名）
        const img = item.img2 || item.img3 || item.img1 || ''
        const cover = img && !/^https?:/.test(img) ? `https://d.musicapp.migu.cn${img}` : img
        const contentId = item.contentId

        // 音质格式列表
        const formats = item.audioFormats?.map((f: any) => f.formatType) || ['PQ']

        return {
          singer,
          name: item.songName || item.name || '',
          albumName: item.album || '',
          albumId: item.albumId || '',
          source: 'mg',
          interval: formatPlayTime(item.duration || 0),
          duration: item.duration || 0,
          songmid: contentId,
          copyrightId: item.copyrightId || '',
          ringToneId: item.ringToneId || '',
          ringCopyrightId: item.ringCopyrightId || '',
          isVip: isVipSong(item),
          img: cover,
          lrc: item.lrcUrl || null,
          mrcUrl: item.mrcurl || null,
          types: formats,
          _types: {},
          typeUrl: {}
        }
      })
  )

  return {
    list,
    // v5 接口无 total 字段，按当前页数量推算（满页则视为还有下一页）
    total: list.length < limit ? (page - 1) * limit + list.length : page * limit + 1
  }
}

/** 请求移动端搜索接口单页 */
async function fetchMobilePage(str: string, page: number) {
  const response: any = await $fetch('https://app.c.nf.migu.cn/bmw/search/song/v1.0', {
    params: {
      pageNo: page,
      text: str,
      pageSize: MOBILE_PAGE_SIZE
    },
    timeout: 10000
  })

  if (!response?.data) {
    throw createError({ statusCode: 502, message: 'Migu Mobile API Error' })
  }
  return response.data
}

/** 移动端歌曲条目映射 */
async function mapMobileItem(item: any) {
  const song = item?.song
  if (!song?.contentId) return null

  // 歌手列表处理
  const singerList = song.singerList || []
  const singer = singerList.map((s: any) => s.name).join('/') || '未知艺术家'

  // 封面图（相对路径补全域名）
  const img = song.img2 ? `https://d.musicapp.migu.cn${song.img2}` : ''
  const contentId = song.contentId

  // 音质格式列表
  const formats = song.audioFormats?.map((f: any) => f.formatType) || ['PQ']

  return {
    singer,
    name: song.songName || '',
    albumName: song.album || '',
    albumId: song.albumId || '',
    source: 'mg',
    interval: formatPlayTime(song.duration || 0),
    duration: song.duration || 0,
    songmid: contentId,
    copyrightId: song.copyrightId || '',
    ringToneId: song.ringToneId || '',
    ringCopyrightId: song.ringCopyrightId || '',
    isVip: isVipSong(song),
    img: img,
    lrc: song.lrcUrl || null,
    mrcUrl: null,
    types: formats,
    _types: {},
    typeUrl: {}
  }
}

/**
 * 咪咕移动端搜索接口（app.c.nf.migu.cn，海外服务器可访问）
 * 上游固定每页 20 条，按 offset 取页并拼接，避免 limit 大于 20 时丢结果或分页错位
 */
async function searchMobile(str: string, page: number, limit: number) {
  const offset = Math.max(0, (page - 1) * limit)
  const startPage = Math.floor(offset / MOBILE_PAGE_SIZE) + 1
  const skip = offset % MOBILE_PAGE_SIZE
  const rawItems: any[] = []
  let hasNext = false
  let mobilePage = startPage

  while (rawItems.length < limit && mobilePage < startPage + 10) {
    const data = await fetchMobilePage(str, mobilePage)
    const pageItems = Array.isArray(data.items) ? data.items : []
    const sliced = mobilePage === startPage ? pageItems.slice(skip) : pageItems
    rawItems.push(...sliced)
    hasNext = data.hasNext === true
    if (!hasNext || pageItems.length === 0) break
    mobilePage++
  }

  const list = (
    await Promise.all(rawItems.slice(0, limit).map((item) => mapMobileItem(item)))
  ).filter((item): item is NonNullable<typeof item> => item !== null)

  return {
    list,
    total: hasNext ? page * limit + 1 : offset + list.length
  }
}

/** 咪咕搜索：移动端接口优先，失败或无结果时回退网页 v5 接口。 */
export async function searchMiguSongs(str: string, page: number, limit: number) {
  try {
    const mobileResult = await searchMobile(str, page, limit)
    if (mobileResult.list.length > 0) return mobileResult
    try {
      return await searchPC(str, page, limit)
    } catch (pcErr) {
      console.warn('[native_mg] 咪咕网页 v5 接口请求失败，返回移动端空结果:', pcErr)
      return mobileResult
    }
  } catch (err) {
    console.warn('[native_mg] 咪咕移动端接口请求失败，回退到网页 v5 接口:', err)
    return await searchPC(str, page, limit)
  }
}
