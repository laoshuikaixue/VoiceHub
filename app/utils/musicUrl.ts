import { useAudioQuality } from '~/composables/useAudioQuality'
import { useMusicSources } from '~/composables/useMusicSources'
import { useChkszSource } from '~/composables/useChkszSource'
import { getVkeysIdParam } from '~/utils/musicSources'
import { parseBilibiliId } from '~/utils/bilibiliSource'
import { isPluginPlatform } from '~/utils/pluginPlatform'
import { PLATFORM_AUTHORIZED_PLATFORMS } from '~/utils/platforms'
import { isPlaybackUrlInvalid } from '~/utils/invalidPlaybackUrls'
import { persistQqMusicCookie, clearQqMusicLoginState, QQ_MUSIC_COOKIE_KEY } from '~/utils/qqCookie'
import { resolvePluginUrl } from '~/utils/pluginResolver'
import { getExpectedDurationSeconds, isPreviewAudioUrl, PREVIEW_PRONE_PLATFORMS } from '~/utils/preview-duration'
import { useServerErrors } from '~/composables/useLocaleText'
import { shallowReactive } from 'vue'
import { isStoragePlayback, resolveStoragePlayback } from '~/utils/storage-playback'
import { getSyncedTimestamp } from '~/composables/useSyncedTime'

/**
 * 动态获取音乐播放URL
 * @param platform 音乐平台 ('netease' | 'tencent')
 * @param musicId 音乐ID
 * @param playUrl 用户提供的播放链接（可选）
 * @param options 额外选项，例如 { unblock: boolean, quality: number }
 * @returns Promise<string | null> 返回播放URL或null
 */
export type MusicUrlResolveOptions = {
  unblock?: boolean
  quality?: number | string
  mediaId?: string
  excludeSources?: string[]
  /** 恢复播放时仅重取指定内置音源，不触发其他来源。 */
  onlySource?: string
  ignoreProvidedUrl?: boolean
  /** 播放链路传入：受授权控制的音源忽略调用方带来的链接，按当前登录态重新取链 */
  preferPlatformResolve?: boolean
  musicInfo?: MusicTrackMeta
  songId?: number
  selectionToken?: string
  /** 下载链路：禁止试听片段兜底，无完整版时直接抛错 */
  strictComplete?: boolean
}

/**
 * 歌曲元信息
 */
export type MusicTrackMeta = {
  name?: string
  artist?: string
  album?: string
  // 原始搜索结果或 DB 记录；插件音源的 getMediaSource 可能依赖搜索期的平台特有字段
  rawItem?: unknown
}

export type MusicUrlResolveResult = {
  url: string | null
  source?: string
  normalizedMusicId?: string
  idType?: string
  actualQuality?: string | null
  expiresAt?: number
}

export const INVALID_QQ_AUDIO_URL_SUFFIX = '/2149972737147268278.mp3'

// 星海音源（咪咕备用通道）：由国内服务器代理获取链接，规避咪咕对海外 IP 的屏蔽
const XINGHAI_BASE_URL = 'https://yy.zddyr.top/lx/api/'
// 星海播放链接缓存（10 分钟），规避星海后端每分钟 10 次的限流
const XINGHAI_CACHE_TTL = 10 * 60 * 1000
// 星海请求滑动窗口限流（60 秒内最多 8 次，留余量规避后端 10 次/分钟限制）
const XINGHAI_RATE_LIMIT_MAX = 8
const XINGHAI_RATE_LIMIT_WINDOW = 60 * 1000
const xinghaiUrlCache = new Map<string, { url: string; expireAt: number }>()
// 同 key 请求合并，避免并发重复请求
const xinghaiInflight = new Map<string, Promise<string | null>>()
// 最近请求时间戳（滑动窗口限流）
const xinghaiRequestTimes: number[] = []

/**
 * 通过星海音源获取咪咕播放链接
 */
