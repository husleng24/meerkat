/** 卡片计数和阅读操作共用相同的条目映射。 */
import type { Brief, BriefTrace, BriefTraceEntry } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { canonicalItemUrl, titleKey } from '../core/pipeline/text'
import { overlap, tokenize } from '../core/pipeline/text-match'
import { replaceLinks } from './brief-links'
import { parseBriefTrace } from './brief-trace'
import { parseBrief, type BriefItem, type ParsedBrief } from './parse-brief'

/** Navigation is local to this edition. A highlight can summarize several cards and is never a citation. */
export function resolveHighlights(highlights: string[], items: BriefItem[]) {
  if (!highlights.length) return []
  const cards = items.map(item => ({
    item,
    title: titleKey(item.title),
    urls: item.links.map(link => canonicalItemUrl(link.url)),
    terms: new Set([...tokenize(item.title), ...tokenize(replaceLinks(item.body, () => ' '))])
  }))
  return highlights.map(line => {
    const urls = new Set<string>()
    const text = replaceLinks(line, (url, label) => {
      urls.add(canonicalItemUrl(url))
      return label || url
    })
    if (urls.size) {
      const linked = cards.filter(card => card.urls.some(url => urls.has(url)))
      return { text, targets: linked.map(card => card.item) }
    }

    const title = titleKey(text)
    const exact = cards.filter(card => title && card.title === title)
    if (exact.length) return { text, targets: exact.map(card => card.item) }

    // Require several distinct terms and a substantial share of the sentence, not just a shared brand.
    const terms = tokenize(text)
    const minimum = Math.max(3, Math.ceil(terms.size / 3))
    // Similar phrasing can describe unrelated products. Require a shared identifier when both give one.
    const identifier = (term: string) => /^[a-z][a-z0-9]{2,}$/.test(term)
    const names = [...terms].filter(identifier)
    const matches = cards.filter(card => {
      if (overlap(terms, card.terms) < minimum) return false
      return !names.length || names.some(name => card.terms.has(name)) || ![...card.terms].some(identifier)
    })
    return { text, targets: matches.map(card => card.item) }
  })
}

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

/** Preserve every distinct citation. A shared label or a merged source is not a second link. */
export function readingEvidence(item: BriefItem, byUrl: ReadonlyMap<string, BriefTraceEntry[]>, itemId?: string) {
  const links = [...new Map(item.links.map(link => [link.url, link])).values()]
  const entries = [...new Set(links.flatMap(link => byUrl.get(link.url) ?? []))]
  const primary = entries.find(entry => entry.itemId === itemId) ?? entries[0]
  const sourceNames = links.flatMap(link =>
    byUrl.get(link.url)?.flatMap(entry => [entry.sourceName, ...entry.alsoIn]) ?? [link.label]
  )
  const missing = links.filter(link => !byUrl.has(link.url)).length
  return { links, entries, primary, sourceNames, missing }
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
