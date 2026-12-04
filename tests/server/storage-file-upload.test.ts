import assert from 'node:assert/strict'
import test from 'node:test'
import { probeStorageObject, verifyAndPromoteStorageFile, verifyStorageObjectHeader } from '../../server/utils/storage/file-verify.ts'
import { mapSongStorageSettings } from '../../server/utils/storage/song-storage.ts'

const runtime = mapSongStorageSettings({ storageAccessMode: 'private', storageEndpoint: 'https://s3.example.com',
  storageBucket: 'voicehub', storageAccessKey: 'test', storageSecretKey: 'test' })
const file = { temporaryKey: 'songs/_uploads/id.mp3', extension: 'mp3', expectedSize: 1024, contentType: 'audio/mpeg' }
const mp3Header = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0])
const objectHeaders = (size = '1024', type = 'audio/mpeg', etag = '"v1"') => new Headers({
  'content-length': size, 'content-type': type, etag
})

test('校验通过后按源 ETag 条件复制并复核成品', async () => {
  const calls: Array<{ method: string; key: string; headers: Record<string, string> }> = []
  const request = async (_config: any, key: string, method: any, sent: Record<string, string> = {}) => {
    calls.push({ method, key, headers: sent })
    if (method === 'HEAD') return new Response(null, { status: 200, headers: objectHeaders() })
    if (method === 'GET') return new Response(mp3Header, { status: 206, headers: { 'content-range': 'bytes 0-12/1024' } })
    return new Response('<CopyObjectResult><ETag>"v2"</ETag></CopyObjectResult>', { status: 200 })
  }
  const result = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/song-audio/id/v.mp3', request as any)
  assert.equal(result.objectKey, 'songs/song-audio/id/v.mp3')
  assert.equal(result.copied, true)
  assert.deepEqual(calls.map(call => call.method), ['HEAD', 'GET', 'PUT', 'HEAD'])
  assert.equal(calls[2].headers['x-amz-copy-source-if-match'], '"v1"')
  assert.equal(calls[1].headers['If-Match'], '"v1"')
})

test('不支持 HEAD 时改用只读响应头的 GET 探测，并接受通用类型', async () => {
  const request = async (_config: any, _key: string, method: any, _headers: any, _signal: any, options: any) => {
    if (method === 'HEAD') return new Response(null, { status: 405 })
    assert.equal(options?.headersOnly, true)
    return new Response(null, { status: 206, headers: new Headers({
      'content-range': 'bytes 0-0/1024', 'content-type': 'application/octet-stream', etag: '"v1"'
    }) })
  }
  const result = await probeStorageObject(runtime.config, file.temporaryKey!, file, request as any)
  assert.deepEqual(result, { size: 1024, etag: '"v1"', contentType: 'application/octet-stream' })
})

test('实际大小、类型或文件头不符时拒绝', async () => {
  const sizeMismatch = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: objectHeaders('2048') }) : new Response(mp3Header, { status: 206 }) as any).catch(error => error)
  assert.ok(sizeMismatch instanceof Error)

  const typeMismatch = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: objectHeaders('1024', 'text/html') }) : new Response(mp3Header, { status: 206 }) as any).catch(error => error)
  assert.ok(typeMismatch instanceof Error)

  const headerMismatch = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: objectHeaders() }) :
      method === 'GET' ? new Response(new TextEncoder().encode('<html>bad</html>'), { status: 206 }) :
        new Response('<CopyObjectResult/>', { status: 200 }) as any).catch(error => error)
  assert.ok(headerMismatch instanceof Error)

  const missing = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async () =>
    new Response(null, { status: 404 }) as any).catch(error => error)
  assert.ok(missing instanceof Error)
})

