import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyAndPromoteStorageFile } from '../../server/utils/storage/file-verify.ts'
import { mapSongStorageSettings } from '../../server/utils/storage/song-storage.ts'

const runtime = mapSongStorageSettings({ songStorageAccessMode: 'private', songStorageEndpoint: 'https://s3.example.com',
  songStorageBucket: 'voicehub', songStorageAccessKey: 'test', songStorageSecretKey: 'test' })
const file = { temporaryKey: 'songs/_uploads/id.mp3', extension: 'mp3', expectedSize: 1024, contentType: 'audio/mpeg' }
const mp3Header = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0])
const headers = (size = '1024', type = 'audio/mpeg', etag = '"v1"') => new Headers({
  'content-length': size, 'content-type': type, etag
})

test('校验通过后按源 ETag 条件复制并复核成品', async () => {
  const calls: Array<{ method: string; key: string; headers: Record<string, string> }> = []
  const request = async (config: any, key: string, method: any, sent: Record<string, string> = {}) => {
    calls.push({ method, key, headers: sent })
    if (method === 'HEAD') return new Response(null, { status: 200, headers: headers() })
    if (method === 'GET') return new Response(mp3Header, { status: 206, headers: { 'content-range': 'bytes 0-12/1024' } })
    return new Response('<CopyObjectResult><ETag>"v2"</ETag></CopyObjectResult>', { status: 200 })
  }
  const result = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/song-audio/id/v.mp3', request as any)
  assert.equal(result.size, 1024)
  assert.deepEqual(calls.map(call => call.method), ['HEAD', 'GET', 'PUT', 'HEAD'])
  assert.equal(calls[2].key, 'songs/song-audio/id/v.mp3')
  assert.equal(calls[2].headers['x-amz-copy-source-if-match'], '"v1"')
  assert.equal(calls[1].headers['If-Match'], '"v1"')
})

test('实际大小、类型或文件头不符时拒绝', async () => {
  const sizeMismatch = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: headers('2048') }) : new Response(mp3Header, { status: 206 }) as any).catch(error => error)
  assert.ok(sizeMismatch instanceof Error)

  const typeMismatch = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: headers('1024', 'text/html') }) : new Response(mp3Header, { status: 206 }) as any).catch(error => error)
  assert.ok(typeMismatch instanceof Error)

  const headerMismatch = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: headers() }) :
      method === 'GET' ? new Response(new TextEncoder().encode('<html>bad</html>'), { status: 206 }) :
        new Response('<CopyObjectResult/>', { status: 200 }) as any).catch(error => error)
  assert.ok(headerMismatch instanceof Error)
})

test('复制返回 200 但响应体报错或缺少 Range 时拒绝', async () => {
  const copyError = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: headers() }) :
      method === 'GET' ? new Response(mp3Header, { status: 206 }) :
        new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 200 }) as any).catch(error => error)
  assert.ok(copyError instanceof Error)

  const noRange = await verifyAndPromoteStorageFile(runtime.config, file, 'songs/final.mp3', async (_c, _k, method) =>
    method === 'HEAD' ? new Response(null, { status: 200, headers: headers() }) :
      new Response(mp3Header, { status: 200 }) as any).catch(error => error)
  assert.ok(noRange instanceof Error)
})
