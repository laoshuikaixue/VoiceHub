import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
import { parse, compileScript, compileTemplate } from 'vue/compiler-sfc'
import { canUseAdminPage, hasPermission } from '../../app/utils/admin-permissions.ts'
import { summarizeScheduleDuration, estimateBroadcastDuration } from '../../app/utils/schedule-duration.ts'
import { createBroadcastClockMonitor } from '../../app/utils/broadcast-session.ts'
import { admin as zhAdmin, serverErrors as zhErrors, siteConfig as zhSiteConfig } from '../../app/utils/locale/zh-CN.ts'
import { admin as enAdmin, serverErrors as enErrors, siteConfig as enSiteConfig } from '../../app/utils/locale/en-US.ts'
import { resolveAdminRouteGuard } from '../../server/utils/admin-permission-routes.ts'

test('歌单汇总单独统计缺失时长，而估算遵循正在播放的曲目及结束策略', () => {
  assert.deepEqual(summarizeScheduleDuration([{ song: { durationSeconds: 60 } }, { song: { durationSeconds: 0 } }, { song: {} }]), {
    seconds: 60, unknown: 2
  })
  assert.equal(estimateBroadcastDuration([60, 90], 10, 70, false, false), 140)
  assert.equal(estimateBroadcastDuration([60, 90], 10, 70, false, true), 70)
  assert.equal(estimateBroadcastDuration([60, 90], 10, 50, false, false), 50)
  assert.equal(estimateBroadcastDuration([60, 90], 10, -10, true, false), 50)
  assert.equal(estimateBroadcastDuration([60, null], 10, 70, false, false), null)
})

test('时钟仅在持续失联后提示中断，并在连续收到三次有效响应后恢复', () => {
  const monitor = createBroadcastClockMonitor(0)
  assert.equal(monitor.status(0), 'connecting')
  assert.equal(monitor.confirm(50), 'connected')
  monitor.fail()
  assert.equal(monitor.status(6049), 'connected')
  assert.equal(monitor.status(6050), 'disconnected')
  assert.equal(monitor.confirm(6300), 'disconnected')
  assert.equal(monitor.confirm(7800), 'disconnected')
  monitor.fail()
  assert.equal(monitor.confirm(9300), 'disconnected')
  assert.equal(monitor.confirm(10800), 'disconnected')
  assert.equal(monitor.confirm(12300), 'connected')
  assert.equal(createBroadcastClockMonitor(0).status(6000), 'disconnected')
})

test('播放控制权限区分查看、操作、设置和标记，并遵循显式拒绝', () => {
  const entry = 'priv:admin-console'
  assert.equal(canUseAdminPage([entry, 'page:playback'], 'playback'), false)
  assert.equal(canUseAdminPage([entry, 'playback:read'], 'playback'), true)
  assert.equal(canUseAdminPage([entry, 'playback:control'], 'playback'), true)
  assert.equal(canUseAdminPage([entry, 'playback:control', '!playback:read'], 'playback'), false)
  assert.equal(canUseAdminPage([entry, 'playback:control', '!page:playback'], 'playback'), false)
  assert.equal(hasPermission([entry, 'playback:control'], 'playback:mark-played'), false)
  assert.equal(hasPermission([entry, 'playback:configure'], 'playback:control'), false)
  assert.equal(hasPermission([entry, 'playback:*', '!playback:configure'], 'playback:configure'), false)
  assert.equal(canUseAdminPage([entry, 'playback:emergency-stop'], 'playback'), true)
  assert.equal(hasPermission([entry, 'playback:emergency-stop'], 'playback:remote-disarm'), false)
  assert.equal(hasPermission([entry, 'playback:control'], 'playback:emergency-stop'), false)
  assert.deepEqual(resolveAdminRouteGuard('/api/admin/playback/remote', 'POST')?.any,
    ['playback:remote-disarm', 'playback:emergency-stop'])
})

