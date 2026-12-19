/**
 * 实体事件层：把「这家公司最近发生了什么」拆成融资/产品/裁员/监管/安全/研究/合作。
 *
 * 规则分类，不调用模型：
 * - 同样的标题永远得到同一个标签；
 * - 误判可以靠关键词调整，不需要重新跑一遍 LLM；
 * - 先解决「一眼看出结构」，不追求语义完美。
 */
import type { TimelineEntry } from '../core/ports/store'
import { isReleaseEntry } from '../core/pipeline/text'
import { itemId } from '../core/pipeline/item-id'

export type EntityEvent =
  | 'funding'
  | 'product'
  | 'layoff'
  | 'regulation'
  | 'security'
  | 'research'
  | 'partnership'
  | 'other'

export const EVENT_TYPES: EntityEvent[] = [
  'funding',
  'product',
  'layoff',
  'regulation',
  'security',
  'research',
  'partnership',
  'other'
]

export const EVENT_LABEL: Record<EntityEvent, string> = {
  funding: '融资',
  product: '产品',
  layoff: '裁员',
  regulation: '监管',
  security: '安全',
  research: '研究',
  partnership: '合作',
  other: '其他'
}

/** Explicit risks outrank the product signal supplied by release links. */
export function classifyEntityEvent(title: string, summary = '', url = ''): EntityEvent {
  const text = `${title}\n${summary}`.toLowerCase()
  if (/(layoff|layoffs|laid off|lays off|lay off|job cuts|restructur|裁员|离职|缩编)/.test(text)) return 'layoff'
  if (/(breach|hack|hacked|exploit|vulnerab|leak|security|攻击|漏洞|泄露|入侵)/.test(text)) return 'security'
  if (/\b(?:lawsuits?|sue[ds]?|suing|regulat\w*|antitrust|investigat\w*|fine[ds]?(?!-)|penalt\w*|ban(?:s|ned|ning)?)\b|监管|诉讼|调查|罚款|禁令/.test(text)) {
    return 'regulation'
  }
  if (isReleaseEntry(url)) return 'product'
  if (/\b(?:raises|raised|funding|financing|series [a-z]|valuations?|ipo)\b|估值|融资|上市|轮融资/.test(text)) return 'funding'
  if (/(acquire|acquisition|merger|partner|partnership|收购|合并|合作)/.test(text)) return 'partnership'
  if (/(paper|benchmark|research|study|论文|研究|基准|实验)/.test(text)) return 'research'
  if (/(launch|release|introduc|unveil|announc|发布|上线|推出|更新|升级)/.test(text)) return 'product'
  return 'other'
}

export interface EntityPeriod {
  current: number
  previous: number
  currentByEvent: Record<EntityEvent, number>
  previousByEvent: Record<EntityEvent, number>
}

export interface EventTimelineItem extends TimelineEntry {
  event: EntityEvent
}

export interface EntityEventCluster {
  /** 新聚类取首篇报道生成的键，已有个人记录时沿用保存的键。 */
  key: string
  title: string
  event: EntityEvent
  items: EventTimelineItem[]
  sourceCount: number
  latestAt: number
  earliestAt: number
}

function emptyByEvent(): Record<EntityEvent, number> {
  return {
    funding: 0,
    product: 0,
    layoff: 0,
    regulation: 0,
    security: 0,
    research: 0,
    partnership: 0,
    other: 0
  }
}

/** 最近 7 天 vs 前 7 天；没有时间戳的内容不进入对比。 */
export function entityPeriods(items: Array<{ at: number; event: EntityEvent }>, now = Date.now()): EntityPeriod {
  const currentByEvent = emptyByEvent()
  const previousByEvent = emptyByEvent()
  const currentStart = now - 7 * 86_400_000
  const previousStart = now - 14 * 86_400_000
  let current = 0
  let previous = 0
  for (const item of items) {
    if (item.at >= currentStart) {
      current++
      currentByEvent[item.event]++
    } else if (item.at >= previousStart) {
      previous++
      previousByEvent[item.event]++
    }
  }
  return { current, previous, currentByEvent, previousByEvent }
}

