import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  canAutoFillDuration,
  getDurationFailureTextKey,
  getDurationFillTargets,
  isMissingDuration,
  isRetryableDurationFailure,
  normalizeDurationFailureReason,
  requestDurationWithRetry,
  summarizeDurationScope
} from '../../app/utils/duration-backfill.ts'
import { admin as zhAdmin } from '../../app/utils/locale/zh-CN.ts'
import { admin as enAdmin } from '../../app/utils/locale/en-US.ts'

const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')

test('缺少时长判定覆盖 null、0 与非法值，已有时长的不计入', () => {
  assert.equal(isMissingDuration({ durationSeconds: 215 }), false)
  assert.equal(isMissingDuration({ durationSeconds: '215' }), false)
  for (const song of [
    {},
    { durationSeconds: null },
    { durationSeconds: 0 },
    { durationSeconds: -5 },
    { durationSeconds: 'abc' }
  ]) {
    assert.equal(isMissingDuration(song), true, JSON.stringify(song))
  }
})

test('仅内置可识别平台且带音乐 ID 的歌曲可自动补全', () => {
  for (const platform of ['netease', 'netease-podcast', 'tencent', 'migu', 'bilibili']) {
    assert.equal(canAutoFillDuration({ musicPlatform: platform, musicId: '123' }), true, platform)
  }
  assert.equal(canAutoFillDuration({ musicPlatform: 'netease', musicId: '' }), false)
  assert.equal(canAutoFillDuration({ musicId: '123' }), false)
  assert.equal(canAutoFillDuration({ musicPlatform: 'plugin:lx', musicId: '123' }), false)
  assert.equal(canAutoFillDuration({ musicPlatform: 'unknown', musicId: '123' }), false)
})

test('范围汇总区分缺失、可补全与无法自动补全', () => {
  const songs = [
    { id: 1, durationSeconds: 200, musicPlatform: 'netease', musicId: '1' },
    { id: 2, durationSeconds: null, musicPlatform: 'netease', musicId: '2' },
    { id: 3, durationSeconds: 0, musicPlatform: 'tencent', musicId: '3' },
    { id: 4, durationSeconds: null, musicPlatform: '', musicId: '' },
    { id: 5, musicPlatform: 'plugin:lx', musicId: '5' }
  ]
  assert.deepEqual(summarizeDurationScope(songs), {
    total: 5,
    missing: 4,
    fillable: 2,
    unsupported: 2
  })
  assert.deepEqual(summarizeDurationScope(null), {
    total: 0,
    missing: 0,
    fillable: 0,
    unsupported: 0
  })
  assert.deepEqual(
    getDurationFillTargets(songs).map((song) => song.id),
    [2, 3]
  )
})

test('永久性失败不重试，超时、限流与未知原因可重试', () => {
  for (const reason of ['unsupported-platform', 'invalid-id', 'preview-only', 'out-of-range']) {
    assert.equal(isRetryableDurationFailure(reason), false, reason)
  }
  for (const reason of ['timeout', 'rate-limited', 'not-found', 'no-duration', 'failed', '', 'unexpected']) {
    assert.equal(isRetryableDurationFailure(reason), true, reason)
  }
  // 未知原因归一为通用失败，且存在对应文案键
  assert.equal(normalizeDurationFailureReason('unexpected'), 'failed')
  assert.equal(getDurationFailureTextKey('timeout'), 'reasonTimeout')
  assert.equal(getDurationFailureTextKey(undefined), 'reasonFailed')
})

test('自动重试按次数执行、间隔递增，成功后不再继续', async () => {
  const attempts: number[] = []
  const waits: number[] = []
  const retries: number[] = []
  let call = 0
  const result = await requestDurationWithRetry({
    maxRetries: 3,
    attempt: async (attempt) => {
      attempts.push(attempt)
      call++
      return call < 3 ? { ok: false, reason: 'timeout' } : { ok: true, durationSeconds: 180 }
    },
    isRetryable: (entry) => !entry.ok && isRetryableDurationFailure(entry.reason),
    onRetry: (attempt) => retries.push(attempt),
    wait: async (ms) => {
      waits.push(ms)
    }
  })
  assert.deepEqual(result, { ok: true, durationSeconds: 180 })
  assert.deepEqual(attempts, [0, 1, 2])
  assert.deepEqual(retries, [1, 2])
  assert.deepEqual(waits, [600, 1200])
})

test('重试达到上限后返回最后一次失败，永久性失败与中止立即停止', async () => {
  const attempts: number[] = []
  const exhausted = await requestDurationWithRetry({
    maxRetries: 2,
    attempt: async (attempt) => {
      attempts.push(attempt)
      return { ok: false, reason: attempt === 0 ? 'rate-limited' : 'timeout' }
    },
    isRetryable: (entry) => isRetryableDurationFailure(entry.reason),
    wait: async () => {}
  })
  assert.deepEqual(attempts, [0, 1, 2])
  assert.deepEqual(exhausted, { ok: false, reason: 'timeout' })

  let permanentCalls = 0
  const permanent = await requestDurationWithRetry({
    maxRetries: 3,
    attempt: async () => {
      permanentCalls++
      return { ok: false, reason: 'unsupported-platform' }
    },
    isRetryable: (entry) => isRetryableDurationFailure(entry.reason),
    wait: async () => {}
  })
  assert.equal(permanentCalls, 1)
  assert.deepEqual(permanent, { ok: false, reason: 'unsupported-platform' })

  let abortedCalls = 0
  const aborted = await requestDurationWithRetry({
    maxRetries: 3,
    attempt: async () => {
      abortedCalls++
      return { ok: false, reason: 'timeout' }
    },
    isRetryable: (entry) => isRetryableDurationFailure(entry.reason),
    wait: async () => {},
    isAborted: () => true
  })
  assert.equal(abortedCalls, 1)
  assert.deepEqual(aborted, { ok: false, reason: 'timeout' })
})

test('补全弹窗使用的文案键在双语文典中均存在', () => {
  const component = read('app/components/Admin/SongDurationBackfillModal.vue')
  const keys = new Set<string>()
  for (const match of component.matchAll(/t\(\s*'durationBackfillModal\.([A-Za-z0-9_]+)'/g)) {
    keys.add(match[1])
  }
  for (const reason of [
    'no-duration',
    'unsupported-platform',
    'invalid-id',
    'preview-only',
    'out-of-range',
    'timeout',
    'rate-limited',
    'not-found',
    'failed'
  ]) {
    keys.add(getDurationFailureTextKey(reason))
  }
  assert.ok(keys.size > 0, '未提取到补全弹窗文案键')
  const zhSongManagement = (zhAdmin as any).songManagement
  const enSongManagement = (enAdmin as any).songManagement
  const zhModal = zhSongManagement.durationBackfillModal
  const enModal = enSongManagement.durationBackfillModal
  assert.ok(zhModal, 'zh-CN 缺少 durationBackfillModal 分区')
  assert.ok(enModal, 'en-US 缺少 durationBackfillModal 分区')
  assert.deepEqual(Object.keys(zhModal).sort(), Object.keys(enModal).sort())
  for (const key of keys) {
    assert.ok(zhModal[key] !== undefined, `zh-CN 缺少 ${key}`)
    assert.ok(enModal[key] !== undefined, `en-US 缺少 ${key}`)
    assert.equal(typeof zhModal[key], typeof enModal[key], `${key} 双语类型不一致`)
  }
  assert.ok(zhSongManagement.actions.backfillDuration, 'zh-CN 缺少入口按钮文案')
  assert.ok(enSongManagement.actions.backfillDuration, 'en-US 缺少入口按钮文案')
})
