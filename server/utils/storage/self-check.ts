import { resolveStorageTarget, validateStorageConfig } from './provider.ts'
import { presignStorageUrl } from './s3-presign.ts'
import { buildSongStorageKey, buildSongPublicUrl } from './song-storage.ts'
import type { StorageConfig } from './types.ts'

export type StorageSelfCheckStepId = 'config' | 'upload' | 'read' | 'delete' | 'public' | 'cors'

export interface StorageSelfCheckStep {
  id: StorageSelfCheckStepId
  ok: boolean
  message: string
}

export interface StorageSelfCheckResult {
  ok: boolean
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

// 按 HTTP 状态给出厂商无关的可操作提示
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

function networkFailureMessage(action: string, error: unknown): string {
  const detail = (error as Error)?.message || String(error)
  return `${action}失败：无法连接存储端点（${detail}）`
}

/** 一键自检：预签名上传 → 读取校验 → 删除 → 公网可达 → CORS 预检 */
export async function runStorageSelfCheck(
  config: StorageConfig,
  options: StorageSelfCheckOptions
): Promise<StorageSelfCheckResult> {
  const steps: StorageSelfCheckStep[] = []
  const configErrors = validateStorageConfig(config, { requirePublicBaseUrl: config.accessMode === 'public' })
  if (configErrors.length) {
    return { ok: false, steps: [{ id: 'config', ok: false, message: configErrors[0] }] }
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
      headers: signedContentType ? { 'Content-Type': SELF_CHECK_CONTENT_TYPE } : undefined,
      body: SELF_CHECK_CONTENT
    })
  )
  if (!uploadResult.ok) {
    steps.push({ id: 'upload', ok: false, message: networkFailureMessage('上传测试对象', uploadResult.error) })
    return { ok: false, steps }
  }
  if (!uploadResult.value.ok) {
    steps.push({ id: 'upload', ok: false, message: describeStorageHttpFailure(uploadResult.value.status, '上传测试对象') })
    return { ok: false, steps }
  }
  steps.push({ id: 'upload', ok: true, message: '凭据可签名并上传测试对象' })

  // 2. 读取：预签名 GET 并校验内容
  const get = presignStorageUrl({ method: 'GET', config, key, expiresIn: 300, now: options.now })
  const readResult = await runStep(async () => {
    const response = await fetcher(get.url, { method: 'GET' })
    return { status: response.status, ok: response.ok, text: response.ok ? await response.text() : '' }
  })
  if (!readResult.ok) {
    steps.push({ id: 'read', ok: false, message: networkFailureMessage('读取测试对象', readResult.error) })
  } else if (!readResult.value.ok) {
    steps.push({ id: 'read', ok: false, message: describeStorageHttpFailure(readResult.value.status, '读取测试对象') })
  } else if (readResult.value.text.trim() !== SELF_CHECK_CONTENT) {
    steps.push({ id: 'read', ok: false, message: '读取测试对象失败：内容与上传内容不一致' })
  } else {
    steps.push({ id: 'read', ok: true, message: '可读回测试对象且内容一致' })
  }

  // 3. 删除：预签名 DELETE，404 视为已删除
  const del = presignStorageUrl({ method: 'DELETE', config, key, expiresIn: 300, now: options.now })
  const deleteResult = await runStep(() => fetcher(del.url, { method: 'DELETE' }))
  if (!deleteResult.ok) {
    steps.push({ id: 'delete', ok: false, message: networkFailureMessage('删除测试对象', deleteResult.error) })
  } else if (!deleteResult.value.ok && deleteResult.value.status !== 404) {
    steps.push({ id: 'delete', ok: false, message: describeStorageHttpFailure(deleteResult.value.status, '删除测试对象') })
  } else {
    steps.push({ id: 'delete', ok: true, message: '可删除测试对象' })
  }

  // 4. 公有模式：公网地址可直接访问
  if (config.accessMode === 'public') {
    const publicUrl = buildSongPublicUrl(config, key)
    if (!publicUrl) {
      steps.push({ id: 'public', ok: false, message: '公有模式缺少可用的公网访问地址' })
    } else {
      const publicResult = await runStep(async () => {
        const response = await fetcher(publicUrl, { method: 'GET' })
        return { ok: response.ok, status: response.status }
      })
      if (!publicResult.ok) {
        steps.push({ id: 'public', ok: false, message: networkFailureMessage('公网直连测试对象', publicResult.error) })
      } else if (!publicResult.value.ok) {
        steps.push({ id: 'public', ok: false, message: `公网直连失败（${publicResult.value.status}）：请检查桶是否公共读、公网访问地址是否正确` })
      } else {
        steps.push({ id: 'public', ok: true, message: '公网地址可直接读取对象' })
      }
    }
  }

  // 5. CORS 预检：浏览器直传的前置条件
  if (options.origin) {
    const corsResult = await runStep(async () => {
      const headers: Record<string, string> = {
        Origin: options.origin as string,
        'Access-Control-Request-Method': 'PUT'
      }
      if (signedContentType) headers['Access-Control-Request-Headers'] = 'content-type'
      return fetcher(put.url, { method: 'OPTIONS', headers })
    })
    if (!corsResult.ok) {
      steps.push({ id: 'cors', ok: false, message: networkFailureMessage('CORS 预检', corsResult.error) })
    } else {
      const allowOrigin = corsResult.value.headers.get('access-control-allow-origin') || ''
      const allowMethods = corsResult.value.headers.get('access-control-allow-methods') || ''
      const originAllowed = allowOrigin === '*' || allowOrigin.split(',').map((item) => item.trim()).includes(options.origin)
      const methodAllowed = !allowMethods || allowMethods.toUpperCase().includes('PUT')
      if (!originAllowed || !methodAllowed) {
        steps.push({ id: 'cors', ok: false, message: 'CORS 预检未通过：请在存储桶配置允许本站 Origin、方法 PUT/GET/HEAD' })
      } else {
        steps.push({ id: 'cors', ok: true, message: 'CORS 预检通过' })
      }
    }
  }

  // target 仅用于提前暴露端点解析错误，此处已解析成功
  void target
  return { ok: steps.every((step) => step.ok), steps }
}
