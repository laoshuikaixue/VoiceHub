import { defineEventHandler, getRouterParam } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { completeStorageUpload } from '~~/server/utils/storage/file-upload'

export default defineEventHandler(event => storageApi(event, 'songs:write', () =>
  completeStorageUpload(event, getRouterParam(event, 'fileId') || '', 'song-cover')))
