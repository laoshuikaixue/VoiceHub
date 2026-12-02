import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { EventEmitter } from 'node:events'

const resolverSource = readFileSync('server/utils/music-source-plugins/resolver.ts', 'utf8')
const resolverCode = stripTypeScriptTypes(resolverSource.slice(resolverSource.indexOf('export async function resolvePlugins'),
  resolverSource.indexOf('export async function pluginLyric'))).replace('export async function', 'async function')

async function resolveTicket(preferProxy: boolean, headers: Record<string, string> = { 'User-Agent': '测试' }) {
  const create = new Function('dependencies', `
    const { db, limits, getServerTimestamp, availablePlugins, headers } = dependencies
    const failures = new Map(), cache = new Map(), resolving = new Map(), CACHE_SIZE = 200
    const enabledCatalog = async () => true, itemFor = async () => ({ id: 'track' })
    const networkUrl = () => {}, isEncryptedAudioUrl = () => false
    const MUSIC_PLUGIN_LX_SOURCES = {}, musicSourcePlugins = {}, eq = () => null
    const call = async () => ({ url: 'https://origin.example/song.mp3', headers })
    const seal = value => JSON.stringify(value), pluginError = code => new Error(code)
    ${resolverCode}
    return resolvePlugins
  `)
  const resolve = create({
    db: { select: () => ({ from: () => ({ where: async () => [{ enabled: true }] }) }) },
    headers,
    limits: { batchMs: 20000, mediaProxyMs: 60000 }, getServerTimestamp: () => 1000,
    availablePlugins: async () => [{ row: { id: 'plugin-a' }, artifact: { hash: 'hash', revision: 'revision', capability: { protocol: 'musicfree' } } }]
  })
  const result = await resolve({ catalog: 'plugin:a', externalId: 'track' }, 'standard', [], 1, undefined, preferProxy)
  assert.equal(result.playbackMode, 'proxy')
  return JSON.parse(result.url.split('?ticket=')[1])
}

type MediaTicket = { url: string; headers: Record<string, string>; pluginId: string; catalog: string; userId: number; preferProxy?: boolean }

function mediaHandler(ticket: MediaTicket, serverless: boolean, enabled = true) {
  const source = readFileSync('server/api/music-source-plugins/media.get.ts', 'utf8')
  const plain = stripTypeScriptTypes(source.slice(source.indexOf('let streams')))
    .replace('export default defineEventHandler', 'return defineEventHandler')
  const calls = { probes: 0, streams: 0, redirect: 0 }
  const create = new Function('dependencies', `
    const { db, enabledCatalog, probeFinalUrl, openNetwork, sendStream, sendRedirect, limits,
      isServerlessRuntime, unseal } = dependencies
    const musicSourcePlugins = {}, and = () => null, eq = () => null, isNull = () => null
    const checkDistributedRateLimit = async () => ({ isAllowed: true }), getClientIP = () => '127.0.0.1'
    const getQuery = () => ({ ticket: '签名票据', preferProxy: true }), getRequestHeader = () => undefined
    const setHeader = () => {}, setResponseStatus = () => {}, defineEventHandler = handler => handler
    const pluginError = (code, statusCode) => Object.assign(new Error(code), { statusCode })
    ${plain}
  `)
  const handler = create({
    db: { select: () => ({ from: () => ({ where: async () => [{ enabled }] }) }) },
    enabledCatalog: async () => enabled,
    probeFinalUrl: async () => { calls.probes++; return { url: 'https://cdn.example/song.mp3' } },
    openNetwork: async () => { calls.streams++; return { statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, destroy() {} } },
    sendStream: async () => '音频流', sendRedirect: () => { calls.redirect++; return '重定向' },
    limits: { mediaProbeMs: 5000, mediaProxyServerlessMs: 25000, mediaProxyMs: 60000 },
    isServerlessRuntime: () => serverless, unseal: () => ticket
  })
  return { calls, run: () => handler({ node: { res: new EventEmitter() } }) }
}

test('预取的代理要求写入签名票据，serverless 消费时保持同源响应', async () => {
  const ticket = await resolveTicket(true, {})
  assert.equal(ticket.preferProxy, true)
  const f = mediaHandler(ticket, true)
  assert.equal(await f.run(), '音频流')
  assert.deepEqual(f.calls, { probes: 0, streams: 1, redirect: 0 })
})

test('普通播放票据保留 serverless 重定向优化，查询参数不能改变签名模式', async () => {
  const ticket = await resolveTicket(false)
  assert.notEqual(ticket.preferProxy, true)
  const f = mediaHandler(ticket, true)
  assert.equal(await f.run(), '重定向')
  assert.deepEqual(f.calls, { probes: 1, streams: 0, redirect: 1 })
})

test('无代理模式字段的旧票据仍使用原 serverless 重定向路径', async () => {
  const ticket = await resolveTicket(false)
  delete ticket.preferProxy
  const f = mediaHandler(ticket, true)
  assert.equal(await f.run(), '重定向')
  assert.deepEqual(f.calls, { probes: 1, streams: 0, redirect: 1 })
})

test('自托管代理行为不变，强制代理也不得绕过插件禁用校验', async () => {
  const ticket = await resolveTicket(true)
  const hosted = mediaHandler(ticket, false)
  assert.equal(await hosted.run(), '音频流')
  assert.deepEqual(hosted.calls, { probes: 0, streams: 1, redirect: 0 })
  const disabled = mediaHandler(ticket, true, false)
  await assert.rejects(disabled.run(), { message: 'PLUGIN_UNAVAILABLE', statusCode: 403 })
  assert.deepEqual(disabled.calls, { probes: 0, streams: 0, redirect: 0 })
})
