import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { ref } from 'vue'
import { getDirectPlayUrl } from '../../app/utils/playbackSource.ts'

const require = createRequire(import.meta.url)
const { parse, compileScript } = require('vue/compiler-sfc')
const source = readFileSync(new URL('../../app/components/UI/AudioPlayer.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const script = compileScript(descriptor, { id: 'direct-play-retry' })
const declarations = script.scriptSetupAst.flatMap((node) => node.declarations || [])

function load(names: string[], globals: Record<string, unknown>) {
  const context = vm.createContext(globals)
  for (const name of names) {
    const declaration = declarations.find((item: any) => item.id.name === name)
    assert.ok(declaration, name)
    const code = descriptor.scriptSetup.content.slice(declaration.init.start, declaration.init.end)
    new vm.Script(`var ${name} = (${code})`).runInContext(context)
  }
  return context
}

function fixture(overrides: Record<string, unknown> = {}) {
  const calls = { load: 0, play: 0 }
  let playImpl: () => Promise<void> = async () => {}
  const element = {
    currentTime: 0,
    duration: 180,
    autoplay: true,
    addEventListener() {},
    load() { calls.load++ },
    play() { calls.play++; return playImpl() }
  }
  const audioPlayer = ref(element)
  const retriedDirectPlayKeys = new Set()
  const context = load(['isSourceRecoveryCurrent', 'retryDirectPlayUrlOnce', 'handleError'], {
    activeSong: ref({ id: 1, title: '直链歌曲', musicPlatform: null, musicId: null, playUrl: 'https://cdn.example.com/a.mp3', musicUrl: 'https://cdn.example.com/a.mp3' }),
    getDirectPlayUrl,
    isBilibiliSong: () => false,
    getPreviewSongKey: (song: any) => `${song?.id}:${song?.musicPlatform || ''}:${song?.musicId || ''}`,
    audioPlayer,
    retriedDirectPlayKeys,
    sourceRecoveryEpoch: 0,
    isClosing: ref(false), isClosed: ref(false),
    sync: { globalAudioPlayer: { getPlaybackIntent: () => ref(true) } },
    control: { hasError: ref(true), play: async (shouldPlay: () => boolean) => {
      if (!shouldPlay()) return false
      await audioPlayer.value.play()
      return true
    } },
    clearStallWatch() {},
    isRetryingDirectPlay: false,
    ...overrides
  })
  return { context, calls, element, audioPlayer, retriedDirectPlayKeys, setPlayImpl: (impl: () => Promise<void>) => { playImpl = impl } }
}

test('直链歌曲失败后重载一次并成功恢复播放', async () => {
  const { context, calls } = fixture()
  const started = await vm.runInContext('retryDirectPlayUrlOnce()', context)
  assert.equal(started, true)
  assert.deepEqual(calls, { load: 1, play: 1 })
  assert.equal(context.control.hasError.value, false)
  assert.equal(context.isRetryingDirectPlay, false)
})

test('平台歌曲不进入直链重试分支', async () => {
  const { context, calls, audioPlayer } = fixture()
  audioPlayer.value = { ...audioPlayer.value, load() { calls.load++ } }
  context.activeSong.value = { id: 2, musicPlatform: 'netease', musicId: '123', playUrl: 'https://cdn.example.com/b.mp3' }
  const started = await vm.runInContext('retryDirectPlayUrlOnce()', context)
  assert.equal(started, false)
  assert.equal(calls.load, 0)
})

test('同一首歌最多重载一次，重载失败也保留标记避免循环', async () => {
  const { context, calls, setPlayImpl } = fixture()
  setPlayImpl(async () => { throw new Error('load failed') })
  assert.equal(await vm.runInContext('retryDirectPlayUrlOnce()', context), false)
  assert.equal(calls.load, 1)
  setPlayImpl(async () => {})
  assert.equal(await vm.runInContext('retryDirectPlayUrlOnce()', context), false)
  assert.equal(calls.load, 1)
  assert.equal(context.isRetryingDirectPlay, false)
})

test('重载期间的 error 事件被忽略，避免重复计数与重复兜底', async () => {
  const { context, calls } = fixture({ isRetryingDirectPlay: true })
  await vm.runInContext("handleError(new Error('重载期间的错误'))", context)
  assert.equal(calls.load, 0)
  assert.equal(calls.play, 0)
})