function dateOf(ts: number): string {
  return new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
}

const STOP_TOKENS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after', 'about',
  'openai', 'anthropic', 'google', 'deepmind', 'microsoft', 'meta', 'nvidia', 'alibaba',
  'introducing', 'introduces', 'announcing', 'announces', 'launch', 'launches', 'releases',
  'release', 'update', 'updates', 'model', 'models', 'chatgpt', 'claude', 'gemini', 'llama',
  'says', 'said', 'new', 'now', 'can', 'will', 'its', 'their', 'more', 'most', 'than',
  'company', 'companies', 'year', 'week', 'today', 'report', 'reports'
])

function titleTokens(title: string): string[] {
  return [...new Set((title.toLowerCase().match(/[a-z0-9][a-z0-9.+-]*/g) ?? []).filter((t) => t.length >= 3 && !STOP_TOKENS.has(t)))]
}

function sharesToken(a: string, b: string): boolean {
  const at = titleTokens(a)
  const bt = new Set(titleTokens(b))
  return at.some((t) => bt.has(t))
}

export function eventKeyForItem(entityId: string, item: EventTimelineItem): string {
  // A feed can publish several identically titled entries on the same day.
  const anchor = isReleaseEntry(item.url) ? itemId(item.url, '') : titleTokens(item.title)[0] ?? item.id.slice(0, 8)
  return `${entityId}:${item.event}:${dateOf(item.at)}:${anchor}`
}

export function eventCluster(key: string, items: EventTimelineItem[]): EntityEventCluster {
  const newest = items[0]!
  return {
    key,
    title: newest.title,
    event: newest.event,
    items,
    sourceCount: new Set(items.map((i) => i.sourceName)).size,
    latestAt: newest.at,
    earliestAt: items[items.length - 1]!.at
  }
}

export const EVENT_GAP_MS = 3 * 86_400_000

/** Group nearby reports of the same type. Independent releases need an exact
 * link match even if the publisher gives every update the same headline. */
export function buildEntityEventClusters(
  entityId: string,
  items: EventTimelineItem[],
  { gapMs = EVENT_GAP_MS, fixed = [], reserved = [] }: {
    gapMs?: number
    fixed?: EntityEventCluster[]
    reserved?: string[]
  } = {}
): EntityEventCluster[] {
  const sorted = [...items].sort((a, b) => b.at - a.at)
  // 先放已保存的成员，再匹配新报道。即使首篇被补录或标题被修改，也不会拆散原事件。
  const groups = fixed.map(({ key, event, items }) => ({ key, event, items: [...items] }))
  for (const item of sorted) {
    const target = groups.find(g => {
      const first = g.items[0]!
      if (g.event !== item.event || Math.abs(first.at - item.at) > gapMs) return false
      if (isReleaseEntry(first.url) || isReleaseEntry(item.url)) return first.url === item.url
      return sharesToken(first.title, item.title) || titleTokens(first.title).length === 0
    })
    if (target) target.items.push(item)
    else groups.push({ key: '', event: item.event, items: [item] })
  }
  const keys = new Set([...reserved, ...fixed.map((c) => c.key)])
  return groups.map(({ key, items, event }) => {
    if (key) items.sort((a, b) => b.at - a.at)
    else {
      const oldest = items[items.length - 1]!
      key = eventKeyForItem(entityId, oldest)
      if (keys.has(key)) {
        // 报道拆分后重新聚类时，原事件可能仍占用这条报道派生的键。
        const base = `${entityId}:${event}:item:${oldest.id}`
        key = base
        for (let n = 2; keys.has(key); n++) key = `${base}:${n}`
      }
      keys.add(key)
    }
    return { ...eventCluster(key, items), event }
  }).sort((a, b) => b.latestAt - a.latestAt)
}