const miguQuality = {
  // 音质数值 → 服务端 toneFlag 映射
  flagMap: { 1: 'PQ', 2: 'HQ', 3: 'SQ', 4: 'ZQ24' } as Record<number, string>,
  upgradeUrl(url: string, flag: number) {
    url = decodeURIComponent(url)
    switch (flag) {
      case 2: //HQ
        return url.replace('MP3_128_16_Stero', 'MP3_320_16_Stero')
      case 3: //SQ
        return url.replace('标清高清/MP3_128_16_Stero', '歌曲下载/flac').replace('.mp3', '.flac')
      case 4: //ZQ24 / ZQ
        return url
          .replace('标清高清/MP3_128_16_Stero', '歌曲下载/flac_24bit')
          .replace('.mp3', '.flac')
      case 1:
      default:
        return url
    }
  },
  // 高音质资源可能缺失（404），按降级链逐级回退：ZQ24 → SQ → HQ → PQ
  fallbackChain: { 4: [4, 3, 2, 1], 3: [3, 2, 1], 2: [2, 1], 1: [1] } as Record<number, number[]>,
  /**
   * 按降级链逐级升级并探测，返回第一个可用的链接
   */
  async resolveAvailableUrl(rawUrl: string, flag: number): Promise<string> {
    const base = decodeURIComponent(rawUrl)
    const chain = this.fallbackChain[flag] || [1]
    for (const level of chain) {
      const candidate = this.upgradeUrl(rawUrl, level)
      // PQ 为接口直出链接，无需探测
      if (level === 1 || (await isMiguUrlAvailable(candidate))) {
        if (level !== flag) {
          console.warn(`[musicUrl] 咪咕 ${flag} 音质链接不可用，已降级为 ${level}`)
        }
        return candidate
      }
    }
    return base
  }
}

/**
 * HEAD 探测链接可用性；跨域受限或网络异常时保守视为可用，避免误降级
 */
async function isMiguUrlAvailable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) })
    return res.ok
  } catch {
    return true
  }
}

const fetchXinghaiMiguUrl = async (
  contentId: string,
  meta?: MusicTrackMeta,
  miguFlag?: number
): Promise<string | null> => {
  // 缓存需区分音质，避免不同音质请求互相命中返回错误音质的链接
  const cacheKey = `migu:${contentId}:${miguFlag || 1}`
  const cached = xinghaiUrlCache.get(cacheKey)
  if (cached && cached.expireAt > Date.now()) {
    return cached.url
  }

  // 清理过期缓存条目，避免无界增长
  const now = Date.now()
  for (const [key, entry] of xinghaiUrlCache) {
    if (entry.expireAt <= now) {
      xinghaiUrlCache.delete(key)
    }
  }

  // 并发合并：同一歌曲的并发请求只发一次
  const inflight = xinghaiInflight.get(cacheKey)
  if (inflight) {
    return inflight
  }

  // 滑动窗口限流：超限时直接失败，避免触发星海 429
  const windowStart = now - XINGHAI_RATE_LIMIT_WINDOW
  while (xinghaiRequestTimes.length > 0 && xinghaiRequestTimes[0] < windowStart) {
    xinghaiRequestTimes.shift()
  }
  if (xinghaiRequestTimes.length >= XINGHAI_RATE_LIMIT_MAX) {
    console.warn('[musicUrl] 星海音源请求过于频繁，跳过本次请求')
    return null
  }

  const promise = (async (): Promise<string | null> => {
    try {
      xinghaiRequestTimes.push(Date.now())
      const params: Record<string, string> = {
        source: 'migu',
        songmid: contentId,
        quality: '128k'
      }
      if (meta?.name) params.name = meta.name
      if (meta?.artist) params.singer = meta.artist
      if (meta?.album) params.albumName = meta.album

      const query = Object.entries(params)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&')
      const response: any = await $fetch(`${XINGHAI_BASE_URL}?${query}`, {
        timeout: 8000
      })

      if (response?.code === 200 && response?.url) {
        let url = await miguQuality.resolveAvailableUrl(response.url.split('?')[0], miguFlag || 1)
        if (url.startsWith('http://')) {
          url = url.replace('http://', 'https://')
        }
        xinghaiUrlCache.set(cacheKey, { url, expireAt: Date.now() + XINGHAI_CACHE_TTL })
        return url
      }
    } catch (error) {
      console.warn('[musicUrl] 星海音源获取咪咕播放链接失败:', error)
    }
    return null
  })()

  xinghaiInflight.set(cacheKey, promise)
  promise.finally(() => {
    xinghaiInflight.delete(cacheKey)
  })
  return promise
}

