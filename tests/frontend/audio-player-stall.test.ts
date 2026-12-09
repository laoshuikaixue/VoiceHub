import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { nextTick, ref, shallowRef, watch } from 'vue'
import { isPreviewClipDuration, normalizeDurationSeconds } from '../../app/utils/preview-duration.ts'

const require = createRequire(import.meta.url)
const { parse, compileScript } = require('vue/compiler-sfc')
const source = readFileSync(new URL('../../app/components/UI/AudioPlayer.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const script = compileScript(descriptor, { id: 'playback-stall' })
const declarations = script.scriptSetupAst.flatMap((node) => node.declarations || [])
function load(names: string[], globals: Record<string, unknown>) {
  const context = vm.createContext(globals)
  for (const name of names) {
    const declaration = declarations.find((item) => item.id.name === name)
    assert.ok(declaration, name)
    const code = descriptor.scriptSetup.content.slice(declaration.init.start, declaration.init.end)
    new vm.Script(`var ${name} = (${code})`).runInContext(context)
  }
  return context
}

function fixture(overrides = {}) {
  const timers = new Map<number, () => Promise<void>>()
  let nextTimer = 0
  const errors = []
  const notices = []
  const state = { switches: 0 }
  const song = ref({ id: 1, musicPlatform: 'netease' })
  const context = load([
    'isSourceRecoveryCurrent', 'PLAYBACK_STALL_TIMEOUT_MS', 'stallTimer', 'clearStallWatch', 'armStallWatch', 'checkPlaybackStall',
    'handleNetworkStall', 'handleCanPlay', 'handleLoadStart'
  ], {
    setTimeout: (callback, ms) => { assert.equal(ms, 8000); timers.set(++nextTimer, callback); return nextTimer },
    clearTimeout: (id) => timers.delete(id),
    audioPlayer: ref({ readyState: 1, paused: false }),
    activeSong: song, getPreviewSongKey: (value) => value?.id, sourceRecoveryEpoch: 0,
    isFallbackHandling: ref(false), isClosing: ref(false), isClosed: ref(false),
    control: { isPlaying: ref(true), isLoadingTrack: ref(true), onCanPlay() {}, onLoadStart() {} },
    navigator: { onLine: true },
    sync: { globalAudioPlayer: { getPlaybackIntent: () => ref(true) } },
    audioPlayerLocale: ref({ slowNetworkRetry: '换源成功', slowNetworkFailed: '换源失败' }),
    window: { $showNotification: (...args) => notices.push(args) },
    handleError: async (...args) => { errors.push(args) },
    trySwitchPlaybackSource: async () => { state.switches++; return false },
    ...overrides
  })
  const fire = async () => {
    const [id, callback] = timers.entries().next().value!
    timers.delete(id)
    await callback()
  }
  return { context, timers, errors, notices, state, song, fire }
}

test('重复缓冲事件不延后首次超时，恢复播放后清除监视器', () => {
  const { context, timers } = fixture()
  vm.runInContext('handleLoadStart(); handleNetworkStall(); handleNetworkStall()', context)
  assert.deepEqual([...timers.keys()], [1])
  vm.runInContext('handleCanPlay()', context)
  assert.equal(timers.size, 0)
  vm.runInContext('handleNetworkStall(); handleLoadStart()', context)
  assert.deepEqual([...timers.keys()], [3])
})

test('超时换源失败后进入统一错误恢复，不重复执行同一轮换源', async () => {
  const { context, state, errors, fire } = fixture()
  vm.runInContext('handleNetworkStall()', context)
  await fire()
  assert.equal(state.switches, 1)
  assert.equal(errors.length, 1)
  assert.equal(errors[0][1].skipSourceSwitch, true)
})

test('等待换源时切歌，不把旧歌曲的失败应用到新歌', async () => {
  let release
  const { context, errors, notices, song, fire } = fixture({
    trySwitchPlaybackSource: () => new Promise((resolve) => { release = resolve })
  })
  vm.runInContext('handleNetworkStall()', context)
  const pending = fire()
  song.value = { id: 2, musicPlatform: 'netease' }
  release(false)
  await pending
  assert.equal(errors.length, 0)
  assert.equal(notices.length, 0)
})

test('离线、暂停和缓冲已恢复时不换源', async () => {
  for (const overrides of [
    { navigator: { onLine: false } },
    { audioPlayer: ref({ readyState: 3, paused: false }) },
    { audioPlayer: ref({ readyState: 1, paused: true }), control: { isPlaying: ref(false), isLoadingTrack: ref(false) } }
  ]) {
    const { context, state, errors, fire } = fixture(overrides)
    vm.runInContext('handleNetworkStall()', context)
    await fire()
    assert.equal(state.switches, 0)
    assert.equal(errors.length, 0)
  }
})

test('超时进入错误恢复后仍计入连续失败保护', async () => {
  let switches = 0
  let stops = 0
  const failures = ref(2)
  const context = load(['handleError'], {
    clearStallWatch() {},
    getPreviewSongKey: () => 'song', activeSong: ref({ id: 1 }), sourceRecoveryEpoch: 0,
    isSourceRecoveryCurrent: () => true,
    sync: { globalAudioPlayer: { getPlaybackIntent: () => ref(true) } },
    audioPlayer: ref({ src: 'https://music.163.com/audio.mp3' }),
    window: { location: { href: 'https://voicehub.example/', origin: 'https://voicehub.example' }, $showNotification() {} },
    isFallbackHandling: ref(false), navigator: { onLine: true }, MediaError: { MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4 },
    trySwitchPlaybackSource: async () => { switches++; return false },
    retryDirectPlayUrlOnce: async () => false,
    isRetryingDirectPlay: false,
    props: { isPlaylistMode: true }, control: { playMode: ref('order') },
    consecutiveSkipCount: failures, MAX_CONSECUTIVE_SKIP: 3,
    audioPlayerLocale: ref({ consecutiveFailures: '连续失败' }),
    stopPlaying: () => { stops++ }, console: { log() {} }
  })
  await vm.runInContext("handleError(new Error('加载超时'), { skipSourceSwitch: true })", context)
  assert.equal(switches, 0)
  assert.equal(failures.value, 3)
  assert.equal(stops, 1)
})

function previewFixture(t) {
  const timers = new Map()
  let timerId = 0
  const requests = []
  const notices = []
  const emitted = []
  const loaded = []
  const activeSong = ref({ id: 1, title: '歌曲一', musicPlatform: 'tencent', musicId: 'a',
    durationSeconds: 240, schedulePlaybackKey: 1, sourceInfo: { playSource: 'preview-source' } })
  class AudioFixture extends EventTarget {
    duration = 60
    currentTime = 0
    currentSrc = 'https://audio.example/preview.mp3'
    src = this.currentSrc
    paused = false
    autoplay = true
    pause() { this.paused = true }
    load() { this.paused = true }
  }
  const element = new AudioFixture()
  const audioPlayer = shallowRef(element)
  const playbackIntent = ref(true)
  let playCalls = 0
  const control = { isLoadingTrack: ref(false), isPlaying: ref(true), hasError: ref(false), currentTime: ref(37),
    pause: (preserveIntent = false) => {
      if (!preserveIntent) playbackIntent.value = false
      element.autoplay = false
      element.pause()
      control.isPlaying.value = false
      return true
    },
    play: async (shouldPlay = () => true) => {
      if (!shouldPlay()) return false
      playCalls++
      element.paused = false
      return true
    }, onLoaded: (duration) => loaded.push(duration) }
  const context = load([
    'getPreviewSongKey', 'sourceRecoveryEpoch', 'badDurationFixTask', 'previewWarnedSongKey',
    'refreshedPlaybackSources', 'pendingPlatformRefresh', 'refreshExpiredPlaybackUrl',
    'invalidateSourceRecovery', 'isSourceRecoveryCurrent', 'getCurrentFailedSource', 'buildFallbackResolveOptions',
    'trySwitchPlaybackSource', 'isPreviewAudio', 'notifyPreviewOnly',
    'PREVIEW_RECHECK_TIMEOUT_MS', 'notifyIfStillPreview', 'BAD_DURATION_FIX_TIMEOUT_MS',
    'maybeSwitchForBadDuration', 'handleLoaded', 'isRetryingDirectPlay', 'retryDirectPlayUrlOnce', 'handleError'
  ], {
    activeSong, audioPlayer, control, watch, nextTick,
    props: { get song() { return activeSong.value } }, lastSong: ref(null),
    isMusicUrlExpired: () => false,
    getDirectPlayUrl: (song) => song?.playUrl,
    resolveStoragePlayback: () => new Promise((resolve, reject) => { requests.push({ resolve, reject }) }),
    clearStallWatch() {}, navigator: { onLine: true },
    MediaError: { MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4 },
    isFallbackHandling: ref(false), isClosing: ref(false), isClosed: ref(false),
    failedPlaybackSources: ref([]), lastOpenedFallbackSongId: ref(null), retriedDirectPlayKeys: new Set(),
    enhanced: { resetRetryState() {} }, resetNeteaseScrobbleState() {},
    isBilibiliSong: () => false, getQuality: () => 8, getCachedMusicUrlSource: () => 'preview-source',
    isInvalidTencentAudio: () => false, isPreviewClipDuration, normalizeDurationSeconds,
    PLATFORM_AUTHORIZED_PLATFORMS: ['tencent', 'netease', 'netease-podcast', 'migu'],
    audioPlayerLocale: ref({ previewOnly: '仅试听' }),
    window: { location: { href: 'https://voicehub.example/', origin: 'https://voicehub.example' },
      $showNotification: (...args) => notices.push(args) },
    setTimeout: (callback, ms) => { timers.set(++timerId, { callback, ms }); return timerId },
    clearTimeout: (id) => timers.delete(id), console: { warn() {} },
    getMusicUrlResult: (_platform, musicId, _url, options) => new Promise((resolve, reject) => {
      requests.push({ musicId, options, resolve, reject })
    }),
    sync: { globalAudioPlayer: {
      getPlaybackIntent: () => playbackIntent,
      updateCurrentSong: (song) => { activeSong.value = song }
    } },
    emit: (_event, song) => {
      emitted.push(song)
      element.currentSrc = element.src = song.musicUrl
    }
  })
  const identityWatch = script.scriptSetupAst.find((node) => node.expression?.callee?.name === 'watch' &&
    descriptor.scriptSetup.content.slice(node.expression.arguments[0].start, node.expression.arguments[0].end).includes('getPreviewSongKey'))
  assert.ok(identityWatch)
  const stopWatch = new vm.Script(descriptor.scriptSetup.content.slice(identityWatch.start, identityWatch.end)).runInContext(context)
  const otherWatches = script.scriptSetupAst.filter((node) => node.expression?.callee?.name === 'watch' &&
    (descriptor.scriptSetup.content.slice(node.start, node.end).includes('onCleanup') ||
      descriptor.scriptSetup.content.slice(node.expression.arguments[0].start, node.expression.arguments[0].end).includes('getPlaybackIntent')))
  const stopOtherWatches = otherWatches.map((node) =>
    new vm.Script(descriptor.scriptSetup.content.slice(node.start, node.end)).runInContext(context))
  t.after(() => {
    vm.runInContext('invalidateSourceRecovery()', context)
    stopWatch()
    stopOtherWatches.forEach((stop) => stop())
  })
  const changeSong = (id, schedulePlaybackKey = id) => {
    activeSong.value = { ...activeSong.value, id, musicId: String.fromCharCode(96 + id), schedulePlaybackKey }
  }
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  const run = (code = 'maybeSwitchForBadDuration(audioPlayer.value.duration)') => vm.runInContext(code, context)
  const pause = () => {
    playbackIntent.value = false
    control.isPlaying.value = false
    element.autoplay = false
    element.pause()
  }
  const resume = () => { playbackIntent.value = true }
  return { context, activeSong, element, audioPlayer, control, requests, notices, emitted, loaded, timers,
    changeSong, flush, run, pause, resume, playbackIntent, getPlayCalls: () => playCalls }
}

test('到期预检合并并发刷新，仅更新地址与指定进度、不自行起播', async (t) => {
  const f = previewFixture(t)
  const old = f.element.src
  f.context.isMusicUrlExpired = (url) => url === old
  f.pause()
  const first = f.run('refreshExpiredPlaybackUrl(0)')
  const second = f.run('refreshExpiredPlaybackUrl(0)')
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0].options.onlySource, 'preview-source')
  f.requests[0].resolve({ url: 'https://audio.example/renewed.mp3', source: 'preview-source' })
  assert.equal(await first, true)
  assert.equal(await second, true)
  f.element.duration = 240
  f.element.currentTime = 60
  f.element.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(f.element.currentTime, 0)
  assert.equal(f.getPlayCalls(), 0)
  assert.equal(f.context.pendingPlatformRefresh, null)
  assert.equal(f.notices.length, 0)
})

