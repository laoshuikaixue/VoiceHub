import { defineEventHandler } from 'h3'
import { refreshSongStoragePlayback } from '~~/server/utils/storage/song-access'

export default defineEventHandler(event => refreshSongStoragePlayback(event, true))
