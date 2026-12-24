import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { createApp, defineEventHandler, getHeader, getRequestURL, setHeader, toWebHandler } from 'h3'
import ts from 'typescript'
import { getRequestPathname } from '../../server/utils/request-path.ts'
import { API_DEFAULT_CSP } from '../../server/utils/safe-media-response.ts'

function createTestHandler() {
  const source = readFileSync(new URL('../../server/middleware/01.security-headers.ts', import.meta.url), 'utf8')
  const handler = runInNewContext(
    ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText.replace(/^import .*;\r?$/gm, '').replace('export default ', ''),
    { defineEventHandler, getHeader, getRequestURL, setHeader, getRequestPathname, API_DEFAULT_CSP }
  )
  const app = createApp()
  app.use(handler)
  app.use(defineEventHandler(() => '测试页面'))
  return toWebHandler(app)
}

test('页面允许本站申请麦克风，保留其他设备限制', async () => {
  const response = await createTestHandler()(new Request('http://localhost/'))
  assert.equal(response.status, 200)
  const policy = response.headers.get('permissions-policy')!
  const directives = new Map(policy.split(',').map((value) => {
    const [name, allowlist] = value.trim().split('=')
    return [name, allowlist]
  }))
  assert.equal(directives.get('microphone'), '(self)')
  for (const feature of ['geolocation', 'camera', 'payment', 'usb', 'magnetometer', 'gyroscope', 'accelerometer']) {
    assert.equal(directives.get(feature), '()')
  }
  assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN')
})

test('绑定确认页与编码路径均不发送来源地址', async () => {
  const handler = createTestHandler()
  for (const path of ['/bind/ticket', '/b%69nd/ticket', '/%62ind/ticket/']) {
    const response = await handler(new Request(`https://localhost${path}`))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  }
})

test('API 路由默认下发严格 CSP，普通页面不受误伤', async () => {
  const handler = createTestHandler()
  for (const path of ['/api/site-config', '/api/proxy/image', '/a%70i/proxy/image']) {
    const response = await handler(new Request(`https://localhost${path}`))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-security-policy'), API_DEFAULT_CSP)
  }
  const pageResponse = await handler(new Request('https://localhost/'))
  assert.equal(pageResponse.headers.get('content-security-policy'), null)
})