const musicUrlSourceCache = new Map<string, string>()
const musicUrlExpiryCache = new Map<string, number>()
const musicUrlQualityCache = shallowReactive(new Map<string, string | null | undefined>())
// 每次解析都会产生新地址（插件代理票据各不相同），需设上限否则长时间播放会无界增长
const MUSIC_URL_SOURCE_CACHE_SIZE = 200

const normalizeCacheUrl = (url: string) => {
  return url.trim().replace(/^http:\/\//, 'https://')
}

export const isKnownInvalidQqAudioUrl = (url: string | null | undefined) => {
  if (!url) return false
  const normalizedUrl = normalizeCacheUrl(url)
  const urlWithoutParams = normalizedUrl.split('?')[0].split('#')[0]
  return urlWithoutParams.endsWith(INVALID_QQ_AUDIO_URL_SUFFIX)
}

/** 接受一个解析结果：播放端已确认无效的地址直接丢弃，让链路继续尝试其它来源 */
const acceptResult = (url: string, source: string, actualQuality?: string | null, expiresAt?: number): MusicUrlResolveResult | null => {
  if (isPlaybackUrlInvalid(url)) {
    console.warn(`[musicUrl] 跳过已知无效地址（来源 ${source}）`)
    return null
  }
  if (expiresAt !== undefined && expiresAt <= getSyncedTimestamp()) return null
  rememberMusicUrlSource(url, source, actualQuality, expiresAt)
  return { url, source, actualQuality, expiresAt }
}

const rememberMusicUrlSource = (url: string | null | undefined, source?: string, actualQuality?: string | null, expiresAt?: number) => {
  if (!url || !source) return
  const key = normalizeCacheUrl(url)
  if (typeof expiresAt === 'number' && Number.isFinite(expiresAt)) musicUrlExpiryCache.set(key, expiresAt)
  else musicUrlExpiryCache.delete(key)
  musicUrlSourceCache.set(key, source)
  if (import.meta.client) musicUrlQualityCache.set(normalizeCacheUrl(url), actualQuality)
  // 插件代理模式下缓存的是相对地址，而 <audio>.currentSrc 是绝对地址，两者都登记失败回退才找得到来源
  if (import.meta.client && url.startsWith('/')) {
    const absoluteKey = normalizeCacheUrl(new URL(url, window.location.origin).href)
    musicUrlSourceCache.set(absoluteKey, source)
    musicUrlQualityCache.set(absoluteKey, actualQuality)
    if (musicUrlExpiryCache.has(key)) musicUrlExpiryCache.set(absoluteKey, musicUrlExpiryCache.get(key)!)
    else musicUrlExpiryCache.delete(absoluteKey)
  }
  while (musicUrlSourceCache.size > MUSIC_URL_SOURCE_CACHE_SIZE) {
    const oldest = musicUrlSourceCache.keys().next().value!
    musicUrlSourceCache.delete(oldest)
    musicUrlQualityCache.delete(oldest)
    musicUrlExpiryCache.delete(oldest)
  }
}

export const isMusicUrlExpired = (url: string | null | undefined): boolean => {
  const deadline = url ? musicUrlExpiryCache.get(normalizeCacheUrl(url)) : undefined
  return deadline !== undefined && deadline <= getSyncedTimestamp()
}

export const getCachedMusicUrlQuality = (url: string | null | undefined) =>
  url ? musicUrlQualityCache.get(normalizeCacheUrl(url)) : undefined

export const getCachedMusicUrlSource = (url: string | null | undefined) => {
  if (!url) return null
  return musicUrlSourceCache.get(normalizeCacheUrl(url)) || null
}

// 官方链路失败后的登录态复验 in-flight 去重，避免连续切歌重复发校验请求
let qqLoginRecheckPromise: Promise<void> | null = null

/**
 * 官方链路解析失败后用后端复验 QQ 登录态（含续期）：
 * 续期成功回传的新 Cookie 落盘复用；确认失效则清除本地登录态并广播登出
 */
const revalidateQqLoginAfterFailure = (): Promise<void> => {
  if (qqLoginRecheckPromise) return qqLoginRecheckPromise

  qqLoginRecheckPromise = (async () => {
    try {
      const cookie =
        typeof window !== 'undefined' ? localStorage.getItem(QQ_MUSIC_COOKIE_KEY) : null
      if (!cookie) return
      const res: any = await $fetch('/api/native-api/qq/check-cookie', {
        method: 'POST',
        body: { cookie }
      })
      const data = res?.data || {}
      if (data.cookie) persistQqMusicCookie(data.cookie)
      if (data.valid === false) clearQqMusicLoginState()
    } catch {
      // 网络异常不属于登录失效，保留本地状态
    } finally {
      qqLoginRecheckPromise = null
    }
  })()

  return qqLoginRecheckPromise
}

export async function getMusicUrlResult(
  platform: string,
  musicId: string | number,
  playUrl?: string,
  options?: MusicUrlResolveOptions
): Promise<MusicUrlResolveResult> {
  const storedSong = options?.musicInfo?.rawItem
  if (isStoragePlayback(storedSong)) {
    return { url: await resolveStoragePlayback(storedSong, options?.ignoreProvidedUrl === true), source: 'storage' }
  }
  // 如果用户提供了播放链接，优先使用
  if (!options?.ignoreProvidedUrl && !options?.onlySource && playUrl && playUrl.trim()) {
    return {
      url: playUrl.trim(),
      source: 'play-url'
    }
  }

  // 如果没有playUrl，但platform或musicId为空或无效，则无法获取播放链接
  if (
    !platform ||
    !musicId ||
    platform === 'unknown' ||
    platform === '' ||
    musicId === null ||
    musicId === ''
  ) {
    throw new Error('缺少音乐平台或音乐ID信息')
  }

  const { getQuality } = useAudioQuality()
  const { getChkszMusicUrl, hasChkszKey } = useChkszSource()

  // 优先使用 options 中的 quality，否则使用全局设置
  const quality = options?.quality !== undefined ? options.quality : getQuality(platform)

  // 完整性门禁：已知存在试听的平台预检候选链接时长，试听片段跳过让链路继续找完整版
  const expectedDurationSeconds = getExpectedDurationSeconds(options?.musicInfo)
  const previewProne = import.meta.client && PREVIEW_PRONE_PLATFORMS.includes(platform) && expectedDurationSeconds > 0
  let previewFallback: MusicUrlResolveResult | null = null
  const acceptComplete = async (
    url: string,
    source: string,
    actualQuality?: string | null,
    extra?: Partial<Pick<MusicUrlResolveResult, 'normalizedMusicId' | 'idType' | 'expiresAt'>>
  ): Promise<MusicUrlResolveResult | null> => {
    if (previewProne && await isPreviewAudioUrl(url, expectedDurationSeconds)) {
      if (extra?.expiresAt !== undefined && extra.expiresAt <= getSyncedTimestamp()) return null
      console.warn(`[musicUrl] 跳过试听或不可解码片段（来源 ${source}），继续寻找完整版`)
      previewFallback = { url, source, actualQuality, ...extra }
      return null
    }
    const accepted = acceptResult(url, source, actualQuality, extra?.expiresAt)
    return accepted ? { ...accepted, ...extra } : null
  }

  const { getSongUrl } = useMusicSources()
  if (options?.onlySource && !(platform === 'tencent' && options.onlySource === 'qq-official')) {
    if (isPluginPlatform(platform) || options.excludeSources?.includes(options.onlySource)) return { url: null }
    const result = await getSongUrl(musicId, Number(quality), platform, undefined, options)
    if (!result.success || !result.url || result.source !== options.onlySource) return { url: null }
    return await acceptComplete(result.url, result.source, result.actualQuality, { expiresAt: result.expiresAt }) || { url: null }
  }

  // ChKSz 音源（用户自配 apikey）：非 VIP 登录态下最优先，VIP 登录态下官方链路之后的次优先
  const isExcluded = (source: string) => (options?.excludeSources || []).includes(source)
  const tryChksz = async (chkszQuality: number | string): Promise<MusicUrlResolveResult | null> => {
    if (!hasChkszKey() || isExcluded('chksz')) {
      return null
    }
    const chkszUrl = await getChkszMusicUrl(platform, musicId, chkszQuality)
    if (chkszUrl) {
      return await acceptComplete(chkszUrl, 'chksz')
    }
    return null
  }

  if (isPluginPlatform(platform)) {
    const result = await resolvePluginUrl(platform, musicId, quality, options)
    if (result?.url) {
      rememberMusicUrlSource(result.url, result.source)
      return result
    }
    const { localize } = useServerErrors()
    const message = localize({ data: { code: 'PLUGIN_RESOLVE_FAILED' } })
    const resolveError: Error & { data?: { code: string } } = new Error(message)
    // 附带错误码，让遥测过滤不依赖界面语言
    resolveError.data = { code: 'PLUGIN_RESOLVE_FAILED' }
    throw resolveError
  }

  const tryPlugins = async () => {
    try {
      const result = await resolvePluginUrl(platform, musicId, quality, options)
      if (result?.url) return await acceptComplete(result.url, result.source)
    } catch (error) { console.warn('[musicUrl] 插件解析阶段失败', error) }
    return null
  }

  if (platform === 'tencent') {
    const normalizedQuality = Number(quality)
    const qualityCandidates = [Number.isNaN(normalizedQuality) ? 8 : normalizedQuality]
    const excludedSources = new Set(options?.excludeSources || [])
    const qqMusicCookie =
      typeof window !== 'undefined'
        ? window.localStorage.getItem('qq_music_cookie') || undefined
        : undefined
    const requestBackendResolve = async (
      strategy: 'official-first' | 'aggregator' = 'aggregator'
    ) => {
      const response: any = await $fetch('/api/music/resolve-url', {
        method: 'POST',
        retry: 0,
        timeout: 20000,
        body: {
          platform,
          musicId: String(musicId),
          quality,
          mediaId: options?.mediaId,
          name: options?.musicInfo?.name,
          artist: options?.musicInfo?.artist,
          playUrl: options?.ignoreProvidedUrl || options?.onlySource ? undefined : playUrl,
          cookie: qqMusicCookie,
          excludeSources: [...excludedSources],
          strategy
        }
      })

      // 服务端可能已用 refresh_token 续期，落盘新 Cookie 供后续请求复用
      if (response?.cookie) persistQqMusicCookie(response.cookie)

      if (response?.success && response?.url) {
        if (platform === 'tencent' && qqMusicCookie && response.authUsed === false) {
          console.warn('[musicUrl] 已检测到 QQ 音乐本地登录态，但后端解析未使用登录 Cookie')
        }
        const accepted = await acceptComplete(response.url, response.source, undefined, {
          normalizedMusicId: response.normalizedMusicId,
          idType: response.idType
        })
        if (accepted) return accepted
      }

      throw new Error(response?.message || 'QQ音乐播放链接解析失败')
    }

    if (options?.onlySource === 'qq-official') {
      if (!qqMusicCookie || excludedSources.has('qq-official')) return { url: null }
      return await requestBackendResolve('official-first')
    }

    // 有登录态就优先后端用用户 Cookie 走官方链路，权限不足时上游会拒绝并继续降级第三方
    if (qqMusicCookie && !excludedSources.has('qq-official')) {
      try {
        return await requestBackendResolve('official-first')
      } catch (error: any) {
        console.warn('[musicUrl] QQ 官方登录态解析失败，降级第三方音源:', error?.message || error)
        // 被限流不是登录态过期，不能因此清除本地登录态；降级链继续尝试前端直连音源
        const status = error?.statusCode ?? error?.status
        if (status !== 429) {
          await revalidateQqLoginAfterFailure()
        }
      }
    }

    // ChKSz 音源：VIP 官方之后的次优先，非 VIP/未登录时为最优先
    const chkszResult = await tryChksz(qualityCandidates[0])
    if (chkszResult) {
      return chkszResult
    }

    // v3 负责探测歌曲支持的音质，播放链接仍由 v2 获取。
    if (!excludedSources.has('vkeys-v3') && !excludedSources.has('vkeys')) {
      try {
        const idParam = getVkeysIdParam('tencent', musicId)
        const infoResponse: any = await fetch(
          `https://api.vkeys.cn/music/tencent/song/info?${idParam.key}=${encodeURIComponent(idParam.value)}`,
          { signal: AbortSignal.timeout(5000) }
        ).then((response) => (response.ok ? response.json() : null))
        const qualityInfo = Array.isArray(infoResponse?.data?.qualityInfo)
          ? infoResponse.data.qualityInfo
          : []
        const selectedQuality = [...new Set([qualityCandidates[0], 8, 4, 10, 11, 14])].find(
          (candidate) =>
            qualityInfo.some(
              (item: any) => Number(item.type) === candidate && Number(item.size) > 0
            )
        )
        if (infoResponse?.code === 0 && selectedQuality !== undefined) {
          const v2Response: any = await fetch(
            `https://api.vkeys.cn/v2/music/tencent?${idParam.key}=${encodeURIComponent(idParam.value)}&quality=${selectedQuality}`,
            { signal: AbortSignal.timeout(5000) }
          ).then((response) => (response.ok ? response.json() : null))
          const url = v2Response?.data?.url
          if (v2Response?.code === 200 && url && !isKnownInvalidQqAudioUrl(String(url))) {
            const accepted = await acceptComplete(String(url), 'vkeys-v3')
            if (accepted) return accepted
          }
        }
      } catch {
        // v3 失败后继续尝试 v2。
      }
    }

    if (!excludedSources.has('vkeys')) {
      for (const candidateQuality of qualityCandidates) {
        const idParam = getVkeysIdParam('tencent', musicId)
        const vkeysUrl = `https://api.vkeys.cn/v2/music/tencent?${idParam.key}=${encodeURIComponent(idParam.value)}&quality=${candidateQuality}`

        try {
          const vkeysResp = await fetch(vkeysUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            },
            signal: AbortSignal.timeout(5000)
          })

          if (vkeysResp.ok) {
            const data = await vkeysResp.json()
            if (data.code === 200 && data.data && data.data.url) {
              let url = data.data.url
              if (url.startsWith('http://')) {
                url = url.replace('http://', 'https://')
              }
              if (isKnownInvalidQqAudioUrl(url)) {
                continue
              }
              const accepted = await acceptComplete(url, 'vkeys')
              if (accepted) return accepted
              continue
            }
          }
        } catch {
          // 该音质请求失败，继续尝试下一个音质候选
        }
      }
    }

    // 内置聚合源兜底链（玉宁熙→HelloWorld），仍属内置，先于导入插件
    try {
      return await requestBackendResolve('aggregator')
    } catch (error: any) {
      console.warn('[musicUrl] 内置聚合源解析失败，回退导入插件:', error?.message || error)
    }

    // 所有内置源失败后，才回退到导入的第三方插件源
    const pluginResult = await tryPlugins()
    if (pluginResult) return pluginResult

    // 无完整版时兜底试听片段保证可播；下载链路禁止兜底
    if (previewFallback && !options?.strictComplete) return previewFallback
    throw new Error('QQ音乐播放链接解析失败')
  }

  const isNeteasePlatform = platform === 'netease' || platform === 'netease-podcast'
  const hasNeteaseLogin =
    isNeteasePlatform &&
    typeof window !== 'undefined' &&
    !!window.localStorage.getItem('netease_cookie')
  // 仅 VIP 登录态才优先走网易官方链路，非 VIP/未登录时 ChKSz 最优先
  const isNeteaseVip =
    isNeteasePlatform &&
    typeof window !== 'undefined' &&
    window.localStorage.getItem('netease_vip') === '1'
  const neteaseOfficialFirst = hasNeteaseLogin && isNeteaseVip

  let finalMusicId = musicId
  let bilibiliCid: string | undefined

  if (platform === 'bilibili') {
    const parsed = parseBilibiliId(musicId)
    finalMusicId = parsed.bvid
    bilibiliCid = parsed.cid
  }

  const extendedOptions = {
    ...options,
    bilibiliCid,
    excludeSources: options?.excludeSources
  }

  // 非 VIP 登录态/未登录：ChKSz 音源最优先
  if (isNeteasePlatform && !neteaseOfficialFirst) {
    const chkszResult = await tryChksz(quality)
    if (chkszResult) {
      return chkszResult
    }
  }

  if (platform !== 'bilibili' && !neteaseOfficialFirst) {
    const pluginResult = await tryPlugins()
    if (pluginResult) return pluginResult
  }

  // 先使用统一组件的音源选择逻辑
  const backupResult = await getSongUrl(finalMusicId, quality, platform, undefined, extendedOptions)
  if (backupResult.success && backupResult.url) {
    const accepted = await acceptComplete(backupResult.url, backupResult.source || 'music-source', backupResult.actualQuality, { expiresAt: backupResult.expiresAt })
    if (accepted) return accepted
  }

  if (neteaseOfficialFirst) {
    const pluginResult = await tryPlugins()
    if (pluginResult) return pluginResult
  }

  // VIP 登录态官方链路失败：ChKSz 作为次优先
  if (isNeteasePlatform && neteaseOfficialFirst) {
    const chkszResult = await tryChksz(quality)
    if (chkszResult) {
      return chkszResult
    }
  }

  // 如果是 Bilibili 平台，且 getSongUrl 失败，则直接抛出错误
  if (platform === 'bilibili') {
    throw new Error(backupResult.error || '获取哔哩哔哩播放链接失败')
  }

  // 回退到 vkeys
  const normalizedQuality = Number(quality)
  const qualityCandidates = isNeteasePlatform
    ? !hasNeteaseLogin && normalizedQuality > 4
      ? [...new Set([normalizedQuality, 4])]
      : [Number.isNaN(normalizedQuality) ? 0 : normalizedQuality]
    : [Number.isNaN(normalizedQuality) ? 8 : normalizedQuality]

  const endpoint =
    platform === 'netease' || platform === 'netease-podcast'
      ? 'netease'
      : platform === 'tencent'
        ? 'tencent'
        : platform === 'migu'
          ? 'migu'
          : null

  if (!endpoint) {
    throw new Error('不支持的音乐平台')
  }

  // 咪咕音乐特殊处理
  if (platform === 'migu') {
    // 服务器位于海外时直接使用星海音源（咪咕官方接口屏蔽海外 IP）
    const { isServerInChina, checkServerLocation } = useMusicSources()
    if (isServerInChina.value === null) {
      await checkServerLocation()
    }
    if (isServerInChina.value === false) {
      const xinghaiUrl = await fetchXinghaiMiguUrl(String(musicId), options?.musicInfo, quality)
      if (xinghaiUrl) {
        rememberMusicUrlSource(xinghaiUrl, 'xinghai')
        return {
          url: xinghaiUrl,
          source: 'xinghai'
        }
      }
      throw new Error('咪咕音乐播放链接获取失败（星海音源不可用）')
    }

    try {
      // 服务端以 PQ 取链后按 toneFlag 升级音质路径，客户端不再二次处理
      const miguResponse: any = await $fetch('/api/native-api/migu/playurl', {
        params: {
          contentId: String(musicId),
          toneFlag: miguQuality.flagMap[quality as number] || 'PQ'
        },
        timeout: 10000
      })

      if (miguResponse?.success && miguResponse?.url) {
        let miguUrl = miguResponse.url
        // 与星海分支保持一致，避免 http 链接在 https 部署下被混合内容策略拦截
        if (miguUrl.startsWith('http://')) {
          miguUrl = miguUrl.replace('http://', 'https://')
        }
        rememberMusicUrlSource(miguUrl, 'migu')
        return {
          url: miguUrl,
          source: 'migu'
        }
      }
    } catch (error) {
      console.error('[musicUrl] 咪咕播放链接获取失败:', error)
    }

    // 官方接口失败时回退星海音源
    const xinghaiUrl = await fetchXinghaiMiguUrl(String(musicId), options?.musicInfo, quality)
    if (xinghaiUrl) {
      const accepted = acceptResult(xinghaiUrl, 'xinghai')
      if (accepted) return accepted
    }
    throw new Error('咪咕音乐播放链接获取失败')
  }

  for (const candidateQuality of (isExcluded('vkeys') ? [] : qualityCandidates)) {
    const idParam = getVkeysIdParam(endpoint as 'netease' | 'tencent', musicId)
    const apiUrl = `https://api.vkeys.cn/v2/music/${endpoint}?${idParam.key}=${encodeURIComponent(idParam.value)}&quality=${candidateQuality}`
    const response = await fetch(apiUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      },
      signal: AbortSignal.timeout(5000)
    })

    if (!response.ok) {
      continue
    }

    const data = await response.json()
    if (data.code === 200 && data.data && data.data.url) {
      // 将HTTP URL改为HTTPS
      let url = data.data.url
      if (url.startsWith('http://')) {
        url = url.replace('http://', 'https://')
      }
      if (endpoint === 'tencent' && isKnownInvalidQqAudioUrl(url)) {
        continue
      }
      const accepted = await acceptComplete(url, 'vkeys')
      if (accepted) return accepted
      continue
    }
  }

  // 无完整版时兜底试听片段保证可播；下载链路禁止兜底
  if (previewFallback && !options?.strictComplete) return previewFallback
  // vkeys API返回了响应但没有有效的播放链接
  throw new Error('vkeys API返回的播放链接无效')
}