test('远程关闭核对值守目标并保留播出，紧急停播清除当前场次', async () => {
  const source = readFileSync('server/services/broadcastPlayback.ts', 'utf8')
  const start = source.indexOf('function unattendedTarget')
  const end = source.indexOf('export async function saveBroadcastPolicy')
  const plain = source.slice(start, end)
    .replace('lease: Lease', 'lease')
    .replace(/^export type RemoteBroadcastCommand.*$/m, '')
    .replace('export async function commandRemoteBroadcast(command: RemoteBroadcastCommand)', 'async function commandRemoteBroadcast(command)')
  const createFixture = new Function('createHash', 'lease', `
    const writes = [], locks = []
    const now = new Date('2026-11-23T10:00:00Z')
    const tx = { update: () => ({ set: patch => ({ where: async () => { writes.push(patch) } }) }),
      query: { broadcastPlayback: { findFirst: async () => lease } } }
    const db = { transaction: callback => callback(tx) }
    const lockBroadcast = async () => { locks.push(true) }
    const getServerDate = () => now, readOnlineController = async () => ({ lease, username: 'operator' })
    const readEnhancedBroadcastSafety = async () => true
    const broadcastUnavailable = () => new Error('stale target')
    const broadcastPlayback = { id: 1 }, eq = () => true
    const emptyRun = { run: null, playDate: null, slotId: null, queue: null, cursor: 0 }
    ${plain}
    return { writes, locks, target: unattendedTarget(lease), commandRemoteBroadcast, now }
  `)
  const lease = { device: 'old', authSession: 'session', armedAt: new Date('2026-11-23T09:00:00Z'),
    run: 'active', slotId: 1, playDate: '2026-11-23' }
  const first = createFixture(createHash, lease)
  const second = createFixture(createHash, { ...lease, device: 'new' })
  await assert.rejects(second.commandRemoteBroadcast({ action: 'disarm', target: first.target }), /stale target/)
  assert.equal(second.writes.length, 0)
  assert.equal((await first.commandRemoteBroadcast({ action: 'disarm', target: first.target })).runId, 'active')
  assert.deepEqual(first.writes, [{ armedAt: null }])
  assert.equal((await first.commandRemoteBroadcast({ action: 'emergency-stop' })).runId, 'active')
  assert.deepEqual(first.writes[1], { run: null, playDate: null, slotId: null, queue: null, cursor: 0,
    armedAt: new Date(first.now.getTime() + 1) })
  assert.equal(first.locks.length, 2)
})

test('紧急停播在长按 2 秒时触发，提前松开会取消', () => {
  const source = parse(readFileSync('app/components/Admin/BroadcastPlayback.vue', 'utf8')).descriptor.scriptSetup!.content
  const threshold = source.match(/^const EMERGENCY_HOLD_MS = \d+$/m)
  assert.ok(threshold)
  const code = source.slice(source.indexOf('function cancelEmergencyHold'), source.indexOf('async function emergencyStop'))
  const createFixture = new Function(`
    const canEmergencyStop = { value: true }, emergencyPending = { value: false }, emergencyProgress = { value: 0 }
    ${threshold[0]}
    let emergencyFrame = 0, now = 0, sequence = 0, calls = 0
    const queue = new Map(), performance = { now: () => now }
    const requestAnimationFrame = callback => { queue.set(++sequence, callback); return sequence }
    const cancelAnimationFrame = id => queue.delete(id)
    const emergencyStop = () => { calls++ }
    ${code}
    return { startEmergencyHold, cancelEmergencyHold, calls: () => calls,
      tick: time => { now = time; const frames = [...queue.values()]; queue.clear(); frames.forEach(frame => frame()) } }
  `)
  const view = createFixture()
  view.startEmergencyHold({ type: 'pointerdown', isPrimary: true, button: 0 })
  view.tick(1999)
  assert.equal(view.calls(), 0)
  view.cancelEmergencyHold()
  view.tick(5000)
  assert.equal(view.calls(), 0)
  view.startEmergencyHold({ type: 'keydown' })
  view.tick(6999)
  assert.equal(view.calls(), 0)
  view.tick(7000)
  assert.equal(view.calls(), 1)
})

