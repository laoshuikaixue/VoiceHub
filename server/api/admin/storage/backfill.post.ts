import { defineEventHandler } from 'h3'
import { storageApi } from '~~/server/utils/storage/file-api'
import { backfillLegacyStorage } from '~~/server/utils/storage/file-store'

export default defineEventHandler(event => storageApi(event, 'storage:write', () => backfillLegacyStorage(event)))
