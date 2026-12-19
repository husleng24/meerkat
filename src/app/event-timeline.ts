/** Group related reports, build a local timeline and validate model citations. */
import type { Store } from '../core/ports/store'
import type { Item } from '../core/domain/types'
import type { ChatMessage } from '../core/ports/chat'
import { overlap, tokenize } from '../core/pipeline/text-match'
import { isReleaseEntry } from '../core/pipeline/text'

export interface TimelineItemRef {
  id: string
  title: string
  url: string
  sourceName: string
  /** YYYY-MM-DD */
  date: string
  summary: string
}

export interface TimelinePhase {
  date: string
  headline: string
  detail?: string
  status: 'confirmed' | 'reported' | 'rumor'
  confidence: 'single-source' | 'multi-source'
  sourceItemIds: string[]
}

/** "现在"：优先取综述最后一句，没有综述再退回最后节点 */
export function timelineNow(timeline: EventTimeline): string | undefined {
  return (
    timeline.summary
      ?.split(/[。！？；]/)
      .map((x) => x.trim())
      .filter(Boolean)
      .at(-1) ?? timeline.phases.at(-1)?.headline
  )
}

export interface EventTimeline {
  title: string
  range: { from: string; to: string }
  summary?: string
  phases: TimelinePhase[]
  gaps: string[]
  openQuestions: string[]
  mode: 'agent' | 'deterministic'
  /** deterministic 模式下说明原因（未接模型 / 调用失败） */
  note?: string
  /** 渲染来源标签用：id → 标题/链接/来源名 */
  items?: TimelineItemRef[]
}

/** 事件后缀：抽实体时从段落尾部剥掉，避免拿"黄仁勋辞职"去匹配 */
const EVENT_SUFFIXES = [
  '辞职', '离职', '卸任', '换帅', '接任', '上任',
  '发布', '宣布', '回应', '确认', '否认', '辟谣',
  '融资', '收购', '裁员', '调查', '道歉', '起诉', '上市', '退市',
  '蒸发', '大涨', '大跌', '暴涨', '暴跌', '涨停', '跌停', '停牌'
]

const DAY = 86_400_000

/** 英文标题里这些词不是实体，单独当别名会匹配到大量无关新闻 */
const EN_STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'with', 'for', 'from', 'this', 'that', 'these', 'those',
  'other', 'others', 'tech', 'execs', 'executives', 'sign', 'signs', 'signed', 'calling',
  'call', 'calls', 'new', 'update', 'live', 'breaking', 'says', 'said', 'report', 'reports',
  'after', 'before', 'over', 'into', 'amid', 'about', 'could', 'would', 'should'
])

const dateOf = (ts: number | undefined): string =>
  new Date(ts ?? Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })

/** "黄仁勋辞职，英伟达33年首换帅" → ["黄仁勋", "英伟达33年首"] */
export function extractKeywords(title: string, extra = ''): string[] {
  const out: string[] = []
  const text = `${title} ${extra}`

  // 英文先按"首字母大写序列"收人名/公司名：Elon Musk / Jensen Huang / Nvidia，
  // 避免被空格拆成 other / tech / execs 这种通用词
  for (const m of text.matchAll(/\b[A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9]+)*\b/g)) {
    const name = m[0].trim()
    if (name.length >= 2 && !EN_STOP.has(name.toLowerCase())) out.push(name)
  }

  for (const raw of text.split(/[，,。.!！?？：:；;、\s/|（）()【】\[\]"“”'']+/)) {
    // 纯英文段交给上面的实体提取，这里只处理中文/混合段
    if (/^[A-Za-z0-9\s-]+$/.test(raw)) continue
    let seg = raw.trim()
    if (seg.length < 2) continue
    // 反复剥掉尾部事件词："黄仁勋辞职" → "黄仁勋"
    let changed = true
    while (changed) {
      changed = false
      for (const suffix of EVENT_SUFFIXES) {
        if (seg.length > suffix.length + 1 && seg.endsWith(suffix)) {
          seg = seg.slice(0, -suffix.length)
          changed = true
        }
      }
    }
    // 去掉尾部纯数字/年份，保留"英伟达"这种实体
    seg = seg.replace(/[\d０-９]+年?$/g, '').trim()
    if (seg.length >= 2 && !EN_STOP.has(seg.toLowerCase())) out.push(seg)
  }
  return [...new Set(out)].slice(0, 8)
}

/** 合并同事件报道：先按 URL 去重，再按标题相似度聚类 */
export function mergeDuplicates(items: Item[]): Array<{ main: Item; ids: string[] }> {
  const groups: Array<{ main: Item; ids: string[]; urls: Set<string>; tokens: Set<string> }> = []
  for (const item of items) {
    const tokens = tokenize(item.title)
    const found = groups.find((g) => {
      if (g.urls.has(item.url)) return true
      if (isReleaseEntry(item.url) || isReleaseEntry(g.main.url)) return false
      const shared = overlap(tokens, g.tokens)
      const denom = Math.max(1, Math.min(tokens.size, g.tokens.size))
      return shared / denom >= 0.55
    })
    if (found) {
      found.ids.push(item.id)
      found.urls.add(item.url)
    } else {
      groups.push({ main: item, ids: [item.id], urls: new Set([item.url]), tokens })
    }
  }
  return groups.map((g) => ({ main: g.main, ids: g.ids }))
}

export interface RelatedResult {
  items: Item[]
  keywords: string[]
  /** 时间线素材（合并后的代表条目 + 同事件的其他 id） */
  groups: Array<{ main: Item; ids: string[] }>
}

/** Explicit event members replace keyword search. Keep the selected article even under a tight limit. */
export function collectRelatedItems(
  store: Store,
  input: { itemId: string; topicId?: string; memberIds?: string[]; text?: string; aliases?: string[]; limit?: number }
): RelatedResult {
  const selected = store.items.representatives(input.memberIds ?? [input.itemId], input.topicId)
  const target = selected.get(input.itemId)
  if (!target) return { items: [], keywords: [], groups: [] }

  // 标题里抽的实体 + 跟踪时生成的别名（中英文/换说法），最多 10 个，避免查询爆炸
  const keywords = [...new Set([...extractKeywords(target.title, input.text ?? ''), ...(input.aliases ?? [])])]
    .filter((k) => k.trim().length >= 2)
    .slice(0, 10)
  const related = input.memberIds ? [...selected.values()] : store.items.relatedReports(keywords, input.topicId)
  const others = related.filter(item => item.id !== target.id)
    .sort((a, b) => (b.publishedAt ?? b.fetchedAt) - (a.publishedAt ?? a.fetchedAt))
  const items = [target, ...others].slice(0, input.limit ?? 60)

  return { items, keywords, groups: mergeDuplicates(items) }
}

function refOf(item: Item, store: Store): TimelineItemRef {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    sourceName: store.sources.get(item.sourceId)?.name ?? item.sourceId,
    date: dateOf(item.publishedAt ?? item.fetchedAt),
    summary: item.summary.slice(0, 140)
  }
}

/** Count the distinct outlets a reader can inspect, even when a report is cited twice. */
function citations(ids: unknown, byId: ReadonlyMap<string, TimelineItemRef>): Pick<TimelinePhase, 'sourceItemIds' | 'confidence'> {
  const sourceItemIds = Array.isArray(ids)
    ? [...new Set(ids.filter((id): id is string => typeof id === 'string' && byId.has(id)))]
    : []
  const outlets = new Set(sourceItemIds.map(id => byId.get(id)!.sourceName))
  return { sourceItemIds, confidence: outlets.size > 1 ? 'multi-source' : 'single-source' }
}

/** Keep each distinct group visible even when several changes share a publication day. */
export function buildDeterministicTimeline(
  store: Store,
  related: RelatedResult,
  title: string,
  note?: string
): EventTimeline & { items: TimelineItemRef[] } {
  const refs = related.items.map(item => refOf(item, store))
  const byId = new Map(refs.map(ref => [ref.id, ref]))
  const groups = [...related.groups].sort((a, b) =>
    (a.main.publishedAt ?? a.main.fetchedAt) - (b.main.publishedAt ?? b.main.fetchedAt))
  const phases = groups.map(({ main, ids }): TimelinePhase => {
    const ref = byId.get(main.id)!
    return {
      date: ref.date,
      headline: ref.title,
      detail: ref.summary,
      status: 'reported',
      ...citations(ids, byId)
    }
  })

  return {
    title,
    range: { from: phases[0]?.date ?? '', to: phases.at(-1)?.date ?? '' },
    phases,
    gaps: findGaps(phases.map((p) => p.date)),
    openQuestions: [],
    mode: 'deterministic',
    ...(note ? { note } : {}),
    items: refs
  }
}