test('同一地址续期后强制重载，过期预检不会递归刷新', async (t) => {
  const f = previewFixture(t)
  const url = f.element.src
  let expired = true
  let loads = 0
  f.context.isMusicUrlExpired = () => expired
  f.element.load = () => { loads++ }
  const pending = f.run('refreshExpiredPlaybackUrl(18)')
  expired = false
  f.requests[0].resolve({ url, source: 'preview-source' })
  assert.equal(await pending, true)
  assert.equal(loads, 1)
  assert.equal(await f.run('refreshExpiredPlaybackUrl(18)'), true)
  assert.equal(f.requests.length, 1)
  assert.equal(f.getPlayCalls(), 0)
})

test('同源新地址仍无法播放时继续换源，不再刷新原源', async (t) => {
  const f = previewFixture(t)
  const play = f.control.play
  let first = true
  f.control.play = async (shouldPlay) => {
    if (first) { first = false; return false }
    return play(shouldPlay)
  }
  const pending = f.run('trySwitchPlaybackSource({ silent: true, refreshFirst: true })')
  f.requests[0].resolve({ url: 'https://audio.example/broken-new.mp3', source: 'preview-source' })
  await f.flush()
  assert.equal(f.requests.length, 2)
  assert.equal(f.requests[1].options.onlySource, undefined)
  assert.ok(f.requests[1].options.excludeSources.includes('preview-source'))
  f.requests[1].resolve({ url: 'https://audio.example/good.mp3', source: 'fallback' })
  assert.equal(await pending, true)
  assert.equal(f.getPlayCalls(), 1)
  assert.equal(f.context.isFallbackHandling.value, false)
})

