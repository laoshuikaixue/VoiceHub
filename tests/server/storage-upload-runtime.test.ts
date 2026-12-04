import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import test from 'node:test'
import { publicAddress, unacceptableAddress } from '../../server/utils/music-source-plugins/network.ts'
import { verifyAndPromoteStorageFile } from '../../server/utils/storage/file-verify.ts'
import { presignStorageUrl } from '../../server/utils/storage/s3-presign.ts'
import { mapSongStorageSettings } from '../../server/utils/storage/song-storage.ts'

// 使用真实 HTTP 与出站传输实现，仅替换上游存储服务和本地化错误构造。
const source = readFileSync(new URL('../../server/utils/outbound-url.ts', import.meta.url), 'utf8')
const code = stripTypeScriptTypes(source.replace(/^import[\s\S]*?from ['"][^'"]+['"]\r?$/gm, '')).replace(/^export /gm, '')
const createApiError = (statusCode: number, code: string, message: string) => Object.assign(new Error(message), { statusCode, data: { code } })
const { fetchSafeOutbound } = new Function('isIP', 'lookup', 'http', 'https', 'createApiError', 'SERVER_ERROR_CODES', 'publicAddress', 'unacceptableAddress', `${code}\nreturn { fetchSafeOutbound }`)(
  isIP, lookup, http, https, createApiError, new Proxy({}, { get: (_target, key) => key }), publicAddress, unacceptableAddress
)
const previous = process.env.BACKUP_BLOCK_PRIVATE_NETWORK
test.beforeEach(() => { delete process.env.BACKUP_BLOCK_PRIVATE_NETWORK })
test.afterEach(() => {
  if (previous === undefined) delete process.env.BACKUP_BLOCK_PRIVATE_NETWORK
  else process.env.BACKUP_BLOCK_PRIVATE_NETWORK = previous
})

async function storage(t: any, options: { size?: number; corruptSource?: boolean; corruptFinal?: boolean; oversized?: boolean; mutateTemporary?: boolean } = {}) {
  const size = options.size ?? 2 * 1024 * 1024 + 17
  const original = Buffer.alloc(size, 0x11)
  original.set(Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00\x00\x00'))
  const temporary = 'songs/_uploads/session.mp3'
  const final = 'songs/song-audio/session/final.mp3'
  const objects = new Map<string, Buffer>([[temporary, Buffer.from(original)]])
  if (options.corruptSource) objects.get(temporary)!.fill(0, 0, 12)
  const writes: string[] = []
  const server = http.createServer(async (req, res) => {
    try {
      const key = decodeURIComponent(new URL(req.url!, 'http://test').pathname.replace(/^\/voicehub\//, ''))
      if (req.method === 'PUT') {
        assert.equal(req.headers['x-amz-copy-source'], undefined)
        assert.equal(req.headers['content-length'], String(size))
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        const saved = Buffer.concat(chunks)
        assert.equal(saved.length, size)
        objects.set(key, saved)
        writes.push(key)
        if (options.corruptFinal) objects.get(key)![100] ^= 1
        if (options.mutateTemporary) objects.get(temporary)!.fill(0)
        res.writeHead(200)
        res.end()
        return
      }
      const stored = objects.get(key)
      if (!stored) { res.writeHead(404); res.end(); return }
      res.setHeader('Content-Type', 'audio/mpeg')
      if (req.method === 'HEAD') {
        res.setHeader('Content-Length', size)
        res.end()
        return
      }
      const range = /^bytes=(\d+)-(\d+)$/.exec(String(req.headers.range || ''))
      if (range) {
        const start = Number(range[1])
        const end = Math.min(Number(range[2]), stored.length - 1)
        res.writeHead(206, { 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stored.length}` })
        res.end(stored.subarray(start, end + 1))
      } else {
        const body = options.oversized ? Buffer.concat([stored, Buffer.from([1])]) : stored
        res.writeHead(200, { 'Content-Length': body.length })
        res.end(body)
      }
    } catch (error) { res.destroy(error as Error) }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const runtime = mapSongStorageSettings({ songStorageProvider: 'custom-s3', songStorageAccessMode: 'private',
    songStorageEndpoint: `http://127.0.0.1:${address.port}`, songStorageBucket: 'voicehub',
    songStorageAccessKey: 'test', songStorageSecretKey: 'test' })
  const request = async (config: any, key: string, method: any, headers: any = {}, signal: any, settings: any = {}) => {
    const signed = presignStorageUrl({ config, key, method, headers, expiresIn: 300, now: new Date('2026-12-04T00:00:00Z') })
    return fetchSafeOutbound(signed.url, { method, headers: signed.headers, signal, ...settings })
  }
  const file = { temporaryKey: temporary, expectedSize: size, contentType: 'audio/mpeg', extension: 'mp3' }
  return { runtime, file, final, temporary, request, objects, original, writes }
}

test('真实 HTTP 无 ETag 上游：流式读取超过默认 1 MB、转存并完整读回', async t => {
  const mock = await storage(t, { mutateTemporary: true })
  const result = await verifyAndPromoteStorageFile(mock.runtime.config, mock.file, mock.final, mock.request)
  assert.equal(result.objectKey, mock.final)
  assert.equal(result.etag, null)
  assert.equal(result.size, mock.original.length)
  assert.deepEqual(mock.writes, [mock.final])
  assert.deepEqual(mock.objects.get(mock.final), mock.original)
  assert.notDeepEqual(mock.objects.get(mock.temporary), mock.original)
})

test('真实 HTTP 上游隐藏超长正文或伪装文件头时不能转存', async t => {
  for (const options of [{ oversized: true }, { corruptSource: true }]) {
    const mock = await storage(t, { size: 1024, ...options })
    await assert.rejects(verifyAndPromoteStorageFile(mock.runtime.config, mock.file, mock.final, mock.request))
    assert.equal(mock.writes.length, 0)
  }
})

test('真实 HTTP 成品同大小但内容损坏时拒绝完成', async t => {
  const mock = await storage(t, { size: 1024, corruptFinal: true })
  await assert.rejects(verifyAndPromoteStorageFile(mock.runtime.config, mock.file, mock.final, mock.request),
    (error: any) => error.code === 'STORAGE_FILE_VERIFY_FAILED')
  assert.deepEqual(mock.writes, [mock.final])
})
