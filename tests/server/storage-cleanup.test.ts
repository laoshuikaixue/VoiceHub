import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CLEANUP_HELD_REASON,
  cleanupJobMustHold,
  heldJobRequeueable,
  shouldCheckCoverReference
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
  assert.equal(CLEANUP_HELD_REASON.length > 0, true)
})

test('重新排队只接受未被标记为历史保留的文件', () => {
  assert.equal(heldJobRequeueable({ legacy: false }), true)
  assert.equal(heldJobRequeueable({ legacy: true }), false)
  assert.equal(heldJobRequeueable(null), false)
  assert.equal(heldJobRequeueable(undefined), false)
})