test('未知有效期不主动刷新，存储音源不走平台续期', async (t) => {
  const f = previewFixture(t)
  assert.equal(await f.run('refreshExpiredPlaybackUrl(12)'), true)
  assert.equal(f.requests.length, 0)
  f.context.isMusicUrlExpired = () => true
  f.activeSong.value = { ...f.activeSong.value, audioSource: 'storage' }
  assert.equal(await f.run('refreshExpiredPlaybackUrl(12)'), true)
  assert.equal(f.requests.length, 0)
})

test('同源刷新失败后排除原源，且同一故障不反复重取原源', async (t) => {
  const f = previewFixture(t)
  const first = f.run('trySwitchPlaybackSource({ silent: true, refreshFirst: true })')
  assert.equal(f.requests[0].options.onlySource, 'preview-source')
  f.requests[0].resolve({ url: null })
  await f.flush()
  assert.equal(f.requests.length, 2)
  assert.ok(f.requests[1].options.excludeSources.includes('preview-source'))
  f.requests[1].resolve({ url: null })
  assert.equal(await first, false)
  const next = f.run('trySwitchPlaybackSource({ silent: true, refreshFirst: true })')
  assert.equal(f.requests.length, 3)
  assert.equal(f.requests[2].options.onlySource, undefined)
  f.requests[2].resolve({ url: null })
  assert.equal(await next, false)
})

