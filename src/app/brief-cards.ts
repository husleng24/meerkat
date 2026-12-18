/** 卡片计数和阅读操作共用相同的条目映射。 */
import type { Brief, BriefTrace, BriefTraceEntry } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { parseBriefTrace } from './brief-trace'
import { parseBrief, type ParsedBrief } from './parse-brief'

/** 同一地址可能先后引用不同版本，历史证据独立于条目是否仍在库中。 */
export function evidenceByUrl(trace?: BriefTrace) {
  const evidence = new Map<string, BriefTraceEntry[]>()
  for (const entry of trace?.cited ?? []) {
    for (const url of new Set([entry.url, ...entry.urls])) {
      const entries = evidence.get(url)
      if (entries) entries.push(entry)
      else evidence.set(url, [entry])
    }
  }
  return evidence
}

/** 只处理卡片正文的证据，速览、今日一句、编辑说明不产生额外阅读条目。 */
export function briefCards(store: Store, brief: Brief) {
  const parsed = parseBrief(brief.markdown)
  const trace = parseBriefTrace(brief.irJson)
  const links = parsed.sections.flatMap((s) => s.items.flatMap((i) => i.links))
  const evidence = evidenceByUrl(trace)
  const existing = store.items.existingIds(trace?.cited.map((entry) => entry.itemId) ?? [])
  const missing: string[] = []
  const urlToId: Record<string, string> = {}
  for (const url of new Set(links.map((link) => link.url))) {
    const cited = evidence.get(url)
    const live = cited?.find((entry) => existing.has(entry.itemId))
    if (live) urlToId[url] = live.itemId
    // 只有没有引用记录的旧稿链接可反查，不能把已删除条目的身份给同地址的新报道。
    else if (!cited) missing.push(url)
  }
  if (missing.length) Object.assign(urlToId, store.items.idsByUrls(missing))
  return { parsed, trace, urlToId }
}

/** 一张卡片共用一个持久化身份。优先选当期保存的证据，再按链接顺序选旧稿反查结果。 */
export function resolveItemIds(
  brief: ParsedBrief | null,
  urlToId: Record<string, string>,
  trace?: BriefTrace
): Map<string, string> {
  const map = new Map<string, string>()
  if (!brief) return map
  const cited = new Set(trace?.cited.map((e) => e.itemId))
  for (const section of brief.sections) {
    for (const item of section.items) {
      const ids = item.links.map((link) => urlToId[link.url]).filter((id): id is string => !!id)
      const id = ids.find((id) => cited.has(id)) ?? ids[0]
      if (id) map.set(item.key, id)
    }
  }
  return map
}
