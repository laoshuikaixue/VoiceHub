import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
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