test('过期刷新期间切歌，旧结果不能覆盖新歌曲或进度', async (t) => {
  const f = previewFixture(t)
  f.context.isMusicUrlExpired = () => true
  const pending = f.run('refreshExpiredPlaybackUrl(30)')
  f.changeSong(2)
  f.requests[0].resolve({ url: 'https://audio.example/stale.mp3', source: 'preview-source' })
  assert.equal(await pending, false)
  assert.deepEqual(f.emitted, [])
  assert.equal(f.getPlayCalls(), 0)
})

test('取链期间暂停后仍更新音源和进度，但不自动播放', async (t) => {
  const f = previewFixture(t)
  f.element.currentTime = 37
  const pending = f.run('trySwitchPlaybackSource({ silent: true })')
  f.pause()
  f.requests[0].resolve({ url: 'https://audio.example/full.mp3', source: 'full' })
  assert.equal(await pending, true)
  f.element.currentTime = 0
  f.element.duration = 240
  f.element.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(f.getPlayCalls(), 0)
  assert.equal(f.element.paused, true)
  assert.equal(f.element.autoplay, false)
  assert.equal(f.element.currentTime, 37)
  assert.equal(f.control.hasError.value, false)
  assert.equal(f.context.isFallbackHandling.value, false)
  assert.equal(f.control.isLoadingTrack.value, false)
})

