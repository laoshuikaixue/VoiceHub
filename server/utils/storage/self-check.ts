import { resolveStorageTarget, validateStorageConfig } from './provider.ts'
import { encodeStorageKeyPath, presignStorageUrl } from './s3-presign.ts'
import { buildSongStorageKey, buildSongPublicUrl } from './song-storage.ts'
import { storageCopySucceeded, storageCopyUnavailable } from './file-verify.ts'
import type { StorageConfig } from './types.ts'

export type StorageSelfCheckStepId = 'config' | 'upload' | 'read' | 'copy' | 'delete' | 'public' | 'cors' | 'corsRead'

// 失败原因码：前端按 storageManager.testStepResults 本地化，message 仅作服务端日志/兜底
export type StorageSelfCheckFailureCode =
  | 'configInvalid'
  | 'networkFailure'
  | 'httpFailure'
  | 'contentMismatch'
  | 'copyFailed'
  | 'copyRelayed'
  | 'publicMissing'
  | 'publicHttpFailure'
  | 'corsFailed'

export interface StorageSelfCheckStep {
  id: StorageSelfCheckStepId
  ok: boolean
  message: string
  code?: StorageSelfCheckFailureCode
  params?: unknown[]
}

export interface StorageSelfCheckResult {
  ok: boolean
  /** 缺少 ETag 或条件复制能力，上传需经服务端转存 */
  degraded: boolean
  steps: StorageSelfCheckStep[]
}

export type StorageFetcher = (
  url: string,
  init: { method: string; headers?: Record<string, string>; body?: string | Uint8Array }
) => Promise<Response>

export interface StorageSelfCheckOptions {
  now: Date
  fetcher?: StorageFetcher
  origin?: string | null
  signedContentType?: boolean
  id?: string
  // 自检对象独立前缀，避免写入歌曲目录
  keyPrefix?: string
}

export const SELF_CHECK_CONTENT = 'voicehub-storage-self-check'
export const SELF_CHECK_CONTENT_TYPE = 'text/plain; charset=utf-8'

// 服务端直连走 SSRF 安全检查；测试注入普通 fetch
const defaultFetcher: StorageFetcher = async (url, init) => {
  const { fetchSafeOutbound } = await import('~~/server/utils/outbound-url')
  return fetchSafeOutbound(url, { method: init.method, headers: init.headers, body: init.body })
}

// 按 HTTP 状态给出厂商无关的可操作提示（服务端兜底文案，前端优先按 code 本地化）
export function describeStorageHttpFailure(status: number, action: string): string {
  if (status === 400) return `${action}失败（400）：端点或签名参数不被接受，请检查端点与签名区域`
  if (status === 403) return `${action}失败（403）：AccessKey/SecretKey 无权限，或签名区域与端点不匹配`
  if (status === 404) return `${action}失败（404）：存储桶不存在，或对象已被删除`
  if (status === 301 || status === 307) return `${action}失败（${status}）：存储桶区域与配置区域不一致`
  if (status === 413) return `${action}失败（413）：对象超过存储服务限制`
  return `${action}失败（${status}）`
}

async function runStep<T>(action: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await action() }
  } catch (error) {
    return { ok: false, error }
  }
}

export function storageCorsAllowed(response: Response, origin: string, preflight = false): boolean {
  const allowOrigin = response.headers.get('access-control-allow-origin')?.trim()
  if (!response.ok || (allowOrigin !== '*' && allowOrigin !== origin)) return false
  if (!preflight) return true
  const methods = (response.headers.get('access-control-allow-methods') || '').toUpperCase().split(',').map(item => item.trim())
  const headers = (response.headers.get('access-control-allow-headers') || '').toLowerCase().split(',').map(item => item.trim())
  return (methods.includes('PUT') || methods.includes('*')) && (headers.includes('content-type') || headers.includes('*'))
}

function failureDetail(error: unknown): string {
  return String((error as Error)?.message || error || '')
}