test('播放控制模板可编译且页面文案双语键同步', () => {
  const filename = 'app/components/Admin/BroadcastPlayback.vue'
  const { descriptor, errors } = parse(readFileSync(filename, 'utf8'), { filename })
  assert.deepEqual(errors, [])
  assert.ok(compileScript(descriptor, { id: 'broadcast' }).content)
  assert.deepEqual(compileTemplate({ source: descriptor.template!.content, filename, id: 'broadcast' }).errors, [])
  assert.deepEqual(Object.keys(zhAdmin.broadcastPlayback), Object.keys(enAdmin.broadcastPlayback))
  assert.equal(zhAdmin.broadcastPlayback.emergencyHold, '长按 2 秒')
  assert.equal(enAdmin.broadcastPlayback.emergencyHold, 'Hold for 2 seconds')
  const auditActions = ['playback.unattended-enable', 'playback.unattended-disable', 'playback.configure', 'playback.auto-start', 'playback.auto-end', 'playback.remote-disarm', 'playback.emergency-stop']
  assert.deepEqual(Object.keys(zhAdmin.auditLog.actionLabels), auditActions)
  assert.deepEqual(Object.keys(enAdmin.auditLog.actionLabels), auditActions)
  for (const code of ['BROADCAST_ACCESS', 'BROADCAST_BUSY', 'BROADCAST_UNAVAILABLE'] as const) {
    assert.ok(zhErrors[code]); assert.ok(enErrors[code])
  }
})

test('连续坏源按排期逐首跳过，浏览器禁止自动播放回到人工继续', async () => {
  const source = parse(readFileSync('app/components/Admin/BroadcastPlayback.vue', 'utf8')).descriptor.scriptSetup!.content
  const code = (start: string, end: string) => source.slice(source.indexOf(start), source.indexOf(end))
  const simulate = new Function('entries', 'mediaResults', `
    const active = { value: { id: 'run', cursor: 0, entries } }
    const current = { get value() { return active.value?.entries[active.value.cursor] } }
    const closing = { value: false }, canControl = { value: true }, audio = { value: {} }, enhancedSafety = { value: true }
    const actions = [], notices = []
    const outcomes = { value: new Map() }
    const media = { reset() {}, async load(song) { return mediaResults[song.id - 1] } }
    const t = key => key
    const showToast = message => notices.push(message)
    const loadPage = () => {}
    const setBuffering = () => {}
    let ending = false, pendingAdvance = null, cutoffRun = null, heardEntry = null, mediaRetryKey = null
    const advanceRequest = { value: null }
    async function command(request) {
      actions.push(request)
      active.value.cursor++
      if (active.value.cursor >= entries.length) active.value = null
      return { active: active.value, marked: false }
    }
    ${code('async function loadTrack', 'function renewLease')}
    ${code('async function advance', 'async function changeQuality')}
    ${code('async function retryTrack', 'function setBuffering')}
    return { active, actions, notices, outcomes, start: () => loadTrack(current.value) }
  `)
  const entries = [1, 2, 3].map(id => ({ id, song: { id, title: String(id) } }))
  const run = simulate(entries, ['failed', 'failed', 'blocked'])
  await run.start()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(run.actions.map(action => [action.entryId, action.result]), [[1, 'failed'], [2, 'failed']])
  assert.equal(run.active.value.cursor, 2)
  assert.deepEqual([...run.outcomes.value.values()], ['skipped', 'skipped'])
  assert.deepEqual(run.notices, ['sourceSkipped', 'sourceSkipped', 'autoplayBlocked'])

  const last = simulate(entries.slice(0, 1), ['failed'])
  await last.start()
  assert.equal(last.active.value, null)
  assert.deepEqual(last.notices, ['sourceEnded'])
})