test('取链期间先暂停再播放，按最后一次操作恢复播放', async (t) => {
  const f = previewFixture(t)
  const pending = f.run('trySwitchPlaybackSource({ silent: true })')
  f.pause()
  f.resume()
  f.requests[0].resolve({ url: 'https://audio.example/full.mp3', source: 'full' })
  assert.equal(await pending, true)
  assert.equal(f.getPlayCalls(), 1)
  assert.equal(f.element.paused, false)
})

test('换源开始前已暂停，完成后不主动播放', async (t) => {
  const f = previewFixture(t)
  f.pause()
  const pending = f.run('trySwitchPlaybackSource({ silent: true })')
  f.requests[0].resolve({ url: 'https://audio.example/full.mp3', source: 'full' })
  assert.equal(await pending, true)
  assert.equal(f.getPlayCalls(), 0)
  assert.equal(f.element.paused, true)
})

for (const resume of [false, true]) {
  test(`新音源等待缓冲期间暂停，最后播放意图为 ${resume}`, async (t) => {
    const f = previewFixture(t)
    let ready
    const gate = new Promise((resolve) => { ready = resolve })
    const originalPlay = f.control.play
    f.control.play = async (shouldPlay) => { await gate; return originalPlay(shouldPlay) }
    const pending = f.run('trySwitchPlaybackSource({ silent: true })')
    f.requests[0].resolve({ url: 'https://audio.example/full.mp3', source: 'full' })
    await f.flush()
    assert.equal(f.emitted.length, 1)
    f.pause()
    if (resume) f.resume()
    ready()
    assert.equal(await pending, true)
    assert.equal(f.getPlayCalls(), resume ? 1 : 0)
    assert.equal(f.element.paused, !resume)
    assert.equal(f.context.isFallbackHandling.value, false)
  })
}

test('同曲换址的元数据回调不覆盖后续暂停', async (t) => {
  const f = previewFixture(t)
  f.activeSong.value = { ...f.activeSong.value, musicUrl: 'https://audio.example/full.mp3' }
  await f.flush()
  f.pause()
  f.element.dispatchEvent(new Event('loadedmetadata'))
  await f.flush()
  assert.equal(f.getPlayCalls(), 0)
  assert.equal(f.element.paused, true)
  assert.equal(f.element.currentTime, 37)
})

test('全局暂停意图在元素尚未播放时仍关闭自动播放', (t) => {
  const f = previewFixture(t)
  f.control.isPlaying.value = false
  f.playbackIntent.value = false
  assert.equal(f.element.autoplay, false)
  assert.equal(f.element.paused, true)
})

test('取链失败前暂停，不继续重试、跳歌或关闭播放器', async (t) => {
  const f = previewFixture(t)
  const pending = f.run("handleError(new Error('音源失效'))")
  f.pause()
  f.requests[0].resolve({ url: null })
  await pending
  assert.equal(f.requests.length, 1)
  assert.equal(f.getPlayCalls(), 0)
  assert.deepEqual(f.emitted, [])
  assert.deepEqual(f.notices, [])
  assert.equal(f.control.isLoadingTrack.value, false)
})

