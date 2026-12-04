import { defineEventHandler, readBody } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { createStorageUpload } from '~~/server/utils/storage/file-store'

export default defineEventHandler(event => storageApi(event, 'songs:write', async () =>
  createStorageUpload(event, 'song-cover', await readBody(event) || {})))