test('手动开播不受已播记录限制，日期或结束时间不符时有明确原因', () => {
  const source = parse(readFileSync('app/components/Admin/BroadcastPlayback.vue', 'utf8')).descriptor.scriptSetup!.content
  const check = new Function('fixture', `
    const { active, busy, canControl, clock, closing, date, entries, loadError, mediaLoading, pending, selected, today } =
      Object.fromEntries(Object.entries(fixture).map(([key, value]) => [key, { value }]))
    const computed = read => read()
    const advanceRequest = { value: null }, stoppingRun = { value: null }, continuityProgress = { value: null }
    const t = (key, ...args) => [key, ...args]
    ${source.slice(source.indexOf('const playBlockedReason'), source.indexOf('function explainPlayback'))}
    return playBlockedReason
  `)
  const fixture = {
    active: null, busy: false, canControl: true, clock: 1000, closing: false, date: '2026-11-22',
    entries: [{ song: { played: true } }], loadError: '', mediaLoading: false, pending: false,
    selected: { start: 2000, end: 4000 }, today: '2026-11-22'
  }
  assert.equal(check(fixture), '')
  assert.deepEqual(check({ ...fixture, date: '2026-11-23' }), ['playFutureDate'])
  assert.deepEqual(check({ ...fixture, date: '2026-11-21' }), ['playPastDate'])
  assert.deepEqual(check({ ...fixture, clock: 4000 }), ['playEnded'])
  assert.deepEqual(check({ ...fixture, entries: [] }), ['noTracks'])
  assert.deepEqual(check({ ...fixture, canControl: false }), ['playNeedsPermission'])
})

test('较晚返回的旧心跳不会撤销新场次的有效租约', async () => {
  const source = parse(readFileSync('app/components/Admin/BroadcastPlayback.vue', 'utf8')).descriptor.scriptSetup!.content
  const simulate = new Function('timestamp', 'isEnhanced', `
    const armed = { value: true }, active = { value: null }, canControl = { value: true }
    const enhancedSafety = { value: isEnhanced }
    let heartbeatPending = false, controlEpoch = 0, lastLeaseTimestamp = 120, lost = false
    const device = 'test', disposed = false
    const tick = () => {}
    const loseControl = () => { lost = true }
    const renewLease = () => {}
    const $fetch = async () => ({ timestamp, leaseLost: 'expired' })
    ${source.slice(source.indexOf('async function heartbeat'), source.indexOf('async function refreshSignal'))}
    return heartbeat().then(() => lost)
  `)
  assert.equal(await simulate(110, true), false)
  assert.equal(await simulate(130, true), true)
  assert.equal(await simulate(130, false), false)
})

test('增强安全控制失联停播，关闭时已获服务器授权的歌单继续推进', async () => {
  const source = parse(readFileSync('app/components/Admin/BroadcastPlayback.vue', 'utf8')).descriptor.scriptSetup!.content
  const code = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to))
  const simulate = new Function('isEnhanced', `
    const active = { value: { id: 'run', cursor: 0, entries: [1, 2].map(id => ({ id, song: { title: String(id) } })) } }
    const current = { get value() { return active.value?.entries[active.value.cursor] } }
    const enhancedSafety = { value: isEnhanced }, continuityProgress = { value: null }, outcomes = { value: new Map() }
    const armed = { value: true }, closing = { value: false }, audio = { value: { ended: true, getAttribute: () => 'audio' } }, canControl = { value: true }
    const clock = { value: 0 }, getSyncedTimestamp = () => 700, performance = { now: () => 15000 }
    const clockMonitor = null
    const leaseDeadline = 12000, signalDeadline = 12000, bufferingSince = null
    let cutoffRun = null, pendingAdvance = null, ending = false, heardEntry = null, localEndedRun = null
    let lost = false, loaded = null
    const loseControl = () => { lost = true; active.value = null; armed.value = false }
    const clearActive = () => { active.value = null }
    const refreshSignal = () => {}
    const loadTrack = entry => { loaded = entry.id }
    ${code('function tick()', 'function release()')}
    ${code('async function advance', 'async function flushAdvance')}
    return { tick, advance, state: () => ({ lost, armed: armed.value, loaded, active: active.value, pending: continuityProgress.value }) }
  `)
  const enhanced = simulate(true)
  enhanced.tick()
  assert.equal(enhanced.state().lost, true)
  assert.equal(enhanced.state().active, null)
  const relaxed = simulate(false)
  relaxed.tick()
  await relaxed.advance('completed')
  assert.equal(relaxed.state().armed, true)
  assert.equal(relaxed.state().loaded, 2)
  assert.deepEqual(relaxed.state().pending, { run: 'run', tracks: [{ entryId: 1, result: 'completed' }] })
  await relaxed.advance('completed')
  assert.equal(relaxed.state().active, null)
  assert.equal(relaxed.state().pending.tracks.length, 2)
  relaxed.tick()
  assert.equal(relaxed.state().active, null)
})

