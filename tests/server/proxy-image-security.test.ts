import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import http, { createServer } from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import * as h3 from 'h3'
import {
  detectSafeImageMime,
  normalizeSafeImageMime,
  normalizeSafeMediaMime,
  resolveSafeProxyImageContentType,
  SANDBOX_CSP
} from '../../server/utils/safe-media-response.ts'

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
])
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
const WEBP_BYTES = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1')
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1')
const BMP_BYTES = Buffer.concat([Buffer.from('BM', 'ascii'), Buffer.alloc(14)])
const ICO_BYTES = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10])
const AVIF_BYTES = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
  0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00,
  0x6d, 0x69, 0x66, 0x31, 0x61, 0x76, 0x69, 0x66
])
const MP4_BYTES = Buffer.from([
  0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70,
  0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d
])
const SVG_BYTES = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  'utf8'
)

function loadImageProxy(options: {
  allowLoopback?: boolean
  lookup?: (hostname: string, opts: unknown) => Promise<Array<{ address: string; family: number }>>
} = {}) {
  const source = stripTypeScriptTypes(
    readFileSync(new URL('../../server/api/proxy/image.get.ts', import.meta.url), 'utf8')
  )
    .replace(/^import[\s\S]*?from\s*['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace('export default defineEventHandler', 'const handler = defineEventHandler')

  const dnsLookup = (
    _hostname: string,
    opts: unknown,
    callback: (err: Error | null, address?: unknown, family?: number) => void
  ) => {
    const resolved = [{ address: '127.0.0.1', family: 4 }]
    if (typeof opts === 'object' && opts !== null && (opts as { all?: boolean }).all) {
      callback(null, resolved)
      return
    }
    callback(null, '127.0.0.1', 4)
  }

  const bindings = {
    ...h3,
    isIP,
    http,
    https,
    lookup: options.lookup ?? (async () => [{ address: '127.0.0.1', family: 4 }]),
    dnsLookup,
    publicAddress: (address: string) =>
      options.allowLoopback ? true : !address.startsWith('10.') && !address.startsWith('127.'),
    getServerTimestamp: () => Date.now(),
    isServerlessRuntime: () => false,
    normalizeSafeImageMime,
    resolveSafeProxyImageContentType,
    SANDBOX_CSP,
    console: { log() {}, warn() {}, error() {} }
  }
  return new Function(...Object.keys(bindings), `${source}; return handler`)(
    ...Object.values(bindings)
  )
}

test('安全图片 MIME 与魔数校验拒绝 SVG/HTML/XML 与非位图伪装', () => {
  assert.equal(normalizeSafeImageMime('image/svg+xml'), null)
  assert.equal(normalizeSafeImageMime('image/svg+xml; charset=utf-8'), null)
  assert.equal(normalizeSafeImageMime('text/html'), null)
  assert.equal(normalizeSafeImageMime('application/xhtml+xml'), null)
  assert.equal(normalizeSafeImageMime('IMAGE/JPG; charset=binary'), 'image/jpeg')

  assert.equal(detectSafeImageMime(PNG_BYTES), 'image/png')
  assert.equal(detectSafeImageMime(JPEG_BYTES), 'image/jpeg')
  assert.equal(detectSafeImageMime(WEBP_BYTES), 'image/webp')
  assert.equal(detectSafeImageMime(GIF_BYTES), 'image/gif')
  assert.equal(detectSafeImageMime(BMP_BYTES), 'image/bmp')
  assert.equal(detectSafeImageMime(ICO_BYTES), 'image/x-icon')
  assert.equal(detectSafeImageMime(AVIF_BYTES), 'image/avif')
  assert.equal(detectSafeImageMime(MP4_BYTES), null)
  assert.equal(detectSafeImageMime(SVG_BYTES), null)

  // CDN 声明 JPEG 实际返回 WebP 时保留可用性并以真实位图类型返回
  assert.equal(resolveSafeProxyImageContentType('image/jpeg', WEBP_BYTES), 'image/webp')
  // 上游伪装 Content-Type 为 image/png 但正文为 SVG 时必须拒绝
  assert.equal(resolveSafeProxyImageContentType('image/png', SVG_BYTES), null)
  assert.equal(resolveSafeProxyImageContentType('image/svg+xml', SVG_BYTES), null)
})

test('音频媒体代理 MIME 白名单拒绝所有可执行文档类型', () => {
  assert.equal(normalizeSafeMediaMime('audio/mpeg; charset=binary'), 'audio/mpeg')
  assert.equal(normalizeSafeMediaMime('video/mp4'), 'video/mp4')
  assert.equal(normalizeSafeMediaMime('application/octet-stream'), 'application/octet-stream')
  assert.equal(normalizeSafeMediaMime(undefined), 'application/octet-stream')

  for (const dangerous of [
    'image/svg+xml',
    'text/html',
    'application/xhtml+xml',
    'text/xml',
    'application/xml',
    'application/json',
    'text/javascript',
    'application/javascript',
    'audio/svg+xml'
  ]) {
    assert.equal(normalizeSafeMediaMime(dangerous), null, dangerous)
  }
})

test('真实 HTTP 端到端：图片代理拒绝 SVG 与伪装正文，放行真实位图并附加沙箱 CSP', async () => {
  let hits = 0
  const upstream = createServer((req, res) => {
    hits++
    if (req.url === '/evil.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' })
      res.end(SVG_BYTES)
      return
    }
    if (req.url === '/fake.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(SVG_BYTES)
      return
    }
    if (req.url === '/real.png') {
      res.writeHead(200, { 'Content-Type': 'image/png; charset=binary' })
      res.end(PNG_BYTES)
      return
    }
    if (req.url === '/cdn-webp.jpg') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' })
      res.end(WEBP_BYTES)
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const port = (upstream.address() as { port: number }).port

  const app = h3.createApp()
  const router = h3.createRouter()
  router.get('/api/proxy/image', loadImageProxy({ allowLoopback: true }))
  app.use(router.handler)
  const webHandler = h3.toWebHandler(app)

  try {
    // 1. SVG 响应在 header 校验阶段立即 415 拒绝，不触发重试
    hits = 0
    const svgRes = await webHandler(
      new Request(`http://voicehub.invalid/api/proxy/image?url=${encodeURIComponent(`http://media.invalid:${port}/evil.svg`)}`)
    )
    assert.equal(svgRes.status, 415)
    assert.equal(hits, 1)
    assert.ok(!(await svgRes.text()).includes('<script>'))

    // 2. 上游伪装 image/png 但正文为 SVG 时 415 拒绝，不触发重试
    hits = 0
    const fakeRes = await webHandler(
      new Request(`http://voicehub.invalid/api/proxy/image?url=${encodeURIComponent(`http://media.invalid:${port}/fake.png`)}`)
    )
    assert.equal(fakeRes.status, 415)
    assert.equal(hits, 1)

    // 3. 真实 PNG 正常放行，且带沙箱 CSP、nosniff 与规范 MIME
    const pngRes = await webHandler(
      new Request(`http://voicehub.invalid/api/proxy/image?url=${encodeURIComponent(`http://media.invalid:${port}/real.png`)}`)
    )
    assert.equal(pngRes.status, 200)
    assert.equal(pngRes.headers.get('content-type'), 'image/png')
    assert.equal(pngRes.headers.get('content-security-policy'), SANDBOX_CSP)
    assert.equal(pngRes.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(Buffer.from(await pngRes.arrayBuffer()), PNG_BYTES)

    // 4. CDN 声明 JPEG 实为 WebP 时正常放行并输出真实位图 MIME
    const webpRes = await webHandler(
      new Request(`http://voicehub.invalid/api/proxy/image?url=${encodeURIComponent(`http://media.invalid:${port}/cdn-webp.jpg`)}`)
    )
    assert.equal(webpRes.status, 200)
    assert.equal(webpRes.headers.get('content-type'), 'image/webp')
    assert.equal(webpRes.headers.get('content-security-policy'), SANDBOX_CSP)

    // 5. 重复或非法 url 参数返回 400
    const multiParamRes = await webHandler(
      new Request('http://voicehub.invalid/api/proxy/image?url=http://a.invalid&url=http://b.invalid')
    )
    assert.equal(multiParamRes.status, 400)
    const malformedRes = await webHandler(
      new Request('http://voicehub.invalid/api/proxy/image?url=not-a-valid-url')
    )
    assert.equal(malformedRes.status, 400)
  } finally {
    await new Promise<void>((resolve, reject) =>
      upstream.close((err) => (err ? reject(err) : resolve()))
    )
  }
})

test('图片代理拦截内网域名解析时返回 403 且不泄漏内网 IP', async () => {
  const app = h3.createApp()
  const router = h3.createRouter()
  router.get(
    '/api/proxy/image',
    loadImageProxy({
      allowLoopback: false,
      lookup: async () => [{ address: '10.23.45.67', family: 4 }]
    })
  )
  app.use(router.handler)
  const webHandler = h3.toWebHandler(app)

  const res = await webHandler(
    new Request('http://voicehub.invalid/api/proxy/image?url=https://internal.corp.invalid/a.png')
  )
  assert.equal(res.status, 403)
  const body = await res.text()
  assert.ok(!body.includes('10.23.45.67'), '错误响应不得暴露解析出的内网 IP')
})