test('条件复制的鉴权、源对象变化或 HTTP 200 XML 错误不允许降级', async () => {
  for (const status of [403, 412, 200]) {
    let relayRequests = 0
    const request = async (_config: any, _key: string, method: string, _headers: any, _signal: any, options: any) => {
      if (options?.body || options?.onChunk) relayRequests++
      if (method === 'HEAD') return new Response(null, { headers: objectHeaders() })
      if (method === 'GET') return new Response(mp3Header, { status: 206 })
      return new Response('<Error><Code>PreconditionFailed</Code></Error>', { status })
    }
    await assert.rejects(verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', request as any))
    assert.equal(relayRequests, 0)
  }
})

test('读取条件不满足时不能移除 If-Match 后重试', async () => {
  let reads = 0
  await assert.rejects(verifyStorageObjectHeader(runtime.config, file.temporaryKey!, 'mp3', '"v1"', async () => {
    reads++
    return new Response(null, { status: 412 })
  }))
  assert.equal(reads, 1)
})

function relayRequest(options: { etag?: string; corruptFinal?: boolean; corruptSource?: boolean; actualSize?: number; copyStatus?: number } = {}) {
  const content = Buffer.alloc(options.actualSize ?? file.expectedSize)
  content.set(mp3Header)
  if (options.corruptSource) content.fill(0, 0, mp3Header.length)
  let saved = Buffer.alloc(0)
  let uploadedKey: string | undefined
  let conditionUsed = false
  const request = async (_config: any, key: string, method: string, headers: any = {}, _signal: any, settings: any = {}) => {
    const metadata = objectHeaders()
    if (options.etag) metadata.set('etag', options.etag)
    else metadata.delete('etag')
    if (method === 'HEAD') return new Response(null, { headers: metadata })
    if (method === 'PUT') {
      if (headers['x-amz-copy-source']) {
        return new Response('<Error><Code>NotImplemented</Code></Error>', { status: options.copyStatus ?? 501 })
      }
      assert.equal(headers['Content-Length'], String(file.expectedSize))
      assert.ok(settings.body?.pipe)
      const chunks: Buffer[] = []
      for await (const chunk of settings.body) chunks.push(Buffer.from(chunk))
      saved = Buffer.concat(chunks)
      uploadedKey = key
      return new Response(null, { status: 200 })
    }
    if (headers.Range) return new Response(mp3Header, { status: 206, headers: metadata })
    assert.equal(settings.maxBytes, file.expectedSize)
    assert.equal(settings.truncate, undefined)
    if (key === file.temporaryKey) conditionUsed = Boolean(headers['If-Match'])
    const body = key === file.temporaryKey ? content : Buffer.from(saved)
    if (options.corruptFinal && key !== file.temporaryKey) body[100] ^= 1
    for (let offset = 0; offset < body.length; offset += 17) await settings.onChunk(body.subarray(offset, offset + 17))
    return new Response(null, { headers: metadata })
  }
  return { request, content, uploadedKey: () => uploadedKey, saved: () => saved, conditionUsed: () => conditionUsed }
}

test('现场无 ETag 的 HEAD 200：完整校验后转存独立成品并读回', async () => {
  const mock = relayRequest()
  const result = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', mock.request as any)
  assert.equal(result.etag, null)
  assert.equal(result.copied, true)
  assert.equal(result.objectKey, 'songs/final.mp3')
  assert.notEqual(result.objectKey, file.temporaryKey)
  assert.equal(mock.uploadedKey(), result.objectKey)
  assert.deepEqual(mock.saved(), mock.content)
  assert.equal(mock.conditionUsed(), false)
})

test('不支持条件复制时转存完整内容，不登记可覆盖的临时 key', async () => {
  const mock = relayRequest({ etag: '"v1"' })
  const result = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', mock.request as any)
  assert.equal(result.objectKey, 'songs/final.mp3')
  assert.deepEqual(mock.saved(), mock.content)
  assert.equal(mock.conditionUsed(), true)
})

test('预签名复制返回 404（R2 只放行 GET/HEAD/PUT/DELETE）时改走服务端转存', async () => {
  const mock = relayRequest({ etag: '"v1"', copyStatus: 404 })
  const result = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', mock.request as any)
  assert.equal(result.objectKey, 'songs/final.mp3')
  assert.deepEqual(mock.saved(), mock.content)
  assert.equal(mock.conditionUsed(), true)
})

test('无 ETag 的正文仍必须通过大小、魔数和成品 SHA-256 校验', async () => {
  for (const options of [{ corruptSource: true }, { actualSize: 1000 }, { actualSize: 1100 }, { corruptFinal: true }]) {
    const mock = relayRequest(options)
    await assert.rejects(verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', mock.request as any),
      (error: any) => error.code === 'STORAGE_FILE_VERIFY_FAILED')
    if (!('corruptFinal' in options)) assert.equal(mock.uploadedKey(), undefined)
  }
})

test('不得把临时 key 当作成品或接受非法声明大小', async () => {
  const mock = relayRequest()
  await assert.rejects(verifyAndPromoteStorageFile(runtime.config, file, file.temporaryKey!, mock.request as any))
  await assert.rejects(verifyAndPromoteStorageFile(runtime.config, { ...file, expectedSize: 0 }, 'songs/final.mp3', mock.request as any))
})
