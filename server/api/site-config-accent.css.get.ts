import { db } from '~/drizzle/db'
import { systemSettings } from '~/drizzle/schema'
import { buildAccentCssText } from '~/utils/accent-color'

/**
 * 首帧前注入站点强调色。
 * 用独立 CSS 路由而不是 SSR 页面数据，避免每个页面都等待一次设置查询；
 * 浏览器会把它当作渲染阻塞样式，hydration 前就能拿到正确品牌色。
 */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Content-Type', 'text/css; charset=utf-8')
  setHeader(event, 'Cache-Control', 'no-cache')

  try {
    const [settings] = await db
      .select({ accentColor: systemSettings.accentColor })
      .from(systemSettings)
      .limit(1)
    return buildAccentCssText(settings?.accentColor)
  } catch (error) {
    // 读不到设置时不阻塞页面，客户端加载后会再应用一次
    console.error('[SiteConfigAccent] 读取强调色失败:', error)
    return ''
  }
})
