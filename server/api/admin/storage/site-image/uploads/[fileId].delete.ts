import { defineEventHandler, getRouterParam } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { cancelStorageUpload } from '~~/server/utils/storage/file-store'

export default defineEventHandler(event => storageApi(event, 'system-settings:write', () =>
  cancelStorageUpload(event, getRouterParam(event, 'fileId') || '', 'site-image')))