/** 一键自检：预签名上传 → 读取校验 → 删除 → 公网可达 → CORS 预检 */
export async function runStorageSelfCheck(
  config: StorageConfig,
  options: StorageSelfCheckOptions
): Promise<StorageSelfCheckResult> {
  const steps: StorageSelfCheckStep[] = []
  const configErrors = validateStorageConfig(config, { requirePublicBaseUrl: config.accessMode === 'public' })
  if (configErrors.length) {
    return {
      ok: false,
      degraded: false,
      steps: [{ id: 'config', ok: false, message: configErrors[0], code: 'configInvalid', params: [configErrors[0]] }]
    }
  }

  const fetcher = options.fetcher || defaultFetcher
  const signedContentType = options.signedContentType !== false
  const target = resolveStorageTarget(config)
  const keyConfig = options.keyPrefix ? { ...config, pathPrefix: options.keyPrefix } : config
  const key = buildSongStorageKey({ config: keyConfig, extension: 'txt', now: options.now, id: options.id })

  // 1. 上传：预签名 PUT，服务端直传
  const put = presignStorageUrl({
    method: 'PUT',
    config,
    key,
    expiresIn: 300,
    contentType: signedContentType ? SELF_CHECK_CONTENT_TYPE : null,
    now: options.now
  })
  const uploadResult = await runStep(() =>
    fetcher(put.url, {
      method: 'PUT',
      headers: { 'Content-Type': SELF_CHECK_CONTENT_TYPE },
      body: SELF_CHECK_CONTENT
    })
  )
  if (!uploadResult.ok) {
    const detail = failureDetail(uploadResult.error)
    steps.push({
      id: 'upload',
      ok: false,
      code: 'networkFailure',
      params: [detail],
      message: `上传测试对象失败：无法连接存储端点（${detail}）`
    })
    return { ok: false, degraded: false, steps }
  }
  if (!uploadResult.value.ok) {
    steps.push({
      id: 'upload',
      ok: false,
      code: 'httpFailure',
      params: [uploadResult.value.status],
      message: describeStorageHttpFailure(uploadResult.value.status, '上传测试对象')
    })
    return { ok: false, degraded: false, steps }
  }
  steps.push({ id: 'upload', ok: true, message: '凭据可签名并上传测试对象' })

  // 2. 读取：预签名 GET 并校验内容
  const get = presignStorageUrl({ method: 'GET', config, key, expiresIn: 300, now: options.now })
  const readResult = await runStep(async () => {
    const response = await fetcher(get.url, { method: 'GET', headers: options.origin ? { Origin: options.origin } : undefined })
    return { status: response.status, ok: response.ok, etag: response.headers.get('etag'),
      contentType: response.headers.get('content-type') || '', text: response.ok ? await response.text() : '',
      cors: !!options.origin && storageCorsAllowed(response, options.origin) }
  })
  if (!readResult.ok) {
    const detail = failureDetail(readResult.error)
    steps.push({
      id: 'read',
      ok: false,
      code: 'networkFailure',
      params: [detail],
      message: `读取测试对象失败：无法连接存储端点（${detail}）`
    })
  } else if (!readResult.value.ok) {
    steps.push({
      id: 'read',
      ok: false,
      code: 'httpFailure',
      params: [readResult.value.status],
      message: describeStorageHttpFailure(readResult.value.status, '读取测试对象')
    })
  } else if (readResult.value.text.trim() !== SELF_CHECK_CONTENT) {
    const received = readResult.value.text.trim()
    console.warn('[StorageSelfCheck] 读取内容不一致:', JSON.stringify({
      key, status: readResult.value.status, contentType: readResult.value.contentType,
      expectedBytes: SELF_CHECK_CONTENT.length, receivedBytes: received.length,
      receivedPrefix: received.slice(0, 64)
    }))
    steps.push({ id: 'read', ok: false, code: 'contentMismatch',
      params: [SELF_CHECK_CONTENT.length, received.length, readResult.value.contentType || '未知'],
      message: '读取测试对象失败：内容与上传内容不一致' })
  } else {
    steps.push({ id: 'read', ok: true, message: '可读回测试对象且内容一致' })
  }

  let readCors = readResult.ok && readResult.value.cors
  const copyKey = `${key}.copy`
  let relayed = false
  const copied = await runStep(async () => {
    if (!readResult.ok || !readResult.value.ok || readResult.value.text !== SELF_CHECK_CONTENT) {
      throw new Error('源对象读取校验未通过')
    }
    if (readResult.value.etag) {
      const copy = presignStorageUrl({ method: 'PUT', config, key: copyKey, expiresIn: 300, now: options.now,
        headers: { 'x-amz-copy-source': `/${encodeURIComponent(target.bucket)}/${encodeStorageKeyPath(key)}`,
          'x-amz-copy-source-if-match': readResult.value.etag } })
      const response = await fetcher(copy.url, { method: 'PUT', headers: copy.headers })
      const body = await response.text()
      if (!storageCopySucceeded(response, body)) {
        if (!storageCopyUnavailable(response, body)) throw new Error(`条件复制失败 HTTP ${response.status}`)
        relayed = true
      }
    } else relayed = true
    if (relayed) {
      const upload = presignStorageUrl({ method: 'PUT', config, key: copyKey, expiresIn: 300,
        contentType: SELF_CHECK_CONTENT_TYPE, now: options.now })
      const response = await fetcher(upload.url, { method: 'PUT', headers: {
        ...upload.headers, 'Content-Length': String(Buffer.byteLength(SELF_CHECK_CONTENT))
      }, body: readResult.value.text })
      const body = await response.text()
      if (!response.ok || /<(?:\w+:)?Error(?:\s|\/?>)/.test(body)) throw new Error(`服务端转存失败 HTTP ${response.status}`)
    }
    const readCopy = presignStorageUrl({ method: 'GET', config, key: copyKey, expiresIn: 300, now: options.now })
    const final = await fetcher(readCopy.url, { method: 'GET' })
    return { ok: final.ok && await final.text() === SELF_CHECK_CONTENT, status: final.status }
  })
  const copyDetail = !copied.ok ? failureDetail(copied.error) : copied.value.ok ? '' : `HTTP ${copied.value.status}`
  if (copyDetail) console.warn('[StorageSelfCheck] 成品校验失败:', copyDetail)
  steps.push({ id: 'copy', ok: copied.ok && copied.value.ok,
    code: copyDetail ? 'copyFailed' : relayed ? 'copyRelayed' : undefined,
    params: copyDetail ? [copyDetail] : undefined,
    message: relayed ? '服务端转存与读回校验' : '条件复制与读回校验' })

  // 3. 公有模式：公网地址可直接访问（需在删除前检查，否则对象已被清理必然 404）
  if (config.accessMode === 'public') {
    const publicUrl = buildSongPublicUrl(config, key)
    if (!publicUrl) {
      steps.push({ id: 'public', ok: false, code: 'publicMissing', message: '公有模式缺少可用的公网访问地址' })
    } else {
      const publicResult = await runStep(async () => {
        const response = await fetcher(publicUrl, { method: 'GET', headers: options.origin ? { Origin: options.origin } : undefined })
        readCors = !!options.origin && storageCorsAllowed(response, options.origin)
        return { ok: response.ok && (await response.text()).trim() === SELF_CHECK_CONTENT, status: response.status }
      })
      if (!publicResult.ok) {
        const detail = failureDetail(publicResult.error)
        steps.push({
          id: 'public',
          ok: false,
          code: 'networkFailure',
          params: [detail],
          message: `公网直连测试对象失败：无法连接存储端点（${detail}）`
        })
      } else if (!publicResult.value.ok) {
        steps.push({
          id: 'public',
          ok: false,
          code: 'publicHttpFailure',
          params: [publicResult.value.status],
          message: `公网直连失败（${publicResult.value.status}）：请检查桶是否公共读、公网访问地址是否正确`
        })
      } else {
        steps.push({ id: 'public', ok: true, message: '公网地址可直接读取对象' })
      }
    }
  }

  steps.push({ id: 'corsRead', ok: !!options.origin && !!readCors, code: options.origin && readCors ? undefined : 'corsFailed', message: '浏览器读取跨域校验' })
  const removeCopy = presignStorageUrl({ method: 'DELETE', config, key: copyKey, expiresIn: 300, now: options.now })
  const copyDeleted = await runStep(() => fetcher(removeCopy.url, { method: 'DELETE' }))

  // 4. 删除：预签名 DELETE，404 视为已删除
  const del = presignStorageUrl({ method: 'DELETE', config, key, expiresIn: 300, now: options.now })
  const deleteResult = await runStep(() => fetcher(del.url, { method: 'DELETE' }))
  if (!deleteResult.ok) {
    const detail = failureDetail(deleteResult.error)
    steps.push({
      id: 'delete',
      ok: false,
      code: 'networkFailure',
      params: [detail],
      message: `删除测试对象失败：无法连接存储端点（${detail}）`
    })
  } else if ((!deleteResult.value.ok && deleteResult.value.status !== 404) || !copyDeleted.ok || (!copyDeleted.value.ok && copyDeleted.value.status !== 404)) {
    steps.push({
      id: 'delete',
      ok: false,
      code: 'httpFailure',
      params: [deleteResult.value.status],
      message: describeStorageHttpFailure(deleteResult.value.status, '删除测试对象')
    })
  } else {
    steps.push({ id: 'delete', ok: true, message: '可删除测试对象' })
  }

  // 5. CORS 预检：浏览器直传的前置条件（Origin/方法/请求头都要放行）
  if (options.origin) {
    const corsResult = await runStep(async () => {
      const headers: Record<string, string> = {
        Origin: options.origin as string,
        'Access-Control-Request-Method': 'PUT'
      }
      headers['Access-Control-Request-Headers'] = 'content-type'
      return fetcher(put.url, { method: 'OPTIONS', headers })
    })
    if (!corsResult.ok) {
      const detail = failureDetail(corsResult.error)
      steps.push({
        id: 'cors',
        ok: false,
        code: 'networkFailure',
        params: [detail],
        message: `CORS 预检失败：无法连接存储端点（${detail}）`
      })
    } else {
      if (!storageCorsAllowed(corsResult.value, options.origin, true)) {
        steps.push({ id: 'cors', ok: false, code: 'corsFailed', message: 'CORS 预检未通过：请允许本站 Origin、方法 PUT/GET/HEAD 与 content-type 请求头' })
      } else {
        steps.push({ id: 'cors', ok: true, message: 'CORS 预检通过' })
      }
    }
  }

  if (!options.origin) steps.push({ id: 'cors', ok: false, code: 'corsFailed', message: '缺少浏览器 Origin，尚未验证' })
  return { ok: steps.every((step) => step.ok), degraded: relayed, steps }
}
