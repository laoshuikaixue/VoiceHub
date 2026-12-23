import type { H3Event } from 'h3'

// 与 h3 路由器使用同一已解码路径；只移除查询串和路由器忽略的单个尾斜杠。
// 禁止再次解码、折叠点段或移除 #，避免改变路由匹配语义。
export function getRequestPathname(event: Pick<H3Event, 'path'>): string {
  const queryIndex = event.path.indexOf('?')
  const pathname = queryIndex === -1 ? event.path : event.path.slice(0, queryIndex)
  return pathname.replace(/\/$/, '') || '/'
}