/** 相邻两个日期之间空出来的整天 */
export function findGaps(dates: string[]): string[] {
  if (dates.length < 2) return []
  const gaps: string[] = []
  for (let i = 1; i < dates.length; i += 1) {
    const prev = new Date(`${dates[i - 1]}T00:00:00+08:00`).getTime()
    const cur = new Date(`${dates[i]}T00:00:00+08:00`).getTime()
    if (!Number.isFinite(prev) || !Number.isFinite(cur)) continue
    const missing = Math.round((cur - prev) / DAY) - 1
    if (missing > 0) gaps.push(`${dates[i - 1]} 之后有 ${missing} 天没有新进展`)
  }
  return gaps
}

const TIMELINE_SYSTEM = `你是新闻编辑，要基于给定素材整理一条事件时间线。

硬性规则：
1. 只使用给定素材，不得补充素材之外的数字、日期、引述。
2. 每条必须引用素材 id；没有素材支撑的句子不要写。
3. 单来源的条目标 confidence 为 "single-source"，多来源为 "multi-source"。
4. 官方/一手来源标 status="confirmed"；媒体报道标 "reported"；未证实爆料标 "rumor"。
5. 不要脑补缺失：时间上断档写进 gaps，未解问题写进 openQuestions。
6. 除专有名词外全部用中文。
7. headline 不超过 30 字，detail 不超过 80 字，summary 不超过 120 字，phases 3–8 条。
8. 输出必须是一个完整的 JSON 对象，不要省略结尾。

只输出 JSON，不要代码块，结构：
{
  "title": "事件名",
  "range": {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"},
  "summary": "2-3 句",
  "phases": [{"date":"YYYY-MM-DD","headline":"...","detail":"...","status":"reported","confidence":"single-source","sourceItemIds":["id"]}],
  "gaps": ["..."],
  "openQuestions": ["..."]
}`

export function buildTimelinePrompt(
  refs: TimelineItemRef[],
  keywords: string[],
  title: string
): ChatMessage[] {
  const lines = [
    `事件：${title}`,
    `检索词：${keywords.join('、') || '（无）'}`,
    '',
    `素材（共 ${refs.length} 条）：`
  ]
  for (const r of refs) {
    lines.push(`- id=${r.id} | ${r.date} | ${r.sourceName} | ${r.title}`)
    if (r.summary) lines.push(`  摘要：${r.summary.replace(/\s+/g, ' ').slice(0, 120)}`)
  }
  return [
    { role: 'system', content: TIMELINE_SYSTEM },
    { role: 'user', content: lines.join('\n') }
  ]
}

/** Only accept references included in this specific prompt, including on a smaller retry. */
export function parseTimelineJson(raw: string, refs: TimelineItemRef[], fallbackTitle: string): EventTimeline | null {
  const text = raw.trim().replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```$/, '')
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const d = data as Record<string, unknown>
  const byId = new Map(refs.map(ref => [ref.id, ref]))
  const phasesRaw = Array.isArray(d['phases']) ? d['phases'] : []
  const phases: TimelinePhase[] = []
  for (const p of phasesRaw) {
    if (typeof p !== 'object' || p === null) continue
    const r = p as Record<string, unknown>
    const date = typeof r['date'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r['date']) ? r['date'] : null
    const headline = typeof r['headline'] === 'string' ? r['headline'].trim() : ''
    const cited = citations(r['sourceItemIds'], byId)
    if (!date || !headline || !cited.sourceItemIds.length) continue
    phases.push({
      date,
      headline,
      ...(typeof r['detail'] === 'string' ? { detail: r['detail'] } : {}),
      status: r['status'] === 'confirmed' || r['status'] === 'rumor' ? r['status'] : 'reported',
      ...cited
    })
  }
  if (phases.length === 0) return null
  phases.sort((a, b) => a.date.localeCompare(b.date))
  const dates = phases.map((p) => p.date)
  return {
    title: typeof d['title'] === 'string' && d['title'].trim() ? d['title'].trim() : fallbackTitle,
    range: { from: dates[0]!, to: dates.at(-1)! },
    ...(typeof d['summary'] === 'string' ? { summary: d['summary'] } : {}),
    phases,
    gaps: Array.isArray(d['gaps']) ? d['gaps'].filter((x): x is string => typeof x === 'string').slice(0, 6) : findGaps(dates),
    openQuestions: Array.isArray(d['openQuestions'])
      ? d['openQuestions'].filter((x): x is string => typeof x === 'string').slice(0, 6)
      : [],
    mode: 'agent',
    items: refs
  }
}
