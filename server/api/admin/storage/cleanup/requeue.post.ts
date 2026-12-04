import { defineEventHandler } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { requeueHeldStorageCleanup } from '~~/server/utils/storage/file-cleanup'

export default defineEventHandler(event => storageApi(event, 'storage:write', requeueHeldStorageCleanup))
