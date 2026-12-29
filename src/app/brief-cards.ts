/** Keep the reading identity separate from the set of reports available for tracking. */
import type { Brief, BriefTrace, BriefTraceEntry } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { conflictingChanges, version } from '../core/pipeline/change'
import { canonicalItemUrl, titleKey } from '../core/pipeline/text'
import { overlap, tokenize } from '../core/pipeline/text-match'
import { replaceLinks } from './brief-links'
import { parseBriefTrace } from './brief-trace'
import { withoutEstimatedDate } from '../core/pipeline/dates'
import { parseBrief, type BriefItem, type ParsedBrief } from './parse-brief'

function headline(text: string, body = '') {
  const terms = tokenize(text.normalize('NFKC'))
  // Keep the full version. A body can supply a missing one but cannot replace the title's.
  const number = (text + ' ' + body).normalize('NFKC').toLowerCase().match(version)?.[1]
  const names = [...terms].filter(term => /^[a-z]/.test(term) && !version.test(term))
  return { text, terms, names, number }
}

/** Navigation is local to this edition. A highlight can summarize several cards and is never a citation. */
export function resolveHighlights(highlights: string[], items: BriefItem[]) {
  if (!highlights.length) return []
  const cards = items.map(item => {
    const body = replaceLinks(item.body, () => ' ')
    const title = headline(item.title, body)
    return {
      item, title, titleKey: titleKey(item.title),
      urls: item.links.map(link => canonicalItemUrl(link.url)),
      terms: new Set([...title.terms, ...tokenize(body)])
    }
  })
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
    const exact = cards.filter(card => title && card.titleKey === title)
    if (exact.length) return { text, targets: exact.map(card => card.item) }

    // Independent subjects can share a summary. A body may add context but cannot override the title.
    const parts = text.split(/[;；。]/).map(part => headline(part))
    const matches = cards.filter(card => parts.some(({ text, names, terms, number }) => {
      if (overlap(terms, card.terms) < Math.max(3, Math.ceil(terms.size / 3))) return false
      if (number && number !== card.title.number) return false
      if (conflictingChanges(text, card.title.text)) return false
      // Permit trailing detail, but a shared word like API cannot mask different leading names.
      const shared = Math.min(names.length, card.title.names.length)
      if (!shared) return !names.length && !card.title.names.length && overlap(terms, card.title.terms) > 0
      return names.slice(0, shared).every((name, i) => name === card.title.names[i])
    }))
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

export type ReportIds = Record<string, string[]>

export function cardItemIds(item: BriefItem, urlToIds: ReportIds) {
  return [...new Set(item.links.flatMap(link => urlToIds[link.url] ?? []))]
}

/** Only one fully resolved report may be chosen implicitly, regardless of link count. */
function reportScope(item: BriefItem, entries: BriefTraceEntry[], urlToIds: ReportIds) {
  const ids = cardItemIds(item, urlToIds)
  const incomplete = item.links.some(link => !urlToIds[link.url]?.length) ||
    entries.some(entry => !ids.includes(entry.itemId))
  const reports = ids.map(itemId => {
    const entry = entries.find(entry => entry.itemId === itemId)
    if (entry) return { itemId, label: entry.sourceName + ' · ' + entry.title }
    const { label, url } = item.links.find(link => urlToIds[link.url]?.includes(itemId))!
    return { itemId, label: label ? label + ' · ' + url : url }
  })
  return { reports, incomplete, direct: !incomplete && reports.length === 1 ? reports[0] : undefined }
}

/** Preserve every distinct citation. A shared label or a merged source is not a second link. */
export function readingEvidence(
  item: BriefItem, byUrl: ReadonlyMap<string, BriefTraceEntry[]>, urlToIds: ReportIds, itemId?: string
) {
  const links = [...new Map(item.links.map(link => [link.url, link])).values()]
  const entries = [...new Set(links.flatMap(link => byUrl.get(link.url) ?? []))]
  const primary = entries.find(entry => entry.itemId === itemId) ?? entries[0]
  const sourceNames = links.flatMap(link =>
    byUrl.get(link.url)?.flatMap(entry => [entry.sourceName, ...entry.alsoIn]) ?? [link.label]
  )
  const missing = links.filter(link => !byUrl.has(link.url)).length
  return { links, entries, primary, sourceNames, missing, scope: reportScope(item, entries, urlToIds) }
}

/** 只处理卡片正文的证据，速览、今日一句、编辑说明不产生额外阅读条目。 */
export function briefCards(store: Store, brief: Brief) {
  const parsed = parseBrief(brief.markdown)
  const trace = parseBriefTrace(brief.irJson)
  const origins = store.items.citationSources(trace?.cited.map(entry => entry.itemId) ?? [])
  // Old snapshots have an item ID and a source name, but no source ID. Do not guess across origins.
  if (trace) trace.cited = trace.cited.map(entry => {
    const sources = origins.get(entry.itemId)?.filter(source => source.name === entry.sourceName)
    return sources?.length === 1 ? withoutEstimatedDate(entry, sources[0]!.kind) : entry
  })
  const links = parsed.sections.flatMap((s) => s.items.flatMap((i) => i.links))
  const evidence = evidenceByUrl(trace)
  const missing: string[] = []
  const urlToIds: ReportIds = {}
  for (const url of new Set(links.map((link) => link.url))) {
    const cited = evidence.get(url)
    // A deleted citation must never inherit a newer report at the same address.
    if (!cited) missing.push(url)
    else {
      const live = cited.filter(entry => origins.has(entry.itemId)).map(entry => entry.itemId)
      if (live.length) urlToIds[url] = live
    }
  }
  if (missing.length) {
    for (const [url, id] of Object.entries(store.items.uniqueIdsByUrls(missing))) urlToIds[url] = [id]
  }
  return { parsed, trace, urlToIds }
}

/** Reading flags prefer a live citation over a legacy URL lookup. */
export function resolveItemIds(
  brief: ParsedBrief | null,
  urlToIds: ReportIds,
  trace?: BriefTrace
): Map<string, string> {
  const map = new Map<string, string>()
  if (!brief) return map
  const cited = new Set(trace?.cited.map((e) => e.itemId))
  for (const section of brief.sections) {
    for (const item of section.items) {
      const ids = cardItemIds(item, urlToIds)
      const id = ids.find((id) => cited.has(id)) ?? ids[0]
      if (id) map.set(item.key, id)
    }
  }
  return map
}
