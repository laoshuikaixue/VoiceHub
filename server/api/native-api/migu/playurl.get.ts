import { openNetwork, requestNetwork } from '~~/server/utils/music-source-plugins/network'
import { getServerLocation } from '~~/server/utils/geo'
import {
  convertMiguRingtoneUrlToSongUrl,
  getMiguSongMeta,
  normalizeMiguCdnUrl
} from '~~/server/utils/migu-song-meta'

const STRATEGY_TIMEOUT_MS = 8000
const STRATEGY_MAX_BYTES = 1024 * 1024
const PROBE_TIMEOUT_MS = 5000
const PROBE_MAX_BYTES = 64 * 1024

// 咪咕 listenSong 302 接口：非 VIP 普通音质直接返回跳转链接，高音质解析后升级
const LISTEN_SONG_BASE = 'https://app.pd.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do'
const LISTEN_SONG_TIMEOUT_MS = 4000

// 将 PQ 基础链接的路径替换为高音质资源路径
function upgradeUrl(url: string, quality: string) {
  let upgraded: string
  switch (quality) {
    case 'HQ':
      upgraded = url.replace('MP3_128_16_Stero', 'MP3_320_16_Stero')
      break
    case 'SQ':
      upgraded = url.replace('标清高清/MP3_128_16_Stero', '歌曲下载/flac').replace('.mp3', '.flac')
      break
    case 'ZQ':
    case 'ZQ24':
      upgraded = url.replace('标清高清/MP3_128_16_Stero', '歌曲下载/flac_24bit').replace('.mp3', '.flac')
      break
    case 'PQ':
    default:
      return url
  }
  // 路径片段未命中时替换不生效，实际仍为基础音质，记录日志便于排查
  if (upgraded === url) {
    console.warn(`[migu/playurl.get] 音质升级未命中（目标 ${quality}），回退为基础音质链接`)
  }
  return upgraded
}

// 高音质资源可能缺失（404），按降级链逐级回退：ZQ24 → SQ → HQ → PQ
const QUALITY_FALLBACK_CHAIN: Record<string, string[]> = {
  ZQ24: ['ZQ24', 'SQ', 'HQ', 'PQ'],
  ZQ: ['ZQ24', 'SQ', 'HQ', 'PQ'],
  SQ: ['SQ', 'HQ', 'PQ'],
  HQ: ['HQ', 'PQ'],
  PQ: ['PQ']
}

/**
 * HEAD 探测链接可用性；走统一安全网络层，拦截私网/云元数据地址与无限重定向。
 * 网络抖动时保守视为可用，但遇到明确安全拦截时拒绝探测。
 */
async function isUrlAvailable(url: string): Promise<boolean> {
  try {
    const res = await requestNetwork(
      url,
      { method: 'HEAD', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) },
      PROBE_MAX_BYTES
    )
    return res.status >= 200 && res.status < 300
  } catch (err: any) {
    if (err?.data?.code === 'PLUGIN_NETWORK_BLOCKED') return false
    return true
  }
}

/**
 * 按降级链逐级升级并探测，返回第一个可用的链接与实际音质
 * probePq 为 true 时兜底 PQ 也需探测，全部不可用返回 null
 */
async function resolveAvailableUrl(
  baseUrl: string,
  toneFlag: string,
  probePq = false
): Promise<{ url: string; quality: string } | null> {
  const chain = QUALITY_FALLBACK_CHAIN[toneFlag] || ['PQ']
  for (const level of chain) {
    const candidate = upgradeUrl(baseUrl, level)
    if (level === 'PQ' && !probePq) {
      if (level !== toneFlag) {
        console.warn(`[migu/playurl.get] ${toneFlag} 音质链接不可用，已降级为 ${level}`)
      }
      return { url: candidate, quality: level }
    }
    if (await isUrlAvailable(candidate)) {
      if (level !== toneFlag) {
        console.warn(`[migu/playurl.get] ${toneFlag} 音质链接不可用，已降级为 ${level}`)
      }
      return { url: candidate, quality: level }
    }
  }
  return probePq ? null : { url: baseUrl, quality: 'PQ' }
}