test('安全模式设置同时提供开启和关闭提示', () => {
  const filename = 'app/components/Admin/SiteConfigManager.vue'
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  assert.ok(compileScript(descriptor, { id: 'broadcast-safety' }).content)
  assert.deepEqual(compileTemplate({ source: descriptor.template!.content, filename, id: 'broadcast-safety' }).errors, [])
  assert.match(descriptor.template!.content, /<ConfirmDialog[\s\S]+broadcastEnhancedSafetyEnableWarning[\s\S]+broadcastEnhancedSafetyDisableWarning/)
  for (const messages of [zhSiteConfig, enSiteConfig]) {
    assert.ok(messages.broadcastEnhancedSafetyEnableWarning)
    assert.ok(messages.broadcastEnhancedSafetyDisableWarning)
  }
})

function broadcastServiceFixture() {
  const source = readFileSync('server/services/broadcastPlayback.ts', 'utf8')
  const command = stripTypeScriptTypes(source.slice(source.indexOf('export async function commandBroadcast')))
    .replace('export async function', 'async function')
  return new Function(`
    const start = Date.parse('2026-11-30T04:00:00Z'), end = start + 120_000
    let now = start - 1_000, enhanced = true, current = null, sequence = 0
    const marks = [], claims = new Set()
    const slot = { id: 1, enabled: true, broadcastAutoStart: true, broadcastStopAtEnd: true, broadcastMarkPlayed: true }
    const entries = [10, 20, 30].map(id => ({ id, song: { id, played: false } }))
    const tx = {
      query: { broadcastPlayback: { findFirst: async () => current }, playTimes: { findFirst: async () => slot } },
      select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [slot] }) }) }),
      insert: table => ({ values: value => table === 'starts' ? ({
        onConflictDoNothing: () => ({ returning: async () => {
          const key = value.playDate + '/' + value.slotId
          if (claims.has(key)) return []
          claims.add(key); return [value]
        } })
      }) : ({ onConflictDoUpdate: async () => { current = value } }) }),
      update: () => ({ set: fields => ({ where: async () => { Object.assign(current, fields) } }) }),
      delete: () => ({ where: async () => { current = null } })
    }
    const db = { transaction: callback => callback(tx) }
    const lockBroadcast = async () => {}
    const readOnlineController = async () => current
    const getServerDate = () => new Date(now), getBeijingDateString = () => '2026-11-30'
    const readEnhancedBroadcastSafety = async () => enhanced
    const broadcastWindow = () => ({ start, end }), readQueue = async () => entries
    const broadcastStarts = 'starts', broadcastPlayback = 'lease', playTimes = {}
    const eq = () => null, and = () => null, asc = () => null
    const createApiError = (statusCode, code) => Object.assign(new Error(code), { statusCode })
    const codes = { BROADCAST_BUSY: 'BROADCAST_BUSY' }
    const broadcastUnavailable = () => createApiError(409, 'BROADCAST_UNAVAILABLE')
    const emptyRun = { run: null, playDate: null, slotId: null, queue: null, cursor: 0 }
    const BROADCAST_LEASE_MS = 12_000, START_GRACE_MS = 20_000
    const randomUUID = () => 'run-' + ++sequence
    const summarizeScheduleDuration = () => ({})
    const policy = () => ({})
    const updateSongPlayed = async (_tx, ids) => { marks.push(...ids); return ids }
    ${command}
    const actor = { device: 'station-a', userId: 1, authSession: 'session-a' }
    const other = { device: 'station-b', userId: 2, authSession: 'session-b' }
    return { start, end, slot, marks, claims,
      time: offset => { now = start + offset },
      safety: value => { enhanced = value },
      send: (input, mark = true, fromOther = false) => commandBroadcast(fromOther ? other : actor, input, mark)
    }
  `)()
}

