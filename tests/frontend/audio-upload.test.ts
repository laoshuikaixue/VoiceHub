import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AUDIO_UPLOAD_DEFAULT_LIMITS,
  AUDIO_UPLOAD_MIME_TYPES,
  formatFileSize,
  getAudioContentType,
  getAudioFileExtension,
  validateAudioFile
} from '../../app/utils/audio-upload.ts'

test('扩展名提取统一小写并拒绝非法字符', () => {
  assert.equal(getAudioFileExtension('Song.MP3'), 'mp3')
  assert.equal(getAudioFileExtension('  a.flac  '), 'flac')
  assert.equal(getAudioFileExtension('no-extension'), null)
  assert.equal(getAudioFileExtension('a.tar.gz'), 'gz')
  assert.equal(getAudioFileExtension('a.中文'), null)
  assert.equal(getAudioFileExtension(null), null)
})

test('扩展名映射到上传 Content-Type', () => {
  assert.equal(getAudioContentType('mp3'), 'audio/mpeg')
  assert.equal(getAudioContentType('m4a'), 'audio/mp4')
  assert.equal(getAudioContentType('flac'), 'audio/flac')
  assert.equal(getAudioContentType('unknown'), 'application/octet-stream')
  assert.equal(getAudioContentType(null), 'application/octet-stream')
})

test('合法音频文件通过校验', () => {
  const result = validateAudioFile({ name: 'song.mp3', size: 4 * 1024 * 1024 }, AUDIO_UPLOAD_DEFAULT_LIMITS)
  assert.equal(result.ok, true)
  assert.equal(result.extension, 'mp3')
  assert.equal(result.contentType, 'audio/mpeg')
})

test('类型、空文件与超限文件分别返回可区分错误码', () => {
  assert.equal(validateAudioFile({ name: 'song.exe', size: 10 }).code, 'type')
  assert.equal(validateAudioFile({ name: 'song.mp3', size: 0 }).code, 'empty')
  assert.equal(validateAudioFile({ name: 'song.mp3', size: 0 }).ok, false)
  const oversize = validateAudioFile({ name: 'song.mp3', size: 101 * 1024 * 1024 })
  assert.equal(oversize.code, 'size')
  assert.equal(validateAudioFile(null).code, 'type')
})

test('自定义限制覆盖默认值', () => {
  const limits = { maxFileSizeMb: 1, allowedExtensions: ['wav'] }
  assert.equal(validateAudioFile({ name: 'a.mp3', size: 1024 }, limits).code, 'type')
  assert.equal(validateAudioFile({ name: 'a.wav', size: 512 * 1024 }, limits).ok, true)
  assert.equal(validateAudioFile({ name: 'a.wav', size: 2 * 1024 * 1024 }, limits).code, 'size')
})

test('文件大小格式化用于界面展示', () => {
  assert.equal(formatFileSize(0), '0 B')
  assert.equal(formatFileSize(512), '512 B')
  assert.equal(formatFileSize(1536), '1.5 KB')
  assert.equal(formatFileSize(3 * 1024 * 1024), '3.0 MB')
})

test('默认允许扩展名与 MIME 表保持同步', () => {
  for (const extension of AUDIO_UPLOAD_DEFAULT_LIMITS.allowedExtensions) {
    assert.ok(AUDIO_UPLOAD_MIME_TYPES[extension], extension)
  }
})