/** 构造咪咕 listenSong 跳转链接 */
function buildListenSongUrl(contentId: string, copyrightId: string, resourceType: string) {
  const params = new URLSearchParams({
    toneFlag: 'PQ',
    channel: '0146921',
    copyrightId: copyrightId || '0',
    contentId,
    resourceType
  })
  return `${LISTEN_SONG_BASE}?${params.toString()}`
}

/** 不跟随重定向地请求 listenSong，读取原始 Location 跳转地址 */
async function requestListenSongLocation(listenUrl: string) {
  const response = await openNetwork(listenUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(LISTEN_SONG_TIMEOUT_MS),
    followRedirects: false
  })
  const status = response.statusCode || 0
  const raw = response.headers.location
  const location = Array.isArray(raw) ? raw[0] : raw
  response.destroy()
  if (typeof location === 'string' && location) return new URL(location, listenUrl).toString()
  throw new Error(`listenSong 未返回播放地址（HTTP ${status}）`)
}

/** 请求 listenSong 接口并取出跳转后的真实地址 */
async function resolveListenSongUrl(contentId: string, copyrightId: string, resourceType: string) {
  const listenUrl = buildListenSongUrl(contentId, copyrightId, resourceType)
  return await requestListenSongLocation(listenUrl)
}

function strToUtf8Bytes(str: string): Uint8Array {
  return new TextEncoder().encode(str)
}

function utf8Bytes2str(bs: Uint8Array): string {
  const a: string[] = []
  for (const b of bs) {
    if (b < 16) {
      a.push(String.fromCharCode(b))
    } else { 
      a.push('%'); a.push(b.toString(16));
    }
  }; return decodeURIComponent(a.join(''))
}

function decode(e: Uint8Array, t: string) {
  if (0 == t.length) return null;
  const n = e.length;
  if (n < 4) return null;
  if (171 != e[0] || 205 != e[1]) return null;
  if (1 != e[2]) return null;
  const r = e[3]!
  const o = strToUtf8Bytes(t)
  const a = o.length
  const i = new Uint8Array(n - 4)
  for (let c = 4, s = 0; c < n; c++, s++)
    i[s] = e[c]! + r - o[s % a]!
  return i
}

async function mr(ab: ArrayBuffer): Promise<any> {
  const u8 = new Uint8Array(ab), dd = decode(u8, 'Jk8qzuePiJ1qE3mDYhLQ3T73DtDoAhLP')
  if (!dd) throw new Error('解密失败')
  const j = utf8Bytes2str(dd)
  return JSON.parse(j)
}

