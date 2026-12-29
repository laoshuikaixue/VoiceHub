import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

/**
 * 分享链接解析接口：参数校验与解析结果/错误码透传。
 */

const entry = fileURLToPath(new URL('../../server/api/music/resolve-share.post.ts', import.meta.url))

const modules: Record<string, string> = {
  h3: `export const defineEventHandler = fn => fn; export const readBody = async event => event.body;`,
  '~~/server/utils/apiError': `export const createApiError = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });`,
  '~~/server/config/constants': `export const SERVER_ERROR_CODES = {
    COMMON_INVALID_PARAMS: 'COMMON_INVALID_PARAMS',
    COMMON_RATE_LIMITED_SECONDS: 'COMMON_RATE_LIMITED_SECONDS'
  };`,
  '~~/server/utils/rateLimiter': `export const checkDistributedRateLimit = async (key, limit, windowMs) => {
    globalThis.__shareRateKeys.push(key);
    return { isAllowed: globalThis.__shareRateAllowed !== false, remaining: 0, resetTime: 0 };
  };`,
  '~~/server/utils/ip-utils': `export const getClientIP = () => '127.0.0.1';`,
  '~~/server/utils/share-song-resolver': `export const resolveShareSong = async text => {
    if (text.includes('fail')) throw Object.assign(new Error('boom'), { statusCode: 502, code: 'SHARE_LINK_RESOLVE_FAILED' });
    return { platform: 'netease', result: { id: '1', musicId: '1', title: '晴天', artist: '周杰伦' } };
  };`
}

const compiled = await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [{
    name: 'route-fixture',
    setup(b) {
      b.onResolve({ filter: /^(h3|~~\/server\/)/ }, args => ({ path: args.path, namespace: 'fixture' }))
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: modules[args.path], loader: 'ts' }))
    }
  }]
})

const { default: handler } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`
)

globalThis.__shareRateAllowed = true
globalThis.__shareRateKeys = []

test('空内容或超长内容返回参数错误', async () => {
  globalThis.__shareRateAllowed = true
  await assert.rejects(
    () => handler({ body: { text: '   ' } }),
    (error: any) => error.code === 'COMMON_INVALID_PARAMS'
  )
  await assert.rejects(
    () => handler({ body: { text: 'x'.repeat(501) } }),
    (error: any) => error.code === 'COMMON_INVALID_PARAMS'
  )
})

test('超过频率限制返回 429 限流错误码', async () => {
  globalThis.__shareRateAllowed = true
  globalThis.__shareRateKeys = []
  await handler({ context: { user: { id: 7 } }, body: { text: 'https://music.163.com/song?id=1' } })
  assert.deepEqual(globalThis.__shareRateKeys, ['music:resolve-share:user:7', 'music:resolve-share:ip:127.0.0.1'])

  globalThis.__shareRateAllowed = false
  await assert.rejects(
    () => handler({ context: { user: { id: 7 } }, body: { text: 'https://music.163.com/song?id=1' } }),
    (error: any) => error.code === 'COMMON_RATE_LIMITED_SECONDS' && error.statusCode === 429
  )
  globalThis.__shareRateAllowed = true
})

test('解析成功返回平台与歌曲结果', async () => {
  const response = await handler({ body: { text: 'https://music.163.com/song?id=1' } })
  assert.equal(response.success, true)
  assert.equal(response.platform, 'netease')
  assert.equal(response.result.title, '晴天')
})

test('解析器错误码原样抛出', async () => {
  await assert.rejects(
    () => handler({ body: { text: 'fail' } }),
    (error: any) => error.code === 'SHARE_LINK_RESOLVE_FAILED'
  )
})
