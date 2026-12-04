import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classifyCleanupError,
  cleanupHoldReason,
  cleanupHttpError,
  cleanupJobMustHold,
  cleanupRetryDelayMs,
  heldJobRequeueable,
  shouldCheckCoverReference,
  storageCoverReleasable
} from '../../server/utils/storage/cleanup-policy.ts'

const base = { safe: true, legacyReference: false, coverReference: false, reference: false, currentObject: false, fileStatus: 'ready' }

test('历史临时对象不受成品引用影响，绑定封面后仍可清理', () => {
  // 封面完成后 objectKey 变为成品 key，临时对象的清理任务不应被封面引用永久保留
  assert.equal(shouldCheckCoverReference(false, 'file-id'), false)
  assert.equal(shouldCheckCoverReference(true, 'file-id'), true)
  assert.equal(shouldCheckCoverReference(true, null), false)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: false, coverReference: false, reference: true }), false)
})

test('当前成品对象被封面或业务引用时必须保留', () => {
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, coverReference: true }), true)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, reference: true }), true)
  // 未进入删除流程的成品对象不能被清理
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, fileStatus: 'ready' }), true)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, fileStatus: 'delete-pending' }), false)
  assert.equal(cleanupJobMustHold({ ...base, currentObject: true, fileStatus: 'deleting' }), false)
})

test('目标不安全或历史 storageKey 仍被引用时保留，不因是否成品 key 变化', () => {
  assert.equal(cleanupJobMustHold({ ...base, safe: false }), true)
  assert.equal(cleanupJobMustHold({ ...base, legacyReference: true }), true)
  assert.equal(cleanupJobMustHold({ ...base, legacyReference: true, currentObject: true, fileStatus: 'delete-pending' }), true)
  assert.equal(cleanupHoldReason({ ...base, safe: false }), 'held_target')
  assert.equal(cleanupHoldReason({ ...base, legacyReference: true }), 'held_reference')
  assert.equal(cleanupHoldReason({ ...base, currentObject: true, fileStatus: 'delete-pending' }), null)
})

test('删除失败按原因分类，404 视为已删除', () => {
  assert.equal(cleanupHttpError(204), null)
  assert.equal(cleanupHttpError(404), null)
  assert.equal(cleanupHttpError(403), 'http_403')
  assert.equal(cleanupHttpError(500), 'http_500')
  assert.equal(classifyCleanupError(new DOMException('timeout', 'TimeoutError')), 'timeout')
  assert.equal(classifyCleanupError(Object.assign(new Error('aborted'), { name: 'AbortError', cause: new DOMException('t', 'TimeoutError') })), 'timeout')
  assert.equal(classifyCleanupError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })), 'network')
  assert.equal(classifyCleanupError(Object.assign(new Error('redirect'), { code: 'OUTBOUND_REDIRECT' })), 'redirect')
  assert.equal(classifyCleanupError(Object.assign(new Error('blocked'), { statusCode: 400 })), 'blocked')
  assert.equal(classifyCleanupError(new Error('other')), 'unknown')
})

test('重试间隔倍增并封顶 1 小时', () => {
  assert.equal(cleanupRetryDelayMs(0), 30_000)
  assert.equal(cleanupRetryDelayMs(3), 240_000)
  assert.equal(cleanupRetryDelayMs(20), 3600_000)
})

test('删除或更换封面后，仅未共用且已完成的站内封面立即释放', () => {
  const cover = { purpose: 'song-cover', legacy: false, status: 'ready' }
  assert.equal(storageCoverReleasable(cover, false), true)
  assert.equal(storageCoverReleasable(cover, true), false)
  assert.equal(storageCoverReleasable({ ...cover, legacy: true }, false), false)
  assert.equal(storageCoverReleasable({ ...cover, purpose: 'song-audio' }, false), false)
  assert.equal(storageCoverReleasable({ ...cover, status: 'delete-pending' }, false), false)
  assert.equal(storageCoverReleasable(null, false), false)
})

test('重新排队只接受未被标记为历史保留的文件', () => {
  assert.equal(heldJobRequeueable({ legacy: false }), true)
  assert.equal(heldJobRequeueable({ legacy: true }), false)
  assert.equal(heldJobRequeueable(null), false)
  assert.equal(heldJobRequeueable(undefined), false)
})
