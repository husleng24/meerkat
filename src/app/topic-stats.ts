/**
 * 主题侧栏统计与正文使用相同的卡片。
 *  - todayCount＝该主题最新一期简报里的条目数
 *  - unreadCount＝这一期里能关联到素材、尚未标读的卡片数
 */
import type { Store } from '../core/ports/store'
import { briefCards, resolveItemIds } from './brief-cards'
import { parseBrief, type ParsedBrief } from './parse-brief'

export interface TopicStats {
  todayCount: number
  unreadCount: number
  /** 最新一期的日期；没有简报时为 undefined（界面据此显示「—」而不是 0） */
  date?: string
}

export function countBriefItems(brief: string | ParsedBrief): number {
  const parsed = typeof brief === 'string' ? parseBrief(brief) : brief
  return parsed.sections.reduce((sum, section) => sum + section.items.length, 0)
}

export function topicStats(store: Store, topicId: string): TopicStats {
  const brief = store.briefs.latest(topicId)
  if (!brief) return { todayCount: 0, unreadCount: 0 }

  const { parsed, trace, urlToIds } = briefCards(store, brief)
  const ids = resolveItemIds(parsed, urlToIds, trace)
  const itemIds = [...ids.values()]
  const read = new Set(store.flags.getMany(itemIds).filter((f) => f.isRead).map((f) => f.itemId))
  const unread = itemIds.filter((id) => !read.has(id)).length

  return { todayCount: countBriefItems(parsed), unreadCount: unread, date: brief.date }
}
