import { drainStorageCleanup } from '~~/server/utils/storage/file-cleanup'
import { isServerlessRuntime } from '~~/server/utils/serverless-runtime'

export default defineNitroPlugin(app => {
  if (isServerlessRuntime()) return
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    try { await drainStorageCleanup() }
    catch (error) { console.error('[Storage] 清理任务失败:', error) }
    finally { running = false }
  }, 60_000)
  timer.unref?.()
  app.hooks.hook('close', () => clearInterval(timer))
})