test('只在窗口内向持权终端下发自动开播，同日期和时段不重复开播', async () => {
  const f = broadcastServiceFixture()
  const sync = { action: 'sync', endIfIdle: true }
  assert.equal((await f.send(sync)).active, null)
  await f.send({ action: 'arm' })
  assert.equal((await f.send(sync)).active, null)
  await assert.rejects(f.send({ action: 'arm' }, true, true), /BROADCAST_BUSY/)
  f.time(0)
  assert.equal((await f.send({ action: 'heartbeat' })).active, null)
  const started = await f.send(sync)
  assert.equal(started.active.id, 'run-1')
  assert.equal((await f.send(sync, true, true)).leaseLost, 'taken')
  await f.send({ action: 'stop', run: started.active.id })
  assert.equal((await f.send(sync)).active, null)
  assert.equal(f.claims.size, 1)

  const delayed = broadcastServiceFixture()
  await delayed.send({ action: 'arm' })
  delayed.time(10_000)
  await delayed.send({ action: 'heartbeat' })
  delayed.time(20_000)
  assert.equal((await delayed.send(sync)).active, null)
})

test('自然完播按时段开关及权限标记，重复上报、跳过、失败和截停不标记', async () => {
  const f = broadcastServiceFixture()
  const run = (await f.send({ action: 'start', slotId: 1 })).active.id
  const advance = (entryId: number, result: string, permitted = true) => f.send({ action: 'advance', run, entryId, result }, permitted)
  assert.deepEqual((await advance(10, 'completed')).updatedSongIds, [10])
  assert.deepEqual((await advance(10, 'completed')).updatedSongIds, [])
  await advance(20, 'skipped')
  await advance(30, 'failed')
  assert.deepEqual(f.marks, [10])

  for (const [enabled, permitted] of [[true, false], [false, true]]) {
    const next = broadcastServiceFixture()
    next.slot.broadcastMarkPlayed = enabled
    const active = (await next.send({ action: 'start', slotId: 1 })).active
    await next.send({ action: 'advance', run: active.id, entryId: 10, result: 'completed' }, permitted)
    await next.send({ action: 'stop', run: active.id })
    assert.deepEqual(next.marks, [])
  }
})

test('失联后增强模式允许另一终端接管，宽松模式保留原终端并核对补报', async () => {
  for (const enhanced of [true, false]) {
    const f = broadcastServiceFixture()
    f.safety(enhanced)
    const run = (await f.send({ action: 'start', slotId: 1 })).active.id
    f.time(12_001)
    if (enhanced) {
      assert.equal((await f.send({ action: 'heartbeat' })).leaseLost, 'expired')
      await f.send({ action: 'arm' }, true, true)
      assert.equal((await f.send({ action: 'heartbeat' })).leaseLost, 'taken')
    } else {
      await assert.rejects(f.send({ action: 'arm' }, true, true), /BROADCAST_BUSY/)
      assert.equal((await f.send({ action: 'heartbeat' })).leaseLost, null)
      const sync = (runId: string) => f.send({ action: 'sync', endIfIdle: false,
        progress: { run: runId, tracks: [{ entryId: 10, result: 'completed' }], more: false } })
      assert.deepEqual((await sync('stale-run')).updatedSongIds, [])
      assert.deepEqual((await sync(run)).updatedSongIds, [10])
      assert.deepEqual((await sync(run)).updatedSongIds, [])
    }
  }
})
