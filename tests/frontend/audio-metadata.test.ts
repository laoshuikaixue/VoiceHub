import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeAudioMetadata, parseFileNameMetadata, toCoverUploadFile } from '../../app/utils/audio-metadata.ts'
import { isStorageCoverUrl, parseStorageCoverUrl, storageCoverUrl } from '../../app/utils/storage-cover.ts'

test('文件名回退解析按「歌手 - 歌名」拆分', () => {
  assert.deepEqual(parseFileNameMetadata('周杰伦 - 晴天.mp3'), { title: '晴天', artist: '周杰伦' })
  assert.deepEqual(parseFileNameMetadata('晴天.flac'), { title: '晴天', artist: '' })
  assert.deepEqual(parseFileNameMetadata('  '), { title: '', artist: '' })
  assert.deepEqual(parseFileNameMetadata('A - B - C.mp3'), { title: 'B - C', artist: 'A' })
})

test('标签优先于文件名，缺失字段回退文件名', () => {
  const withTags = normalizeAudioMetadata({ title: '标签歌名', artist: '标签歌手' }, '周杰伦 - 晴天.mp3')
  assert.deepEqual({ title: withTags.title, artist: withTags.artist }, { title: '标签歌名', artist: '标签歌手' })
  const partial = normalizeAudioMetadata({ title: '  ' }, '周杰伦 - 晴天.mp3')
  assert.deepEqual({ title: partial.title, artist: partial.artist }, { title: '晴天', artist: '周杰伦' })
  assert.equal(partial.picture, null)
})

test('内嵌封面只接受受支持的图片类型', () => {
  const png = { data: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }
  const file = toCoverUploadFile(png, '晴天')
  assert.equal(file?.name, '晴天.png')
  assert.equal(file?.type, 'image/png')
  assert.equal(toCoverUploadFile({ data: new Uint8Array([1]), mimeType: 'image/svg+xml' }, 'x'), null)
  assert.equal(toCoverUploadFile({ data: new Uint8Array(), mimeType: 'image/png' }, 'x'), null)
  assert.equal(toCoverUploadFile(null, 'x'), null)
})

test('站内封面地址可解析且拒绝其它路径', () => {
  const id = '11111111-2222-4333-8444-555555555555'
  assert.equal(storageCoverUrl(id), `/api/storage/files/${id}/content`)
  assert.equal(parseStorageCoverUrl(storageCoverUrl(id)), id)
  assert.equal(isStorageCoverUrl(storageCoverUrl(id)), true)
  assert.equal(isStorageCoverUrl('https://cdn.example.com/a.jpg'), false)
  assert.equal(isStorageCoverUrl('/api/storage/files/not-a-uuid/content'), false)
  assert.equal(isStorageCoverUrl(`/api/storage/files/${id}/content/extra`), false)
})
