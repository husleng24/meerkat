/**
 * 简报选材：两条容易被忽略、但直接影响体感的规则。
 *
 * 1. **跨天去重**：48 小时窗口天然会重叠，昨天推过的新闻今天不该再推。
 * 2. **引用回填**：只有在成稿里真正被引用的条目才算"已推送"，
 *    模型看了但没选的内容必须留到明天——否则一次没选中就永久消失。
 *
 * 这两条都是纯函数，因为它们的错误不会报错，只会让简报悄悄变差。
 */
import type { DedupedItem } from '../core/pipeline/dedupe'

/**
 * 扫描全文 Markdown 链接和裸网址，移除未核实的目标。
 * 扫描结果用于校验，已推送的引用只取自清理后能呈现的卡片。
 */
export function scanLinks(markdown: string, allowed?: ReadonlySet<string>) {
  const urls: string[] = []
  const bad: string[] = []
  const re = /\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s)\]}>"，。；：、）】]+/gi
  const body = markdown.replace(re, (text: string, label?: string, target?: string) => {
    const url = target ?? text.replace(/[.,;:]+$/, '')
    if (allowed && !allowed.has(url)) {
      bad.push(url)
      return label ? label.replace(/https?:\/\/\S+/gi, '链接未核验') : '链接未核验'
    }
    urls.push(url)
    return text
  })
  return { body, urls, bad }
}

export function extractUrls(markdown: string): string[] {
  return [...new Set(scanLinks(markdown).urls)]
}

/**
 * 找出成稿里被引用的条目 id。
 *
 * 模型只看到主 URL；同事件的其他来源名只用于证据展示，不参与引用匹配。
 */
export function citedItemIds(cited: ReadonlySet<string>, items: DedupedItem[]): string[] {
  return items.filter((item) => cited.has(item.url)).map((item) => item.id)
}

export interface FilterResult {
  items: DedupedItem[]
  /** 被"此前推送过"过滤掉的条数 */
  dropped: number
  /** kept 低于下限；仅用于说明这期偏薄，不再改变 items */
  overridden: boolean
}

/**
 * 低于这个数量时标记 overridden，仅说明剩余素材较少。
 */
export const MIN_AFTER_FILTER = 8

/**
 * 过滤掉已推送过的条目。
 *
 * 不为凑条数补回旧闻。下游用剩余的新素材决定生成简讯还是完整稿。
 */
export function filterAlreadyBriefed(items: DedupedItem[], briefedIds: Set<string>): FilterResult {
  if (briefedIds.size === 0) return { items, dropped: 0, overridden: false }
  const kept = items.filter((i) => !briefedIds.has(i.id))
  const dropped = items.length - kept.length
  if (dropped === 0) return { items, dropped: 0, overridden: false }

  const floor = Math.max(MIN_AFTER_FILTER, Math.ceil(items.length * 0.3))
  return { items: kept, dropped, overridden: kept.length < floor }
}