export async function getMusicUrl(
  platform: string,
  musicId: string | number,
  playUrl?: string,
  options?: MusicUrlResolveOptions
): Promise<string | null> {
  const storedSong = options?.musicInfo?.rawItem
  if (isStoragePlayback(storedSong)) return resolveStoragePlayback(storedSong, options?.ignoreProvidedUrl === true)
  const providedUrl = String(playUrl || '').trim()
  if (isMusicUrlExpired(providedUrl)) {
    const source = getCachedMusicUrlSource(providedUrl)
    if (source) {
      try {
        const refreshed = await getMusicUrlResult(platform, musicId, undefined, {
          ...options, ignoreProvidedUrl: true, onlySource: source
        })
        if (refreshed.url) return refreshed.url
      } catch { /* 同源不可用时继续既有换源链路 */ }
    }
    const result = await getMusicUrlResult(platform, musicId, undefined, {
      ...options, ignoreProvidedUrl: true, onlySource: undefined,
      excludeSources: [...new Set([...(options?.excludeSources || []), ...(source ? [source] : [])])]
    })
    return result.url
  }
  // 播放链路要求按当前登录态重新取链：库里的 playUrl 可能是历史试听或失效链接
  const resolveFirst =
    options?.preferPlatformResolve === true &&
    !options?.ignoreProvidedUrl &&
    providedUrl !== '' &&
    PLATFORM_AUTHORIZED_PLATFORMS.includes(platform)
  try {
    const result = await getMusicUrlResult(
      platform,
      musicId,
      resolveFirst ? undefined : playUrl,
      options
    )
    if (result.url) return result.url
  } catch (error) {
    if (!resolveFirst) throw error
    console.warn('[musicUrl] 平台取链失败，回退歌曲自带播放链接:', (error as Error)?.message)
  }
  return resolveFirst ? providedUrl : null
}
