import { normalizeForMatch } from './song-name-normalize.ts'

// 换源与上传后匹配共用的候选归一化与评分口径
export const SONG_MATCH_HIGH_SCORE = 140
export const SONG_MATCH_MEDIUM_SCORE = 70

export function splitMatchArtists(value) {
  return String(value || '')
    .split(/[/、,&＆]/)
    .map((part) => normalizeForMatch(part))
    .filter(Boolean)
}

// 搜索结果的时长单位不统一：网易云返回毫秒，其余内置平台返回秒；插件单位未知，按数值量级判断
export function normalizeMatchDuration(duration, platform) {
  const value = Number(duration)
  if (!Number.isFinite(value) || value <= 0) return null
  if (platform === 'netease' || platform === 'netease-podcast') return Math.round(value / 1000)
  if (platform === 'tencent' || platform === 'migu' || platform === 'bilibili') return Math.round(value)
  return Math.round(value > 3600 ? value / 1000 : value)
}

export function computeSongMatchScore(target, candidate) {
  const targetTitle = normalizeForMatch(target?.title || '')
  const candidateTitle = normalizeForMatch(candidate?.title || '')
  let score = 0

  if (candidateTitle && targetTitle) {
    if (candidateTitle === targetTitle) score += 100
    else if (candidateTitle.includes(targetTitle) || targetTitle.includes(candidateTitle)) score += 40
  }

  const targetArtists = splitMatchArtists(target?.artist)
  const candidateArtists = splitMatchArtists(candidate?.artist)
  let artistExact = false
  let artistContains = false
  for (const targetArtist of targetArtists) {
    for (const candidateArtist of candidateArtists) {
      if (targetArtist === candidateArtist) artistExact = true
      else if (targetArtist.includes(candidateArtist) || candidateArtist.includes(targetArtist)) {
        artistContains = true
      }
    }
  }
  if (artistExact) score += 50
  else if (artistContains) score += 20

  const targetDuration = Number(target?.durationSeconds)
  const candidateDuration = Number(candidate?.durationSeconds)
  if (candidateDuration && Number.isFinite(targetDuration) && targetDuration > 0) {
    const diff = Math.abs(targetDuration - candidateDuration)
    if (diff <= 5) score += 20
    else if (diff <= Math.max(10, targetDuration * 0.04)) score += 10
  }

  return score
}

export function resolveMatchPlatform(item, requestedPlatform, sourceId) {
  const raw = String(item?.actualMusicPlatform || item?.musicPlatform || '').trim()
  if (raw === 'netease-backup') return 'netease'
  if (raw === 'qq-resolver') return 'tencent'
  if (raw && raw !== 'native-music') return raw
  const source = String(sourceId || '')
  if (source.includes('netease')) return 'netease'
  if (source.includes('tencent') || source.includes('vkeys')) return 'tencent'
  if (source.includes('bilibili')) return 'bilibili'
  if (source.includes('migu')) return 'migu'
  return requestedPlatform
}

export function normalizeMatchCandidate(item, requestedPlatform, sourceId, index, target) {
  const title = String(item?.title || item?.song || '').trim()
  const artist = String(item?.artist || item?.singer || '').trim()
  const musicId = String(item?.musicId || item?.id || '').trim()
  if (!title || !musicId) return null

  const musicPlatform = resolveMatchPlatform(item, requestedPlatform, sourceId)
  const durationSeconds = normalizeMatchDuration(item?.duration, musicPlatform)
  const pages = Array.isArray(item?.pages)
    ? item.pages.map((page) => ({
        cid: page.cid,
        page: page.page,
        part: page.part || '',
        duration: Number(page.duration) || null
      }))
    : []

  const candidate = {
    key: `${requestedPlatform}:${musicPlatform}:${musicId}:${index}`,
    index,
    title,
    artist,
    album: String(item?.album || '').trim(),
    cover: String(item?.cover || '').trim(),
    musicPlatform,
    musicId,
    durationSeconds,
    pages,
    selectionToken: item?.selectionToken || ''
  }
  candidate.score = computeSongMatchScore(target, candidate)
  return candidate
}

export function songMatchLevel(score) {
  if (score >= SONG_MATCH_HIGH_SCORE) return 'high'
  if (score >= SONG_MATCH_MEDIUM_SCORE) return 'medium'
  return 'low'
}
