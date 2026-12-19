import { defineEventHandler, getRouterParam } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { completeStorageUpload } from '~~/server/utils/storage/file-upload'

export default defineEventHandler(event => storageApi(event, 'system-settings:write', () =>
  completeStorageUpload(event, getRouterParam(event, 'fileId') || '', 'site-image')))
