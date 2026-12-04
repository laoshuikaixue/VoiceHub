import { defineEventHandler } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { drainStorageCleanup } from '~~/server/utils/storage/file-cleanup'

export default defineEventHandler(event => storageApi(event, 'storage:write', () => drainStorageCleanup({ retryFailed: true })))
