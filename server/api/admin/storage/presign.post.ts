import { defineEventHandler, readBody } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { createStorageUpload } from '~~/server/utils/storage/file-store'

// 兼容旧入口，但只签发受登记约束的临时上传会话。
export default defineEventHandler(async (event) => {
  return storageApi(event, 'songs:write', async () => createStorageUpload(event, 'song-audio', await readBody(event) || {}))
})