for (const resume of [false, true]) {
  test(`存储音源重新取链期间暂停，最终播放意图为 ${resume}`, async (t) => {
    const f = previewFixture(t)
    f.activeSong.value = { ...f.activeSong.value, audioSource: 'storage', playUrl: 'https://audio.example/old.mp3' }
    f.element.currentTime = 37
    const pending = f.run('retryDirectPlayUrlOnce()')
    f.pause()
    if (resume) f.resume()
    f.requests[0].resolve('https://audio.example/new.mp3')
    assert.equal(await pending, true)
    f.element.currentTime = 0
    f.element.duration = 240
    f.element.dispatchEvent(new Event('loadedmetadata'))
    assert.equal(f.getPlayCalls(), resume ? 1 : 0)
    assert.equal(f.element.currentTime, 37)
    assert.equal(f.element.paused, !resume)
    assert.equal(f.context.isRetryingDirectPlay, false)
  })
}

test('存储续签返回相同地址时仍重载，但保持暂停', async (t) => {
  const f = previewFixture(t)
  const url = f.element.src
  f.activeSong.value = { ...f.activeSong.value, audioSource: 'storage', playUrl: url, musicUrl: url }
  f.pause()
  let loads = 0
  f.element.load = () => { loads++ }
  const pending = f.run('retryDirectPlayUrlOnce()')
  f.requests[0].resolve(url)
  assert.equal(await pending, true)
  assert.equal(loads, 1)
  assert.equal(f.getPlayCalls(), 0)
  assert.equal(f.element.autoplay, false)
})

test('普通直链重试保留暂停状态和进度', async (t) => {
  const f = previewFixture(t)
  f.activeSong.value = { ...f.activeSong.value, musicPlatform: undefined, musicId: undefined,
    playUrl: 'https://audio.example/direct.mp3' }
  f.element.currentTime = 24
  f.pause()
  assert.equal(await f.run('retryDirectPlayUrlOnce()'), true)
  f.element.currentTime = 0
  f.element.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(f.getPlayCalls(), 0)
  assert.equal(f.element.currentTime, 24)
  assert.equal(f.element.paused, true)
})

test('延迟重试等待期间暂停，不重载音频或自动播放', async (t) => {
  const f = previewFixture(t)
  Object.assign(f.control, { playMode: ref('off'), onError() {} })
  f.context.openFallbackLinkForFailedSong = () => 'none'
  f.context.enhanced.handlePlaybackError = async () => ({ handled: true, shouldRetry: true })
  let loads = 0
  f.element.load = () => { loads++ }
  await f.run("handleError(new Error('音源失败'), { skipSourceSwitch: true })")
  const retry = [...f.timers.values()].find((timer) => timer.ms === 500)
  assert.ok(retry)
  f.pause()
  retry.callback()
  await f.flush()
  assert.equal(loads, 0)
  assert.equal(f.getPlayCalls(), 0)
})

test('存储音源取链期间关闭，迟到结果不写回歌曲或启动播放', async (t) => {
  const f = previewFixture(t)
  f.activeSong.value = { ...f.activeSong.value, audioSource: 'storage', playUrl: 'https://audio.example/old.mp3' }
  const pending = f.run('retryDirectPlayUrlOnce()')
  f.run('invalidateSourceRecovery(); isClosing.value = true')
  f.requests[0].resolve('https://audio.example/new.mp3')
  assert.equal(await pending, false)
  assert.equal(f.getPlayCalls(), 0)
  assert.deepEqual(f.emitted, [])
})

test('旧歌曲换源失败后不提示正在完整播放的新歌曲', async (t) => {
  const f = previewFixture(t)
  const pending = f.run()
  f.changeSong(2)
  f.element.duration = 240
  assert.equal(await pending, false)
  f.requests[0].resolve({ url: null })
  await f.flush()
  assert.deepEqual(f.notices, [])
  assert.deepEqual(f.emitted, [])
})

