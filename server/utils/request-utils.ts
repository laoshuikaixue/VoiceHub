import type { H3Event } from 'h3'
import { createError, getRequestHeaders, getRequestURL } from 'h3'

const getFirstForwardedValue = (value: string | undefined): string =>
  value?.split(',')[0]?.trim() || ''

/**
 * 安全地获取请求的协议（http 或 https）
 * 正确处理 x-forwarded-proto 可能包含多个值的情况
 * @param event H3Event
 * @returns 'http' | 'https'
 */
export function getSafeRequestProtocol(event: H3Event): 'http' | 'https' {
  const headers = getRequestHeaders(event)
  const forwardedProto = getFirstForwardedValue(headers['x-forwarded-proto']?.toString())
  const requestProto = getRequestURL(event).protocol.replace(/:$/, '').toLowerCase()

  const normalizedForwardedProto = forwardedProto.toLowerCase().replace(/:$/, '')
  // 非法的转发协议值不可信，忽略并回退到请求自身协议，避免误伤全局认证等调用方
  if (normalizedForwardedProto && !['http', 'https'].includes(normalizedForwardedProto)) {
    return requestProto === 'https' ? 'https' : 'http'
  }

  return (normalizedForwardedProto || requestProto) === 'https' ? 'https' : 'http'
}

/**
 * 判断请求是否安全（即是否为 https）
 * @param event H3Event
 * @returns boolean
 */
export function isSecureRequest(event: H3Event): boolean {
  return getSafeRequestProtocol(event) === 'https'
}

export interface OriginInfo {
  origin: string
  protocol: string
  hostname: string
  port: string
  explicitPort: string
}

export function normalizeOrigin(value: string, fallbackProtocol: string): OriginInfo {
  const normalizedValue = value.includes('://') ? value : `${fallbackProtocol}//${value}`
  const url = new URL(normalizedValue)
  const protocol = url.protocol

  return {
    origin: url.origin,
    protocol,
    hostname: url.hostname,
    port: url.port || (protocol === 'https:' ? '443' : '80'),
    explicitPort: url.port
  }
}

export function isTrustedOrigin(source: OriginInfo, trusted: OriginInfo): boolean {
  // 反代未透传外部协议时，允许同主机 HTTPS 访问按 HTTP 配置的来源
  return (
    source.hostname === trusted.hostname &&
    source.explicitPort === trusted.explicitPort &&
    (source.protocol === trusted.protocol ||
      (source.protocol === 'https:' && trusted.protocol === 'http:'))
  )
}

// 不带方括号的裸 IPv6 地址需补齐方括号才能通过 URL 解析
const normalizeHostForUrl = (host: string): string =>
  host.includes(':') && !host.startsWith('[') && /^[0-9a-f:]+$/i.test(host) ? `[${host}]` : host

/**
 * 获取请求的 Origin (包含协议和主机名)
 * @param event H3Event
 * @returns string 例如: https://example.com
 */
export function getRequestOrigin(event: H3Event): string {
  const protocol = getSafeRequestProtocol(event)
  const headers = getRequestHeaders(event)
  const forwardedHost = getFirstForwardedValue(headers['x-forwarded-host']?.toString())
  const host = forwardedHost || headers['host']?.toString() || getRequestURL(event).host

  try {
    const requestUrl = new URL(`${protocol}://${normalizeHostForUrl(host)}`)
    if (
      requestUrl.origin === 'null' ||
      requestUrl.username ||
      requestUrl.password ||
      requestUrl.pathname !== '/' ||
      requestUrl.search ||
      requestUrl.hash
    ) {
      throw new Error('invalid host')
    }
    return requestUrl.origin
  } catch {
    throw createError({ statusCode: 400, message: '请求 Host 无效' })
  }
}

/**
 * 获取请求的主机名（不含端口），优先取 x-forwarded-host，回退 host
 * 与前端 window.location.hostname 口径一致，供按域名匹配的配置（如 ESA 场景 ID）解析使用
 * @param event H3Event
 * @returns 解析失败时返回空字符串
 */
export function getRequestHostname(event: H3Event): string {
  const headers = getRequestHeaders(event)
  const forwardedHost = getFirstForwardedValue(headers['x-forwarded-host']?.toString())
  const host = forwardedHost || headers['host']?.toString() || getRequestURL(event).host
  try {
    return new URL(`http://${normalizeHostForUrl(host)}`).hostname
  } catch {
    return ''
  }
}

const COOKIE_CSRF_WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

// 校验 Cookie 鉴权的写请求是否来自同源，阻断同主域子站与外部跨站 CSRF。
export function isSameOriginCookieWriteRequest(
  event: H3Event,
  configuredPublicHost = ''
): boolean {
  const method = (event.method || 'GET').toUpperCase()
  if (!COOKIE_CSRF_WRITE_METHODS.has(method)) return true

  const headers = getRequestHeaders(event)
  const secFetchSite = headers['sec-fetch-site']?.toString().trim().toLowerCase() || ''
  if (secFetchSite === 'same-origin') return true
  if (secFetchSite === 'cross-site' || secFetchSite === 'same-site') return false

  const rawOrigin = headers['origin']?.toString().trim() || ''
  const rawReferer = headers['referer']?.toString().trim() || ''
  if (rawOrigin.toLowerCase() === 'null') return false

  const sourceHeader = rawOrigin || rawReferer
  if (!sourceHeader) return true

  const protocol = `${getSafeRequestProtocol(event)}:`
  let sourceOrigin: OriginInfo
  try {
    sourceOrigin = normalizeOrigin(sourceHeader, protocol)
  } catch {
    return false
  }

  const candidates: string[] = []
  const configured = configuredPublicHost.trim()
  if (configured) candidates.push(configured)

  const firstRawHost = getFirstForwardedValue(headers['host']?.toString())
  const firstForwardedHost = getFirstForwardedValue(headers['x-forwarded-host']?.toString())
  const rawHostLoopback = (() => {
    if (!firstRawHost) return false
    try {
      return isLoopbackHost(normalizeOrigin(firstRawHost, protocol).hostname)
    } catch {
      return false
    }
  })()

  if (firstRawHost) candidates.push(firstRawHost)
  if (firstForwardedHost) {
    try {
      const forwardedOrigin = normalizeOrigin(firstForwardedHost, protocol)
      if (!isLoopbackHost(forwardedOrigin.hostname) || rawHostLoopback) {
        candidates.push(firstForwardedHost)
      }
    } catch {
      // 忽略无效转发头
    }
  }

  for (const candidate of candidates) {
    try {
      const trusted = normalizeOrigin(candidate, protocol)
      if (isTrustedOrigin(sourceOrigin, trusted)) return true
      if (
        rawHostLoopback &&
        isLoopbackHost(sourceOrigin.hostname) &&
        isLoopbackHost(trusted.hostname) &&
        sourceOrigin.protocol === trusted.protocol &&
        sourceOrigin.port === trusted.port
      ) {
        return true
      }
    } catch {
      continue
    }
  }

  return false
}
