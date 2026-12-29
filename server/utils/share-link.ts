/**
 * 分享链接解析：把用户粘贴的网易云/QQ音乐/B站/咪咕分享文本解析为平台与歌曲标识。
 *
 * 解析规则（纯函数，无网络）：
 * - 从文本中提取 URL（含短链域名）；
 * - 按域名路由到对应音源平台；
 * - 从 URL 提取歌曲 ID（网易云 song?id=、QQ 音乐 songDetail/<mid>、B站 BV 号）；
 * - 短链仅允许跟随跳转到已知音源域名。
 */

export type SharePlatform = 'netease' | 'tencent' | 'bilibili' | 'migu'

/** 已知音源域名 → 平台键（hostname 精确或子域匹配）。 */
const SHARE_LINK_HOSTS: { domain: string; platform: SharePlatform }[] = [
  { domain: 'music.163.com', platform: 'netease' },
  { domain: '163cn.tv', platform: 'netease' },
  { domain: 'c6.y.qq.com', platform: 'tencent' },
  { domain: 'y.qq.com', platform: 'tencent' },
  { domain: 'b23.tv', platform: 'bilibili' },
  { domain: 'bilibili.com', platform: 'bilibili' },
  { domain: 'h5.nf.migu.cn', platform: 'migu' },
  { domain: 'music.migu.cn', platform: 'migu' },
  { domain: 'c.migu.cn', platform: 'migu' }
]

/** 需要跟随跳转才能拿到歌曲标识的入口域名（hostname 精确匹配）。 */
const SHORT_LINK_HOSTS = new Set(['163cn.tv', 'b23.tv', 'c6.y.qq.com', 'c.migu.cn'])

/** 短链跟随跳转的最大次数（163cn.tv、b23.tv 都是一次跳转）。 */
const SHORT_LINK_MAX_REDIRECTS = 3

/** 从任意文本中提取第一个 http(s) 链接。 */
export function extractShareUrl(text: unknown): string | null {
  const raw = String(text ?? '')
  const match = raw.match(/https?:\/\/[^\s"'<>「」【】，。；！？、]+/i)
  return match ? match[0] : null
}

/** 解析 URL 的 hostname；非 http(s) 或非法 URL 返回 null。 */
function parseHttpHostname(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.hostname.toLowerCase()
  } catch {
    return null
  }
}

/** 某个 hostname 归属的音源平台；未知返回 null。 */
function platformFromHostname(hostname: string): SharePlatform | null {
  for (const { domain, platform } of SHARE_LINK_HOSTS) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) return platform
  }
  return null
}

/** 判断分享文本是否可路由到已知音源平台（按首个链接的 hostname 判定，防路径伪造）。 */
export function detectSharePlatform(text: unknown): SharePlatform | null {
  const url = extractShareUrl(text)
  if (!url) return null
  const hostname = parseHttpHostname(url)
  return hostname ? platformFromHostname(hostname) : null
}

/** 从网易云链接提取歌曲 ID（song?id=、/song/123、/outchain/2/123）。 */
export function extractNeteaseSongId(url: string): string | null {
  return url.match(/\/outchain\/2\/(\d+)/)?.[1] ??
    url.match(/\/song\?(?:[^#]*?&)?id=(\d+)/)?.[1] ??
    url.match(/\/song\/(\d+)/)?.[1] ??
    null
}

/** 从 QQ 音乐链接提取歌曲标识（songDetail/<mid>、songid= 或 songmid=）。 */
export function extractTencentSongId(url: string): string | null {
  return url.match(/[?&]song(?:id|mid)=([\w-]+)/i)?.[1] ??
    url.match(/\/songDetail\/([\w-]+)/i)?.[1] ??
    url.match(/\/song\/([\w-]+)/i)?.[1] ??
    null
}

/** 从 B站链接提取 BV 号（b23.tv 短链没有 BV，由调用方跟随跳转后再取）。 */
export function extractBilibiliBvid(url: string): string | null {
  return url.match(/\/video\/(BV[\w]+)/i)?.[1] ??
    url.match(/[?&]bvid=(BV[\w]+)/i)?.[1] ??
    null
}

/** 从咪咕分享链接提取歌曲 ID（h5.nf.migu.cn/song-new/?id=xxx 或 music.migu.cn 歌曲路径）。 */
export function extractMiguSongId(url: string): string | null {
  try {
    const parsed = new URL(url)
    const hostname = parsed.hostname.toLowerCase()
    if (hostname !== 'h5.nf.migu.cn' && hostname !== 'music.migu.cn') return null
    const pathId = parsed.pathname.match(/\/(?:music\/)?song\/(\d+)/)?.[1]
    if (pathId) return pathId
    if (parsed.pathname.includes('/song-new/')) {
      const id = parsed.searchParams.get('id') || parsed.searchParams.get('contentId')
      return id && /^\d+$/.test(id) ? id : null
    }
    return null
  } catch {
    return null
  }
}

/** 是否短链入口域名（hostname 精确匹配，需跟随跳转才能拿到歌曲标识）。 */
export function isShortLink(url: string): boolean {
  const hostname = parseHttpHostname(url)
  return hostname !== null && SHORT_LINK_HOSTS.has(hostname)
}

/** 短链跳转是否允许跟随：目标必须是 http(s) 且属于已知音源域名。 */
export function isTrustedShareHost(url: string): boolean {
  const hostname = parseHttpHostname(url)
  return hostname !== null && platformFromHostname(hostname) !== null
}

/** 跟随短链跳转拿到最终 URL（手动逐跳，只允许跳往已知音源域名，防 SSRF）。 */
export async function followShortLink(url: string): Promise<string> {
  let current = url
  for (let hop = 0; hop < SHORT_LINK_MAX_REDIRECTS && isShortLink(current); hop += 1) {
    let response: Response
    try {
      response = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(8000) })
    } catch {
      // DNS 失败/超时/连接重置：按已得到的 URL 继续，交给后续解析处理
      break
    }
    const location = response.headers.get('location')
    // 3xx 响应体不会被消费，取消以释放连接资源
    void response.body?.cancel().catch(() => {})
    if (!location) break
    let next: string
    try {
      next = new URL(location, current).toString()
    } catch {
      break
    }
    if (!isTrustedShareHost(next) || next === current) break
    current = next
  }
  return current
}