/** 国内走 H5 v2.4 取链，再按降级链升级音质 */
async function resolveH5V24Url(contentId: string, toneFlag: string): Promise<{ url: string; quality: string } | null> {
  const headers = {
    'birth': 'h5page',
    'channel': '014X031',
    'Referer': 'https://y.migu.cn/',
    'location-data': '30.6698676660,104.1229614820',
    'location-info': '',
  },
  // 匿名请求上游仅提供基础音质，固定以 PQ 取链后再本地升级路径
  encodedContentId = encodeURIComponent(contentId),
  params = `contentId=${encodedContentId}&copyrightId=&resourceType=2&netType=01&toneFlag=PQ&scene=&lowerQualityContentId=${encodedContentId}`;
  const res = await requestNetwork(
    `http://c.musicapp.migu.cn/strategy/listen-url/h5/v2.4?${params}`,
    { headers, signal: AbortSignal.timeout(STRATEGY_TIMEOUT_MS) },
    STRATEGY_MAX_BYTES
  )
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`)

  const data = await mr(res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.byteLength));
  let url = decodeURIComponent(data?.data?.url ?? '');
  if (!url) return null
  // 移除查询参数后统一为 https 避免混合内容拦截，再按降级链升级并探测可用性
  url = (url.split('?')[0] as string).replace(/^http:\/\//, 'https://');
  return await resolveAvailableUrl(url, toneFlag)
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const contentId = typeof query.contentId === 'string' ? query.contentId.trim() : ''
  // 白名单校验，非法值回退为基础音质
  const VALID_TONE_FLAGS = ['PQ', 'HQ', 'SQ', 'ZQ', 'ZQ24']
  const toneFlag = VALID_TONE_FLAGS.includes(query.toneFlag as string) ? (query.toneFlag as string) : 'PQ';
  let isVip = ['1', 'true'].includes(String(query.isVip ?? '').toLowerCase())
  let copyrightId = typeof query.copyrightId === 'string' ? query.copyrightId.trim() : ''
  let ringToneId = typeof query.ringToneId === 'string' ? query.ringToneId.trim() : ''

  if (!contentId) throw createError({ statusCode: 400, message: 'Missing contentId' });

  // 曲库歌曲不带 VIP 元数据，缺少字段时向上游补查
  if (!copyrightId || !ringToneId) {
    const meta = await getMiguSongMeta(contentId)
    if (meta) {
      isVip = isVip || meta.isVip
      copyrightId = copyrightId || meta.copyrightId
      ringToneId = ringToneId || meta.ringToneId
    }
  }

  try {
    // 非 VIP：标准音质直接返回 listenSong 302 地址由客户端重定向；
    // 高音质先取普通音质链接，再按降级链升级路径
    if (!isVip) {
      if (toneFlag === 'PQ') {
        return {
          success: true,
          url: buildListenSongUrl(contentId, copyrightId, '2'),
          quality: 'PQ',
          source: 'migu'
        }
      }
      try {
        const baseUrl = await resolveListenSongUrl(contentId, copyrightId, '2')
        const resolved = await resolveAvailableUrl(normalizeMiguCdnUrl(baseUrl), toneFlag, true)
        if (!resolved) throw new Error('高音质链接均不可用')
        return {
          success: true,
          url: resolved.url,
          quality: resolved.quality,
          source: 'migu'
        }
      } catch (err) {
        console.warn('[migu/playurl.get] 非 VIP 高音质升级失败，回退为 302 标准音质链接:', err)
        return {
          success: true,
          url: buildListenSongUrl(contentId, copyrightId, '2'),
          quality: 'PQ',
          source: 'migu'
        }
      }
    }

    // VIP：国内走 H5 v2.4；境外用 ringToneId 取彩铃链接并转换为目标歌曲音质路径
    const location = await getServerLocation()
    if (!location.isInChina) {
      try {
        const ringUrl = await resolveListenSongUrl(ringToneId || contentId, copyrightId, '0')
        const pqUrl = convertMiguRingtoneUrlToSongUrl(ringUrl)
        const resolved = await resolveAvailableUrl(pqUrl, toneFlag, true)
        if (!resolved) {
          console.warn('[migu/playurl.get] 境外 VIP 彩铃转换后的链接不可用，交由上层回退第三方音源')
          return {
            success: false,
            url: '',
            source: 'migu'
          }
        }
        return {
          success: true,
          url: resolved.url,
          quality: resolved.quality,
          source: 'migu'
        }
      } catch (err) {
        console.warn('[migu/playurl.get] 境外 VIP 彩铃转换取链失败，交由上层回退第三方音源:', err)
        return {
          success: false,
          url: '',
          source: 'migu'
        }
      }
    }

    const resolved = await resolveH5V24Url(contentId, toneFlag)
    if (!resolved) {
      return {
        success: false,
        url: '',
        source: 'migu'
      }
    }

    return {
      success: true,
      url: resolved.url,
      // 实际提供的音质（高音质资源缺失时会低于请求值）
      quality: resolved.quality,
      source: 'migu'
    }
  } catch (err: any) {
    console.error('[migu/playurl.get] 获取播放链接失败:', err)
    throw createError({
      statusCode: err.statusCode || 500,
      message: '获取播放链接失败'
    })
  }
})
