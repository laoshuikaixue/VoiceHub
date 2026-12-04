import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import * as Vue from 'vue'
import { AUDIO_UPLOAD_DEFAULT_LIMITS, formatFileSize, validateAudioFile } from '../../app/utils/audio-upload.ts'
import { readAudioFileMetadata, toCoverUploadFile } from '../../app/utils/audio-metadata.ts'
import { storageCoverUrl } from '../../app/utils/storage-cover.ts'
import { SONG_MATCH_HIGH_SCORE, normalizeMatchCandidate } from '../../app/utils/song-match.ts'
import { admin as zhAdmin, common as zhCommonMessages } from '../../app/utils/locale/zh-CN.ts'
import { admin as enAdmin, common as enCommonMessages } from '../../app/utils/locale/en-US.ts'

const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const component = read('app/components/Admin/SongAudioUpload.vue')
const uploader = read('app/components/UI/Common/StorageFileUpload.vue')
const uploadFlow = read('app/utils/storage-upload.ts')
const management = read('app/components/Admin/SongManagement.vue')

type TextSection = Record<string, unknown>
const zhStorage = (zhAdmin as unknown as { storageManager: TextSection }).storageManager
const enStorage = (enAdmin as unknown as { storageManager: TextSection }).storageManager
const zhUpload = zhStorage.upload as Record<string, unknown>
const enUpload = enStorage.upload as Record<string, unknown>
const zhCommon = zhCommonMessages as unknown as Record<string, unknown>
const enCommon = enCommonMessages as unknown as Record<string, unknown>

// 提取源码中 helper('key') 形式的文案键
const localeKeys = (source: string, helper: string) => {
  const marker = `${helper}('`
  return source
    .split(marker)
    .slice(1)
    .map((part) => part.slice(0, part.indexOf("'")))
    .filter((key) => /^[A-Za-z0-9_]+$/.test(key))
}

const assertKeys = (
  keys: string[],
  zh: Record<string, unknown>,
  en: Record<string, unknown>,
  section: string
) => {
  assert.ok(keys.length > 0, `${section} 未提取到文案键`)
  for (const key of keys) {
    assert.equal(typeof zh?.[key], 'string', `zh-CN ${section} 缺少键 ${key}`)
    assert.equal(typeof en?.[key], 'string', `en-US ${section} 缺少键 ${key}`)
  }
}

test('上传组件只使用既有文案键，存储上传分区双语结构一致', () => {
  const usedUploadKeys = [
    ...localeKeys(component, 'uploadText'),
    ...localeKeys(management, 'uploadText')
  ]
  assertKeys(usedUploadKeys, zhUpload, enUpload, 'storageManager.upload')
  assertKeys(localeKeys(component, 'storageText'), zhStorage, enStorage, 'storageManager')
  assertKeys(localeKeys(component, 'commonText'), zhCommon, enCommon, 'common')
  assert.deepEqual(Object.keys(zhUpload).sort(), Object.keys(enUpload).sort())
})

