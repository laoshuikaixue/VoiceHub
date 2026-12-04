import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SELF_CHECK_CONTENT,
  describeStorageHttpFailure,
  runStorageSelfCheck
} from '../../server/utils/storage/self-check.ts'
import type { StorageSelfCheckStep, StorageFetcher } from '../../server/utils/storage/self-check.ts'
import type { StorageConfig } from '../../server/utils/storage/types.ts'

const now = new Date('2026-11-30T10:20:30Z')
const ORIGIN = 'https://voicehub.example'

function config(overrides: Partial<StorageConfig> = {}): StorageConfig {
  return {
    provider: 'custom-s3',
    accessMode: 'public',
    accountId: null,
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'voicehub',
    accessKey: 'ak',
    secretKey: 'sk',
    publicBaseUrl: 'https://cdn.example.com/music',
    pathPrefix: 'songs',
    ...overrides
  }
}

interface Call { url: string; method: string; headers?: Record<string, string>; body?: string | Uint8Array }

function createFetcher(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetcher: StorageFetcher = async (url, init) => {
    const call: Call = { url, method: init.method, headers: init.headers, body: init.body }
    calls.push(call)
    return handler(call)
  }
  return { calls, fetcher }
}

const okHandler = (call: Call): Response => {
  const cors = { 'access-control-allow-origin': ORIGIN }
  if (call.method === 'PUT' && call.headers?.['x-amz-copy-source']) {
    return new Response('<CopyObjectResult><ETag>"copy"</ETag></CopyObjectResult>', { status: 200 })
  }
  if (call.method === 'PUT') return new Response('', { status: 200 })
  if (call.method === 'GET') return new Response(SELF_CHECK_CONTENT, { status: 200, headers: { ...cors, etag: '"source"' } })
  if (call.method === 'DELETE') return new Response(null, { status: 204 })
  if (call.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'access-control-allow-methods': 'PUT,GET,HEAD',
        'access-control-allow-headers': 'content-type'
      }
    })
  }
  return new Response('', { status: 500 })
}

const stepOf = (steps: StorageSelfCheckStep[], id: string) => steps.find((step) => step.id === id)

test('全链路自检：上传、读取、删除、公网直连与 CORS 预检全部通过', async () => {
  const { calls, fetcher } = createFetcher(okHandler)
  const result = await runStorageSelfCheck(config(), { now, fetcher, origin: ORIGIN })
  assert.equal(result.ok, true)
  // 公网可达检查必须在删除前执行，否则对象已被清理必然 404
  assert.deepEqual(result.steps.map((step) => step.id), ['upload', 'read', 'copy', 'public', 'corsRead', 'delete', 'cors'])
  assert.ok(result.steps.every((step) => step.ok))
  assert.equal(result.degraded, false)

  const methods = calls.map((call) => call.method)
  assert.deepEqual(methods, ['PUT', 'GET', 'PUT', 'GET', 'GET', 'DELETE', 'DELETE', 'OPTIONS'])
  assert.ok(calls[0].url.includes('X-Amz-Signature='))
  assert.equal(calls[0].headers?.['Content-Type'], 'text/plain; charset=utf-8')
  assert.equal(calls[2].headers?.['x-amz-copy-source-if-match'], '"source"')
  assert.ok(calls[4].url.startsWith('https://cdn.example.com/music/'))
  assert.equal(calls[7].headers?.Origin, ORIGIN)
  assert.equal(calls[7].headers?.['Access-Control-Request-Method'], 'PUT')
})

test('缺少 Origin 或读取跨域头时不能判定自检通过', async () => {
  const { fetcher } = createFetcher(okHandler)
  const noOrigin = await runStorageSelfCheck(config(), { now, fetcher })
  assert.equal(noOrigin.ok, false)
  assert.equal(stepOf(noOrigin.steps, 'cors')?.ok, false)

  const readBlocked = await runStorageSelfCheck(config(), { now, fetcher: async (url, init) => {
    const response = await okHandler({ url, ...init })
    if (init.method === 'GET') return new Response(await response.text(), { status: 200, headers: { etag: '"source"' } })
    return response
  }, origin: ORIGIN })
  assert.equal(readBlocked.ok, false)
  assert.equal(stepOf(readBlocked.steps, 'corsRead')?.ok, false)
})

test('条件复制不可用时验证实际转存与读回，标记兼容路径', async () => {
  // 501 为显式未实现；404 为 R2 这类预签名只放行 GET/HEAD/PUT/DELETE 的实现
  for (const status of [501, 404]) {
    const { calls, fetcher } = createFetcher(call => {
      if (call.method === 'PUT' && call.headers?.['x-amz-copy-source']) {
        return new Response('<Error><Code>NotImplemented</Code></Error>', { status })
      }
      return okHandler(call)
    })
    const result = await runStorageSelfCheck(config(), { now, fetcher, origin: ORIGIN })
    assert.equal(result.ok, true)
    assert.equal(result.degraded, true)
    assert.equal(stepOf(result.steps, 'copy')?.ok, true)
    assert.equal(stepOf(result.steps, 'copy')?.code, 'copyRelayed')
    assert.equal(calls.filter(call => call.method === 'PUT' && call.body === SELF_CHECK_CONTENT).length, 2)
  }
})

