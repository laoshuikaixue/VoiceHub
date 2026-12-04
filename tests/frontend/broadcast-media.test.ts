import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { parse } from 'vue/compiler-sfc'

const source = readFileSync('app/composables/useBroadcastMedia.ts', 'utf8')
const code = stripTypeScriptTypes(source.slice(source.indexOf('export function useBroadcastMedia')))
  .replace('export function', 'function')
const component = parse(readFileSync('app/components/Admin/BroadcastPlayback.vue', 'utf8')).descriptor.scriptSetup!.content
const song = (id: number) => ({ id, title: `歌曲${id}`, artist: '歌手', musicPlatform: 'plugin:test', musicId: String(id), durationSeconds: 180 })
type ResolveArgs = [string, string, string | undefined, { preferProxy?: boolean; [key: string]: unknown }]
type ResolvedSource = { url: string; source?: string }
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)) }

class AudioFixture extends EventTarget {
  src: string | null = null
  currentTime = 0
  duration = 180
  paused = true
  ended = false
  getAttribute() { return this.src }
  removeAttribute() { this.src = null }
  pause() { this.paused = true }
  async play() { this.paused = false }
  load() { if (this.src) queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata'))) }
}

function mediaFixture(options: { failFetch?: boolean; onResolve?: (...args: ResolveArgs) => Promise<ResolvedSource> } = {}) {
  const resolved: ResolveArgs[] = [], downloads: string[] = [], warnings: unknown[][] = []
  const getMusicUrlResult = async (...args: ResolveArgs) => {
    resolved.push(args)
    return options.onResolve ? options.onResolve(...args) : { url: `/audio/${args[1]}.mp3`, source: 'plugin:test' }
  }
  const fetch = async (url: string) => {
    downloads.push(url)
    if (options.failFetch) throw new TypeError('预取网络失败')
    return new Response(new Uint8Array(16), { headers: { 'content-type': 'audio/mpeg' } })
  }
  const quality = { getQuality: () => 1, saveQuality() {}, getNeteaseQualityLabel: () => '标准' }
  const create = new Function('ref', 'getMusicUrlResult', 'isPreviewClipDuration', 'probeAudioDuration',
    'PLATFORM_AUTHORIZED_PLATFORMS', 'useAudioQuality', 'fetch', 'console', 'isStoragePlayback', 'resolveStoragePlayback', `${code}; return useBroadcastMedia()`)
  const media = create(ref, getMusicUrlResult, () => false, async () => 180, [], () => quality, fetch,
    { warn: (...args: unknown[]) => warnings.push(args) }, (song: any) => song.audioSource === 'storage', async (song: any) => song.playUrl)
  const audio = new AudioFixture()
  media.element.value = audio
  return { media, audio, resolved, downloads, warnings }
}

test('播出预取要求插件代理，正式播放未命中时仍使用原取链模式', async () => {
  const f = mediaFixture()
  f.media.prepare([song(1)])
  await flush()
  assert.equal(f.resolved[0][3].preferProxy, true)
  f.media.prepare([])
  await f.media.load(song(2))
  assert.notEqual(f.resolved.at(-1)[3].preferProxy, true)
  assert.equal(f.audio.src, '/audio/2.mp3')
  f.media.reset()
})

test('缓存命中使用 Blob，不重复取链；重试时重新解析并恢复进度', async () => {
  const f = mediaFixture()
  const entry = song(1)
  f.media.prepare([entry])
  await flush()
  assert.equal(await f.media.load(entry), 'ready')
  assert.match(f.audio.src!, /^blob:/)
  assert.equal(f.resolved.length, 1)
  assert.equal(await f.media.load(entry, undefined, 42), 'ready')
  assert.equal(f.resolved.length, 2)
  assert.equal(f.audio.currentTime, 42)
  f.media.prepare([])
  f.media.reset()
})

test('实际组件队列 watcher 切歌时保留新当前曲目的缓存', async () => {
  const f = mediaFixture()
  const entries = ref([1, 2].map(id => ({ id, song: song(id) })))
  const active = shallowRef<{ entries: typeof entries.value; cursor: number } | null>(null), planned = ref(true)
  const current = computed(() => active.value?.entries[active.value.cursor])
  f.media.prepare(entries.value.map(entry => entry.song))
  await flush()
  const register = new Function('watch', 'active', 'entries', 'planned', 'current', 'media',
    `${component.slice(component.indexOf('watch([active, entries, planned]'), component.indexOf('onMounted(async')).replace('watch([', 'return watch([')}`)
  const stop = register(watch, active, entries, planned, current, f.media)
  active.value = { entries: entries.value, cursor: 1 }
  await nextTick()
  assert.equal(await f.media.load(current.value.song), 'ready')
  assert.match(f.audio.src!, /^blob:/)
  assert.equal(f.resolved.filter(args => args[1] === '2').length, 1)
  stop()
  f.media.prepare([])
  f.media.reset()
})

test('预取失败保留正式播放兜底并记录脱敏日志', async () => {
  const f = mediaFixture({ failFetch: true })
  f.media.prepare([song(1)])
  await flush()
  assert.equal(f.downloads.length, 1)
  assert.equal(f.warnings.length, 1)
  assert.equal(f.warnings.flat().some(value => typeof value === 'string' && value.includes('/audio/')), false)
  assert.equal(await f.media.load(song(1)), 'ready')
  assert.equal(f.audio.src, '/audio/1.mp3')
  f.media.prepare([])
  f.media.reset()
})

test('清空队列后迟到的预取结果不写入缓存', async () => {
  let complete!: (value: ResolvedSource) => void
  const pending = new Promise<ResolvedSource>(resolve => { complete = resolve })
  const f = mediaFixture({ onResolve: async () => pending })
  f.media.prepare([song(1)])
  await flush()
  f.media.prepare([])
  complete({ url: '/audio/1.mp3' })
  await flush()
  assert.equal(f.downloads.length, 0)
  assert.equal(await f.media.load(song(1)), 'ready')
  assert.equal(f.resolved.length, 2)
  f.media.reset()
})
