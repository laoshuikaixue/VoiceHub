export interface NeteaseCommentVoice {
  url: string
  duration?: number
  transcript?: string
  tag?: string
}

export interface NormalizedNeteaseComment {
  [key: string]: any
  commentId?: string | number
  threadId?: string
  content: string
  time?: number
  likedCount?: number
  liked?: boolean
  user: Record<string, any>
  isCreator?: boolean
  badges?: string[]
  voice?: NeteaseCommentVoice
  images?: string[]
  beReplied?: NormalizedNeteaseComment[]
  replies?: NormalizedNeteaseComment[]
  replyTotal?: number
  hasMoreReplies?: boolean
}

const AUDIO_URL_PATTERN = /\.(mp3|m4a|aac|ogg|wav)(\?|$)/i

const optionalString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

const toSafeHttpsUrl = (value: unknown): string | undefined => {
  const raw = optionalString(value)
  if (!raw) return undefined
  if (raw.startsWith('//')) return `https:${raw}`
  if (/^http:\/\//i.test(raw)) return raw.replace(/^http:\/\//i, 'https://')
  if (/^https:\/\//i.test(raw)) return raw
  return undefined
}

export const normalizeNeteaseLocation = (item: any): string => {
  const source = item?.ipLocation
  const fallback = String(item?.user?.location || '').trim()
  if (typeof source === 'string') return source.trim()
  if (!source || typeof source !== 'object') return fallback
  return (
    String(source.location || source.province || source.city || source.country || '').trim() ||
    fallback
  )
}

/** 提取网易云评论语音资源、毫秒时长与语音转写 */
export const extractNeteaseVoice = (raw: any): NeteaseCommentVoice | undefined => {
  const resource = raw?.contentResource
  const url = toSafeHttpsUrl(resource?.url)
  if (!url) return undefined

  const isAudio =
    resource?.resourceType === 1014 ||
    resource?.tag === '音频' ||
    AUDIO_URL_PATTERN.test(url)
  if (!isAudio) return undefined

  const voice: NeteaseCommentVoice = { url }
  const durationMs = Number(raw?.voiceDurationMillSecond)
  const durationSec = Number(resource?.duration)
  if (Number.isFinite(durationMs) && durationMs > 0) {
    voice.duration = Math.round(durationMs)
  } else if (Number.isFinite(durationSec) && durationSec > 0) {
    voice.duration = Math.round(durationSec * 1000)
  }

  const ext = raw?.voiceExt
  const transcript = optionalString(ext?.asrText)
  if (transcript && ext?.asrFinished !== false) {
    voice.transcript = transcript
  }
  const tag = optionalString(ext?.tagDisplayText)
  if (tag) {
    voice.tag = tag
  }
  return voice
}

const mergeUniqueImages = (existing: unknown, picUrl: string | undefined): string[] | undefined => {
  const list: string[] = []
  const seen = new Set<string>()
  const push = (val: unknown) => {
    const safe = toSafeHttpsUrl(val)
    if (!safe || seen.has(safe)) return
    seen.add(safe)
    list.push(safe)
  }
  if (Array.isArray(existing)) {
    for (const url of existing) push(url)
  }
  if (picUrl) push(picUrl)
  return list.length ? list : undefined
}

const hasRenderableContent = (item: NormalizedNeteaseComment): boolean =>
  Boolean(
    optionalString(item.content) ||
      item.voice ||
      item.images?.length ||
      (Array.isArray(item.emojis) && item.emojis.length > 0)
  )

/** 归一化网易云单条评论（兼容 v1 与 v2/楼中楼返回结构） */
export const normalizeNeteaseComment = (item: any): NormalizedNeteaseComment | null => {
  if (!item || typeof item !== 'object') return null

  const user = item.user && typeof item.user === 'object' ? item.user : {}
  const voice = extractNeteaseVoice(item)
  const content = typeof item.content === 'string' ? item.content.trim() : ''
  const images = mergeUniqueImages(item.images, toSafeHttpsUrl(item.contentPicUrl))

  const extDatas: any[] = Array.isArray(item.tag?.extDatas) ? item.tag.extDatas : []
  const badgeSet = new Set<string>()
  for (const tag of extDatas) {
    const text = optionalString(tag?.text)
    if (text) badgeSet.add(text)
  }
  const badges = [...badgeSet]

  const isCreator =
    extDatas.some((tag) => tag?.type === 4 || tag?.text === '主创说') ||
    Boolean(item.owner) ||
    (item.commentLocationType === 1 && user.userType === 4)

  const rawReplies =
    Array.isArray(item.showFloorComment?.comments) && item.showFloorComment.comments.length > 0
      ? item.showFloorComment.comments
      : Array.isArray(item.replies)
        ? item.replies
        : undefined
  const replies = rawReplies
    ? rawReplies
        .map((reply: any) => normalizeNeteaseComment(reply))
        .filter((reply: NormalizedNeteaseComment | null): reply is NormalizedNeteaseComment =>
          Boolean(reply && hasRenderableContent(reply))
        )
    : undefined

  const beReplied = Array.isArray(item.beReplied)
    ? item.beReplied
        .map((reply: any) => normalizeNeteaseComment(reply))
        .filter((reply: NormalizedNeteaseComment | null): reply is NormalizedNeteaseComment =>
          Boolean(reply && hasRenderableContent(reply))
        )
    : undefined

  const embeddedFloorCount = Array.isArray(item.showFloorComment?.comments)
    ? item.showFloorComment.comments.length
    : replies?.length || 0
  const replyTotal =
    typeof item.showFloorComment?.replyCount === 'number'
      ? item.showFloorComment.replyCount
      : typeof item.replyCount === 'number'
        ? item.replyCount
        : undefined
  const hasMoreReplies =
    replyTotal !== undefined &&
    replyTotal > embeddedFloorCount &&
    (item.showFloorComment?.showReplyCount ?? true)

  const normalized: NormalizedNeteaseComment = {
    ...item,
    commentId: item.commentId ?? item.beRepliedCommentId,
    content,
    user: {
      ...user,
      location: normalizeNeteaseLocation(item)
    }
  }

  const threadId = optionalString(item.threadId)
  if (threadId) normalized.threadId = threadId
  if (isCreator) normalized.isCreator = true
  if (badges.length) normalized.badges = badges
  if (voice) normalized.voice = voice
  if (images) normalized.images = images
  if (beReplied?.length) normalized.beReplied = beReplied
  if (replies?.length) normalized.replies = replies
  else delete normalized.replies
  if (replyTotal !== undefined) normalized.replyTotal = replyTotal
  if (hasMoreReplies) normalized.hasMoreReplies = true

  return normalized
}

/** 归一化网易云 v2 评论分页，并排除跨歌曲推荐评论 */
export const normalizeNeteaseCommentPage = (body: any, expectedThreadId: string) => {
  const rawList = Array.isArray(body?.comments)
    ? body.comments
    : Array.isArray(body?.data?.comments)
      ? body.data.comments
      : []

  const comments: NormalizedNeteaseComment[] = []
  for (const raw of rawList) {
    const normalized = normalizeNeteaseComment(raw)
    if (!normalized || !hasRenderableContent(normalized)) continue
    if (expectedThreadId && normalized.threadId && normalized.threadId !== expectedThreadId) {
      continue
    }
    comments.push(normalized)
  }

  const totalRaw = body?.totalCount ?? body?.data?.totalCount ?? body?.total
  const total = typeof totalRaw === 'number' && Number.isFinite(totalRaw) ? totalRaw : comments.length
  const hasMoreRaw = body?.hasMore ?? body?.data?.hasMore
  const cursorRaw = body?.cursor ?? body?.data?.cursor
  const nextCursor =
    typeof cursorRaw === 'string' || typeof cursorRaw === 'number' ? String(cursorRaw) : ''
  const hasMore = typeof hasMoreRaw === 'boolean' ? hasMoreRaw : false

  return {
    comments,
    total,
    hasMore,
    nextCursor
  }
}

/** 归一化网易云楼中楼回复分页 */
export const normalizeNeteaseFloorReplies = (body: any) => {
  const data = body?.comments ? body : body?.data || {}
  const rawList = Array.isArray(data.comments) ? data.comments : []
  const replies = rawList
    .map((item: any) => normalizeNeteaseComment(item))
    .filter((item: NormalizedNeteaseComment | null): item is NormalizedNeteaseComment =>
      Boolean(item && hasRenderableContent(item))
    )

  const total = typeof data.totalCount === 'number' ? data.totalCount : replies.length
  const timeCursor = typeof data.time === 'number' && data.time > 0 ? String(data.time) : ''
  const hasMore = Boolean(data.hasMore && timeCursor)

  return {
    replies,
    total,
    hasMore,
    nextCursor: hasMore ? timeCursor : ''
  }
}

/** 格式化评论语音毫秒时长为 m:ss */
export const formatVoiceDuration = (ms: number | undefined): string => {
  if (!Number.isFinite(ms) || !ms || ms <= 0) return '0:00'
  const totalSec = Math.max(1, Math.round(ms / 1000))
  const minutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}