test('无 ETag 的上游跳过条件复制但必须写入并读回独立对象', async () => {
  for (const corrupt of [false, true]) {
    const { calls, fetcher } = createFetcher(call => {
      if (call.method === 'GET') return new Response(corrupt && new URL(call.url).pathname.endsWith('.copy')
        ? 'corrupted' : SELF_CHECK_CONTENT, { headers: { 'access-control-allow-origin': ORIGIN } })
      return okHandler(call)
    })
    const result = await runStorageSelfCheck(config(), { now, fetcher, origin: ORIGIN })
    assert.equal(result.ok, !corrupt)
    assert.equal(result.degraded, true)
    assert.equal(stepOf(result.steps, 'copy')?.ok, !corrupt)
    assert.equal(calls.filter(call => call.headers?.['x-amz-copy-source']).length, 0)
    assert.equal(calls.filter(call => call.method === 'PUT' && call.body === SELF_CHECK_CONTENT).length, 2)
  }
})

test('条件复制的源版本或权限失败不能宣称兼容成功', async () => {
  const { fetcher } = createFetcher(call => call.headers?.['x-amz-copy-source']
    ? new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 200 }) : okHandler(call))
  const result = await runStorageSelfCheck(config(), { now, fetcher, origin: ORIGIN })
  assert.equal(result.ok, false)
  assert.equal(result.degraded, false)
  assert.equal(stepOf(result.steps, 'copy')?.ok, false)
  assert.equal(stepOf(result.steps, 'copy')?.code, 'copyFailed')
})

test('上传被拒绝时只返回上传步骤并给出可操作提示', async () => {
  const { calls, fetcher } = createFetcher(() => new Response('AccessDenied', { status: 403 }))
  const result = await runStorageSelfCheck(config(), { now, fetcher })
  assert.equal(result.ok, false)
  assert.equal(result.steps.length, 1)
  assert.equal(stepOf(result.steps, 'upload')?.ok, false)
  assert.match(stepOf(result.steps, 'upload')?.message || '', /403/)
  assert.equal(stepOf(result.steps, 'upload')?.code, 'httpFailure')
  assert.deepEqual(stepOf(result.steps, 'upload')?.params, [403])
  assert.equal(calls.length, 1)
})

test('读取内容不一致时判定读取步骤失败', async () => {
  const { fetcher } = createFetcher((call) => {
    if (call.method === 'PUT') return new Response('', { status: 200 })
    if (call.method === 'GET') return new Response('other-content', { status: 200 })
    return new Response(null, { status: 204 })
  })
  const result = await runStorageSelfCheck(config(), { now, fetcher })
  assert.equal(result.ok, false)
  assert.equal(stepOf(result.steps, 'read')?.ok, false)
  assert.match(stepOf(result.steps, 'read')?.message || '', /内容/)
  assert.equal(stepOf(result.steps, 'read')?.code, 'contentMismatch')
  assert.deepEqual(stepOf(result.steps, 'read')?.params, [SELF_CHECK_CONTENT.length, 'other-content'.length, 'text/plain;charset=UTF-8'])
})

test('CORS 预检缺少放行头时提示配置桶策略', async () => {
  const { fetcher } = createFetcher((call) => {
    if (call.method === 'OPTIONS') return new Response(null, { status: 204 })
    return okHandler(call)
  })
  const result = await runStorageSelfCheck(config(), { now, fetcher, origin: ORIGIN })
  assert.equal(result.ok, false)
  assert.equal(stepOf(result.steps, 'cors')?.ok, false)
  assert.match(stepOf(result.steps, 'cors')?.message || '', /CORS/)
})

test('CORS 预检未放行 content-type 请求头时判定失败', async () => {
  const { fetcher } = createFetcher((call) => {
    if (call.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': ORIGIN,
          'access-control-allow-methods': 'PUT,GET,HEAD',
          'access-control-allow-headers': 'x-custom-header'
        }
      })
    }
    return okHandler(call)
  })
  const result = await runStorageSelfCheck(config(), { now, fetcher, origin: ORIGIN })
  assert.equal(stepOf(result.steps, 'cors')?.ok, false)
  assert.equal(stepOf(result.steps, 'cors')?.code, 'corsFailed')
})

test('私有模式跳过公网直连检查，只有签名读取', async () => {
  const { calls, fetcher } = createFetcher(okHandler)
  const result = await runStorageSelfCheck(config({ accessMode: 'private' }), { now, fetcher, origin: ORIGIN })
  assert.equal(result.ok, true)
  assert.equal(result.degraded, false)
  assert.deepEqual(result.steps.map((step) => step.id), ['upload', 'read', 'copy', 'corsRead', 'delete', 'cors'])
  assert.equal(calls.filter((call) => call.method === 'GET').length, 2)
  assert.ok(calls[1].url.startsWith('https://s3.example.com/voicehub/'))
})

test('网络异常与配置缺失都以失败步骤返回，不抛异常', async () => {
  const throwingFetcher: StorageFetcher = async () => {
    throw new TypeError('fetch failed')
  }
  const networkResult = await runStorageSelfCheck(config(), { now, fetcher: throwingFetcher })
  assert.equal(networkResult.ok, false)
  assert.match(stepOf(networkResult.steps, 'upload')?.message || '', /无法连接存储端点/)

  const invalidResult = await runStorageSelfCheck(config({ bucket: null }), { now, fetcher: throwingFetcher })
  assert.equal(invalidResult.ok, false)
  assert.equal(invalidResult.steps[0].id, 'config')
})

test('HTTP 失败提示按状态码区分权限、桶不存在与区域', () => {
  assert.match(describeStorageHttpFailure(403, '上传'), /AccessKey/)
  assert.match(describeStorageHttpFailure(404, '读取'), /存储桶不存在/)
  assert.match(describeStorageHttpFailure(301, '上传'), /区域/)
  assert.match(describeStorageHttpFailure(500, '删除'), /500/)
})