test('组件读取存储配置并通过通用上传流程签发、完成与取消', () => {
  assert.match(component, /\$fetch\('\/api\/admin\/storage\/config'/)
  assert.match(component, /<StorageFileUpload/)
  assert.match(component, /endpoint="\/api\/admin\/storage\/song-audio\/uploads"/)
  assert.match(uploader, /uploadStorageFile\(props\.endpoint, file/)
  assert.match(uploadFlow, /new XMLHttpRequest\(\)/)
  assert.match(uploadFlow, /request\.open\('PUT', signed\.uploadUrl\)/)
  assert.match(uploadFlow, /request\.send\(file\)/)
  assert.match(uploadFlow, /\/complete/)
  assert.match(uploadFlow, /onSession\?\.\(signed\.fileId\)/)
  assert.match(uploader, /method: 'DELETE'/)
  assert.match(component, /validateAudioFile/)
  assert.match(component, /AppSpinner/)
  assert.ok(!component.includes('lang="ts"'), '组件必须使用纯 JS <script setup>')
  assert.ok(!uploader.includes('lang="ts"'), '组件必须使用纯 JS <script setup>')
})

test('上传请求头只取预签名返回值，不自行设置 Content-Type', () => {
  assert.match(uploadFlow, /signed\.headers/)
  assert.ok(!uploadFlow.includes("setRequestHeader('Content-Type'"), 'Content-Type 只能来自预签名返回')
})

test('组件支持读取时长与标签、上传内嵌封面、替换、移除与上传中取消', () => {
  assert.match(component, /URL\.createObjectURL\(file\)/)
  assert.match(component, /URL\.revokeObjectURL\(objectUrl\)/)
  assert.match(component, /readAudioFileMetadata\(file\)/)
  assert.match(component, /toCoverUploadFile\(result\.metadata\.picture/)
  assert.match(component, /uploadStorageFile\('\/api\/admin\/storage\/song-cover\/uploads'/)
  assert.match(component, /emit\('metadata'/)
  assert.match(component, /emit\('update:cover'/)
  assert.match(component, /emit\('update:storageFileId'/)
  assert.match(component, /emit\('update:durationSeconds'/)
  assert.match(component, /emit\('uploading-change'/)
  assert.match(component, /uploadedFile\.value = \{ name: result\.fileName, size: result\.fileSize \}/)
  assert.match(uploadFlow, /signal\?\.addEventListener\('abort', \(\) => request\.abort\(\)/)
  assert.match(uploader, /onBeforeUnmount\(\(\) => \{/)
  assert.match(component, /can\('songs:write'\)/)
})

test('歌曲管理显式接入上传组件并绑定当前表单', () => {
  assert.match(management, /import AdminSongAudioUpload from '~\/components\/Admin\/SongAudioUpload\.vue'/)
  assert.match(management, /<AdminSongAudioUpload/)
  assert.match(management, /:storage-key="activeForm\.storageKey \|\| null"/)
  assert.match(management, /:duration-seconds="activeAudioDurationSeconds"/)
  assert.match(management, /@update:storage-key="setActiveStorageKey"/)
  assert.match(management, /@uploading-change="audioUploading = \$event"/)
  assert.match(management, /const activeForm = computed\(\(\) => \(showEditModal\.value \? editForm\.value : addForm\.value\)\)/)
})

test('新增与更新请求体携带文件 ID，编辑时回填已有绑定', () => {
  assert.match(management, /storageFileId: addForm\.value\.storageFileId \|\| null/)
  assert.match(management, /storageFileId: editForm\.value\.storageFileId/)
  assert.match(management, /storageFileId: song\.storageFileId \|\| null/)
  assert.match(management, /storageFileId: null/)
})

test('上传后自动填入空字段并绑定内嵌封面，存储封面地址跳过外链校验', () => {
  assert.match(management, /@metadata="applyAudioMetadata"/)
  assert.match(management, /@update:cover="setActiveCover"/)
  assert.match(management, /if \(title && !form\.title\.trim\(\)\)/)
  assert.match(management, /if \(artist && !form\.artist\.trim\(\)\)/)
  assert.match(management, /isStorageCoverUrl\(url\)/)
})

test('已有存储文件时展示绑定提示，上传中禁止保存', () => {
  assert.match(management, /uploadText\('boundHint'\)/)
  assert.match(management, /uploadText\('uploadBeforeSave'\)/)
  assert.match(management, /if \(audioUploading\.value\) \{\s*showNotification\(uploadText\('uploadBeforeSave'\), 'warning'\)/)
  assert.match(management, /audioUploading \|\|\s*!can\('songs:write'\)/)
  assert.match(management, /if \(audioUploading\.value\) return false/)
})

// 执行真实 SFC setup、标签解析和上传完成事件；仅替换浏览器时长读取及上传网络。
const require = createRequire(import.meta.url)
const { parse, compileScript } = require('vue/compiler-sfc')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVxkAAAAASUVORK5CYII=', 'base64')
function taggedFile(withCover = true) {
  const frame = (name: string, data: Buffer) => {
    const header = Buffer.alloc(10)
    header.write(name)
    header.writeUInt32BE(data.length, 4)
    return Buffer.concat([header, data])
  }
  const text = (value: string) => Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from(value, 'utf16le')])
  const frames = [frame('TIT2', text('标签歌名')), frame('TPE1', text('标签歌手'))]
  if (withCover) frames.push(frame('APIC', Buffer.concat([Buffer.from([0]), Buffer.from('image/png\0'), Buffer.from([3, 0]), png])))
  const tags = Buffer.concat(frames)
  const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0])
  for (let i = 0; i < 4; i++) header[9 - i] = (tags.length >> (i * 7)) & 0x7f
  const audio = Buffer.alloc(417 * 3)
  for (let i = 0; i < 3; i++) audio.set([0xff, 0xfb, 0x90, 0x00], i * 417)
  return new File([header, tags, audio], '文件名回退.mp3', { type: 'audio/mpeg' })
}

function uploadHarness(options: {
  transfer?: (endpoint: string, file: File, options?: Record<string, unknown>) => Promise<{ fileId: string }>
  search?: (params: Record<string, unknown>) => { success?: boolean; data?: unknown[]; source?: string }
  cover?: (body: Record<string, unknown>) => { success?: boolean; cover?: string }
  title?: string
  artist?: string
  saved?: { storageFileId: string | null; cover: string } | null
} = {}) {
  const events: { name: string; value: unknown }[] = []
  const toasts: { message: string; type: string }[] = []
  const uploads: { endpoint: string; file: File }[] = []
  const searches: Record<string, unknown>[] = []
  const coverRequests: Record<string, unknown>[] = []
  const deletes: string[] = []
  let beforeUnmount = () => {}
  class AudioStub {
    duration = 180.4
    onloadedmetadata: (() => void) | null = null
    onerror: (() => void) | null = null
    preload = ''
    set src(_value: string) { queueMicrotask(() => this.onloadedmetadata?.()) }
    removeAttribute(_name: string) {}
  }
  const format = (entry: unknown, ...values: unknown[]) => String(entry || '').replace(/\{(\d+)\}/g, (_match, index) => String(values[Number(index)] ?? ''))
  const globals = {
    ...Vue,
    AppSpinner: {}, StorageFileUpload: {}, Check: {}, Trash2: {}, Upload: {}, X: {}, Search: {},
    AUDIO_UPLOAD_DEFAULT_LIMITS, formatFileSize, validateAudioFile, readAudioFileMetadata, toCoverUploadFile, storageCoverUrl,
    SONG_MATCH_HIGH_SCORE, normalizeMatchCandidate,
    isPluginPlatform: (platform: unknown) => String(platform || '').startsWith('plugin:'),
    useMusicSources: () => ({
      searchSongs: async (params: Record<string, unknown>) => {
        searches.push(params)
        return options.search ? options.search(params) : { success: true, data: [] }
      }
    }),
    usePlatformConfig: () => ({ getAvailablePlatforms: () => ['netease', 'tencent', 'plugin:demo'], loadPlatformConfig: async () => {} }),
    $fetch: async (path: string, init: Record<string, unknown> = {}) => {
      if (path === '/api/admin/songs/cover') {
        coverRequests.push(init.body as Record<string, unknown>)
        return options.cover ? options.cover(init.body as Record<string, unknown>) : { success: false }
      }
      if (init.method === 'DELETE') deletes.push(path)
      return {}
    },
    useLocale: () => ({ admin: Vue.ref(zhAdmin), common: Vue.ref(zhCommonMessages) }),
    useSafeLocale: (value: unknown) => value,
    formatLocaleValue: format,
    useServerErrors: () => ({ localize: () => 'upload-error' }),
    usePermissions: () => ({ can: () => true }),
    useToast: () => ({ showToast: (message: string, type: string) => toasts.push({ message, type }) }),
    onMounted: () => {},
    onBeforeUnmount: (hook: () => void) => { beforeUnmount = hook },
    Audio: AudioStub,
    URL: { createObjectURL: () => 'blob:test-audio', revokeObjectURL: () => {} },
    uploadStorageFile: async (endpoint: string, file: File, transferOptions?: Record<string, unknown>) => {
      uploads.push({ endpoint, file })
      return options.transfer ? options.transfer(endpoint, file, transferOptions) : { fileId: '11111111-2222-4333-8444-555555555555' }
    }
  }
  const { descriptor } = parse(component)
  const script = compileScript(descriptor, { id: 'song-audio-upload-test' }).content
    .replace(/^import[\s\S]*?from ['"][^'"]+['"]\s*;?\r?$/gm, '')
    .replace('export default', 'const definition =')
  const parameters = Object.entries(globals).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key) && key !== 'default')
  const definition = new Function(...parameters.map(([key]) => key), `${script}; return definition`)(...parameters.map(([, value]) => value))
  const scope = Vue.effectScope()
  const state = scope.run(() => definition.setup({ storageKey: null, storageFileId: null, durationSeconds: 180,
    title: options.title ?? '标签歌名', artist: options.artist ?? '标签歌手', saved: options.saved ?? null,
    disabled: false, maxFileSizeMb: null, allowedExtensions: null }, {
    expose: () => {}, emit: (name: string, value: unknown) => events.push({ name, value })
  }))
  return { state, events, toasts, uploads, searches, coverRequests, deletes, stop: () => { beforeUnmount(); scope.stop() } }
}

const completion = (file: File, metadata: unknown) => ({ fileId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', metadata, fileName: file.name, fileSize: file.size })

test('真实 ID3 标签经验证与完成事件透传歌名、歌手、时长及封面', async () => {
  const view = uploadHarness()
  try {
    const file = taggedFile()
    const metadata = await view.state.validateAndRead(file, new AbortController().signal)
    await view.state.handleCompleted(completion(file, metadata))
    assert.deepEqual(view.events.find(event => event.name === 'metadata')?.value, { title: '标签歌名', artist: '标签歌手' })
    assert.equal(view.events.find(event => event.name === 'update:durationSeconds')?.value, 180)
    assert.equal(view.events.find(event => event.name === 'update:cover')?.value, storageCoverUrl('11111111-2222-4333-8444-555555555555'))
    assert.equal(view.uploads.length, 1)
    assert.equal(view.uploads[0].endpoint, '/api/admin/storage/song-cover/uploads')
    assert.equal(view.uploads[0].file.name, '标签歌名.png')
    assert.deepEqual(Buffer.from(await view.uploads[0].file.arrayBuffer()), png)
  } finally { view.stop() }
})

test('无内嵌封面时仍填入标签且不触发图片上传', async () => {
  const view = uploadHarness()
  try {
    const file = taggedFile(false)
    const metadata = await view.state.validateAndRead(file, new AbortController().signal)
    await view.state.handleCompleted(completion(file, metadata))
    assert.deepEqual(view.events.find(event => event.name === 'metadata')?.value, { title: '标签歌名', artist: '标签歌手' })
    assert.equal(view.uploads.length, 0)
  } finally { view.stop() }
})

test('封面未上传完成时维持处理中，完成后才允许保存', async () => {
  let finish!: (value: { fileId: string }) => void
  const pending = new Promise<{ fileId: string }>(resolve => { finish = resolve })
  const view = uploadHarness({ transfer: () => pending })
  try {
    const file = taggedFile()
    const metadata = await view.state.validateAndRead(file, new AbortController().signal)
    view.state.setUploading(true)
    const completed = view.state.handleCompleted(completion(file, metadata))
    // 通用上传器的音频上传结束事件先于异步图片完成。
    view.state.setUploading(false)
    assert.equal(view.state.uploading.value, true)
    assert.equal(view.events.at(-1)?.value, true)
    assert.match(view.state.phaseText.value, /封面/)
    finish({ fileId: '11111111-2222-4333-8444-555555555555' })
    await completed
    assert.equal(view.state.uploading.value, false)
    assert.equal(view.events.at(-1)?.value, false)
  } finally { view.stop() }
})

test('封面失败不丢失音频与标签，结束处理中并提示', async () => {
  const view = uploadHarness({ transfer: async () => { throw new Error('test-cover-error') } })
  try {
    const file = taggedFile()
    const metadata = await view.state.validateAndRead(file, new AbortController().signal)
    await view.state.handleCompleted(completion(file, metadata))
    assert.deepEqual(view.events.find(event => event.name === 'metadata')?.value, { title: '标签歌名', artist: '标签歌手' })
    assert.ok(view.events.find(event => event.name === 'update:storageFileId'))
    assert.equal(view.events.find(event => event.name === 'update:cover'), undefined)
    assert.ok(view.toasts.some(toast => toast.type === 'warning'))
    assert.equal(view.state.uploading.value, false)
  } finally { view.stop() }
})

const searchItem = (overrides: Record<string, unknown> = {}) => ({
  title: '标签歌名', artist: '标签歌手', musicId: '10001', duration: 180000, cover: 'https://cdn.example.com/cover.jpg', ...overrides
})

test('匹配只保留高匹配候选、按分数排序并跳过插件音源', async () => {
  const view = uploadHarness({
    search: (params) => ({
      success: true,
      source: String(params.platform),
      data: params.platform === 'netease'
        ? [searchItem(), searchItem({ musicId: '10002', title: '标签歌名 Live', artist: '其他歌手', cover: '' })]
        : [searchItem({ musicId: '20001', duration: 178 })]
    })
  })
  try {
    await view.state.runMatch()
    // 插件音源不参与匹配，避免缺少 selectionToken
    assert.deepEqual(view.searches.map(item => item.platform), ['netease', 'tencent'])
    assert.deepEqual(view.state.matchCandidates.value.map(item => item.musicId).sort(), ['10001', '20001'])
    assert.equal(view.state.matchCandidates.value.every(item => item.score >= SONG_MATCH_HIGH_SCORE), true)
    assert.equal(view.state.matchError.value, '')
  } finally { view.stop() }
})

test('没有高匹配候选时给出提示且不产生候选', async () => {
  const view = uploadHarness({ search: () => ({ success: true, data: [searchItem({ title: '完全不同的歌', artist: '别的歌手' })] }) })
  try {
    await view.state.runMatch()
    assert.equal(view.state.matchCandidates.value.length, 0)
    assert.equal(view.state.matchError.value, '无高匹配结果')
  } finally { view.stop() }
})

test('复选框默认不勾选，只写入勾选字段并回退权威封面', async () => {
  const view = uploadHarness({
    search: (params) => ({ success: true, data: params.platform === 'netease' ? [searchItem({ cover: '' })] : [] }),
    cover: () => ({ success: true, cover: 'https://cdn.example.com/authoritative.jpg' })
  })
  try {
    await view.state.runMatch()
    assert.deepEqual(view.state.matchFields.value, { cover: false, title: false, artist: false, source: false })
    view.state.selectedMatchKey.value = view.state.matchCandidates.value[0].key
    await view.state.applyMatch()
    assert.deepEqual(view.events, [])
    assert.equal(view.coverRequests.length, 0)

    view.state.matchFields.value.cover = true
    view.state.matchFields.value.source = true
    view.state.selectedMatchKey.value = view.state.matchCandidates.value[0].key
    await view.state.applyMatch()
    assert.deepEqual(view.events.find(event => event.name === 'apply-match')?.value, { musicPlatform: 'netease', musicId: '10001' })
    assert.equal(view.events.find(event => event.name === 'update:cover')?.value, 'https://cdn.example.com/authoritative.jpg')
    assert.equal(view.state.matchOpen.value, false)
  } finally { view.stop() }
})

test('匹配结果只写入勾选字段，平台音源不覆盖存储播放地址', () => {
  const handlers = management.match(/const applyMatchedInfo = [\s\S]*?\n}/)
  assert.ok(handlers, '缺少匹配结果处理函数')
  const activeForm = Vue.ref({ title: '', artist: '', musicPlatform: '', musicId: '', playUrl: 'https://old.example/a.mp3', storageFileId: 'file-id' })
  const applyMatchedInfo = new Function('activeForm', `${handlers[0]}; return applyMatchedInfo`)(activeForm)
  applyMatchedInfo({ title: '新歌名', musicPlatform: 'netease', musicId: '10001' })
  assert.equal(activeForm.value.title, '新歌名')
  assert.equal(activeForm.value.artist, '')
  assert.equal(activeForm.value.musicPlatform, 'netease')
  assert.equal(activeForm.value.musicId, '10001')
  assert.equal(activeForm.value.playUrl, 'https://old.example/a.mp3')
})

function formHarness(editing: boolean, initial: { title?: string; artist?: string } = {}) {
  const addForm = Vue.ref({ title: '', artist: '', cover: '', ...initial })
  const editForm = Vue.ref({ title: '', artist: '', cover: '', ...initial })
  const showEditModal = Vue.ref(editing)
  const activeForm = Vue.computed(() => showEditModal.value ? editForm.value : addForm.value)
  const editCoverValidation = Vue.ref({ valid: false, error: '', validating: true })
  const addCoverValidation = Vue.ref({ valid: false, error: '', validating: true })
  const handlers = ['applyAudioMetadata', 'setActiveCover'].map(name => {
    const matched = management.match(new RegExp(`const ${name} = [\\s\\S]*?\\n}`))
    assert.ok(matched, `缺少表单处理函数 ${name}`)
    return matched[0]
  }).join('\n')
  const { applyAudioMetadata, setActiveCover } = new Function('activeForm', 'showNotification', 'uploadText', 'showEditModal',
    'editCoverValidation', 'addCoverValidation', `${handlers}; return { applyAudioMetadata, setActiveCover }`)(
    activeForm, () => {}, () => '', showEditModal, editCoverValidation, addCoverValidation)
  return { activeForm, addForm, editForm, editCoverValidation, addCoverValidation, applyAudioMetadata, setActiveCover }
}

test('上传的真实标签和封面填入新增或编辑表单，已有文字保持不变', async () => {
  const view = uploadHarness()
  try {
    const file = taggedFile()
    const metadata = await view.state.validateAndRead(file, new AbortController().signal)
    await view.state.handleCompleted(completion(file, metadata))
    const tags = view.events.find(event => event.name === 'metadata')!.value
    const cover = view.events.find(event => event.name === 'update:cover')!.value
    for (const editing of [false, true]) {
      const form = formHarness(editing)
      form.applyAudioMetadata(tags)
      form.setActiveCover(cover)
      assert.deepEqual(form.activeForm.value, { title: '标签歌名', artist: '标签歌手', cover })
      assert.deepEqual((editing ? form.addForm : form.editForm).value, { title: '', artist: '', cover: '' })
      assert.equal((editing ? form.editCoverValidation : form.addCoverValidation).value.valid, true)
      const existing = formHarness(editing, { title: '手动歌名', artist: '手动歌手' })
      existing.applyAudioMetadata(tags)
      assert.equal(existing.activeForm.value.title, '手动歌名')
      assert.equal(existing.activeForm.value.artist, '手动歌手')
    }
  } finally { view.stop() }
})

test('取消或关闭弹窗后，迟到的封面结果不能填入表单', async () => {
  for (const unmount of [false, true]) {
    let finish!: (value: { fileId: string }) => void
    let signal: AbortSignal | undefined
    const pending = new Promise<{ fileId: string }>(resolve => { finish = resolve })
    const view = uploadHarness({ transfer: (_endpoint, _file, transferOptions) => {
      signal = transferOptions?.signal as AbortSignal
      return pending
    } })
    try {
      const file = taggedFile()
      const metadata = await view.state.validateAndRead(file, new AbortController().signal)
      const completed = view.state.handleCompleted(completion(file, metadata))
      if (unmount) view.stop()
      else view.state.cancelUpload()
      assert.equal(signal?.aborted, true)
      finish({ fileId: '11111111-2222-4333-8444-555555555555' })
      await completed
      assert.equal(view.events.find(event => event.name === 'update:cover'), undefined)
      assert.equal(view.state.uploading.value, false)
      // 迟到的封面文件不进入表单，立即删除
      assert.deepEqual(view.deletes, ['/api/admin/storage/song-cover/uploads/11111111-2222-4333-8444-555555555555'])
    } finally { view.stop() }
  }
})

const coverId = '11111111-2222-4333-8444-555555555555'
const coverDelete = `/api/admin/storage/song-cover/uploads/${coverId}`

test('未保存即关闭弹窗时删除本次上传的封面，已保存的保留', async () => {
  for (const saved of [null, { storageFileId: null, cover: storageCoverUrl(coverId) }]) {
    const view = uploadHarness({ saved })
    const file = taggedFile()
    const metadata = await view.state.validateAndRead(file, new AbortController().signal)
    await view.state.handleCompleted(completion(file, metadata))
    view.stop()
    assert.deepEqual(view.deletes, saved ? [] : [coverDelete])
  }
})

test('匹配封面替换未保存的内嵌封面时删除旧文件', async () => {
  const view = uploadHarness({ search: (params) => ({ success: true, data: params.platform === 'netease' ? [searchItem()] : [] }) })
  try {
    const file = taggedFile()
    const metadata = await view.state.validateAndRead(file, new AbortController().signal)
    await view.state.handleCompleted(completion(file, metadata))
    await view.state.runMatch()
    view.state.matchFields.value.cover = true
    view.state.selectedMatchKey.value = view.state.matchCandidates.value[0].key
    await view.state.applyMatch()
    assert.equal(view.events.at(-1)?.value, 'https://cdn.example.com/cover.jpg')
    assert.deepEqual(view.deletes, [coverDelete])
    view.stop()
    assert.deepEqual(view.deletes, [coverDelete])
  } finally { view.stop() }
})

test('通用上传器替换、移除或关闭时删除未保存的成品，保留已保存文件', () => {
  assert.match(uploader, /discardReady\(result\.fileId\)\s*pendingReady = result\.fileId/)
  assert.match(uploader, /const discardReady = \(keepId = null\) =>/)
  assert.doesNotMatch(uploader, /boundId/)
  assert.match(component, /uploadRef\.value\?\.discardReady\(props\.saved\?\.storageFileId \|\| null\)/)
  assert.match(management, /:saved="savedUploads"/)
  // 保存接口成功后、关闭弹窗前登记已保存文件
  assert.match(management, /rememberSavedUploads\(editForm\.value\)\s*await refreshSongs\(\)\s*showEditModal\.value = false/)
  assert.match(management, /rememberSavedUploads\(addForm\.value\)\s*await refreshSongs\(\)\s*showAddSongModal\.value = false/)
})