test('上一首换源超时后，下一首可独立换源且旧任务不清除新锁', async (t) => {
  const f = previewFixture(t)
  const first = f.run()
  for (const timer of f.timers.values()) if (timer.ms === 15000) timer.callback()
  assert.equal(await first, false)
  f.changeSong(2)
  const second = f.run()
  assert.equal(f.requests.length, 2)
  const newTask = f.context.badDurationFixTask
  f.requests[0].resolve({ url: 'https://audio.example/full-a.mp3', source: 'old-full' })
  await f.flush()
  assert.equal(f.context.badDurationFixTask, newTask)
  assert.equal(f.context.isFallbackHandling.value, true)
  assert.equal(f.control.isLoadingTrack.value, true)
  assert.deepEqual(f.emitted, [])
  f.element.duration = 240
  f.requests[1].resolve({ url: 'https://audio.example/full-b.mp3', source: 'new-full' })
  assert.equal(await second, true)
  assert.equal(f.activeSong.value.id, 2)
  assert.equal(f.activeSong.value.musicUrl, 'https://audio.example/full-b.mp3')
  assert.equal(f.context.badDurationFixTask, null)
  assert.equal(f.timers.size, 0)
})

test('同歌重新排期和切歌后返回原歌都丢弃旧结果', async (t) => {
  for (const returnThroughAnotherSong of [false, true]) {
    const f = previewFixture(t)
    const first = f.run()
    if (returnThroughAnotherSong) f.changeSong(2)
    const playbackKey = returnThroughAnotherSong ? 1 : 2
    f.changeSong(1, playbackKey)
    assert.equal(await first, false)
    const second = f.run()
    f.requests[0].resolve({ url: 'https://audio.example/stale.mp3', source: 'stale' })
    await f.flush()
    assert.deepEqual(f.emitted, [])
    assert.equal(f.context.isFallbackHandling.value, true)
    f.element.duration = 240
    f.requests[1].resolve({ url: 'https://audio.example/current.mp3', source: 'current' })
    assert.equal(await second, true)
    assert.equal(f.activeSong.value.schedulePlaybackKey, playbackKey)
  }
})

test('同首歌曲并发时长事件只换源一次，结束后清除超时计时器', async (t) => {
  const f = previewFixture(t)
  const pending = f.run()
  assert.equal(await f.run(), false)
  assert.equal(f.requests.length, 1)
  f.requests[0].resolve({ url: null })
  assert.equal(await pending, false)
  assert.equal(f.notices.length, 1)
  assert.equal(f.timers.size, 0)
})

test('取消旧加载回调后不把新歌曲元数据传给旧处理流程', async (t) => {
  const f = previewFixture(t)
  const pending = f.run('handleLoaded()')
  f.changeSong(2)
  f.element.duration = 240
  await pending
  assert.deepEqual(f.loaded, [])
  assert.equal(f.timers.size, 0)
  f.requests[0].resolve({ url: null })
  await f.flush()
  assert.deepEqual(f.notices, [])
})

test('关闭播放器取消换源等待，迟到结果不重新起播', async (t) => {
  const f = previewFixture(t)
  const pending = f.run()
  f.run('invalidateSourceRecovery(); isClosing.value = true')
  assert.equal(await pending, false)
  assert.equal(f.timers.size, 0)
  f.requests[0].resolve({ url: 'https://audio.example/late.mp3', source: 'late' })
  await f.flush()
  assert.deepEqual(f.emitted, [])
  assert.deepEqual(f.notices, [])
})

test('换源后的元数据复查会清除监听器，并忽略已经切走的歌曲', async (t) => {
  const f = previewFixture(t)
  let listeners = 0
  const add = f.element.addEventListener.bind(f.element)
  const remove = f.element.removeEventListener.bind(f.element)
  f.element.addEventListener = (...args) => { listeners++; add(...args) }
  f.element.removeEventListener = (...args) => { listeners--; remove(...args) }
  f.element.duration = NaN
  const pending = f.run('notifyIfStillPreview(audioPlayer.value, getPreviewSongKey(activeSong.value), sourceRecoveryEpoch)')
  assert.equal(listeners, 1)
  f.changeSong(2)
  f.element.duration = 60
  f.element.dispatchEvent(new Event('loadedmetadata'))
  await pending
  assert.equal(listeners, 0)
  assert.equal(f.timers.size, 0)
  assert.deepEqual(f.notices, [])
})
