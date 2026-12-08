import { defineEventHandler, readBody } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { createStorageUpload } from '~~/server/utils/storage/file-store'

export default defineEventHandler(event => storageApi(event, 'system-settings:write', async () =>
  createStorageUpload(event, 'site-image', await readBody(event) || {})))
