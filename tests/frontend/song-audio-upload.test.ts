import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { admin as zhAdmin, common as zhCommonMessages } from '../../app/utils/locale/zh-CN.ts'
import { admin as enAdmin, common as enCommonMessages } from '../../app/utils/locale/en-US.ts'

const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const component = read('app/components/Admin/SongAudioUpload.vue')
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

test('组件读取存储配置并调用预签名接口，用 XMLHttpRequest 直传', () => {
  assert.match(component, /\$fetch\('\/api\/admin\/storage\/config'/)
  assert.match(component, /\$fetch\('\/api\/admin\/storage\/presign'/)
  assert.match(component, /new XMLHttpRequest\(\)/)
  assert.match(component, /request\.open\(/)
  assert.match(component, /request\.send\(file\)/)
  assert.match(component, /validateAudioFile/)
  assert.match(component, /AppSpinner/)
  assert.ok(!component.includes('lang="ts"'), '组件必须使用纯 JS <script setup>')
})

test('上传请求头只取预签名返回值，不自行设置 Content-Type', () => {
  assert.match(component, /presigned\.headers/)
  assert.ok(!component.includes("setRequestHeader('Content-Type'"), 'Content-Type 只能来自预签名返回')
})

test('组件支持读取时长、替换、移除与上传中取消', () => {
  assert.match(component, /URL\.createObjectURL\(file\)/)
  assert.match(component, /URL\.revokeObjectURL\(objectUrl\)/)
  assert.match(component, /emit\('update:storageKey'/)
  assert.match(component, /emit\('update:durationSeconds'/)
  assert.match(component, /emit\('uploading-change'/)
  assert.match(component, /\.abort\(\)/)
  assert.match(component, /onBeforeUnmount\(\(\) => \{/)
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

test('新增与更新请求体携带 storageKey，编辑时回填已有值', () => {
  assert.match(management, /storageKey: addForm\.value\.storageKey \|\| null/)
  assert.match(management, /storageKey: editForm\.value\.storageKey \|\| null/)
  assert.match(management, /storageKey: song\.storageKey \|\| null/)
  assert.match(management, /storageKey: null/)
})

test('已有存储文件时展示绑定提示，上传中禁止保存', () => {
  assert.match(management, /uploadText\('boundHint'\)/)
  assert.match(management, /uploadText\('uploadBeforeSave'\)/)
  assert.match(management, /if \(audioUploading\.value\) \{\s*showNotification\(uploadText\('uploadBeforeSave'\), 'warning'\)/)
  assert.match(management, /audioUploading \|\|\s*!can\('songs:write'\)/)
  assert.match(management, /if \(audioUploading\.value\) return false/)
})
