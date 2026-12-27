import type { Brief, BriefTrace, BriefTraceEntry } from '../core/domain/types'
import { inspectBriefTrace } from './brief-trace'
import { REPLAY_PAGE_SIZE, replayLabel, replayLink } from './selection-display'

type Citation = Pick<BriefTraceEntry, 'itemId' | 'title' | 'url' | 'sourceName'>
type Edition = Pick<BriefTrace, 'sourceCount' | 'failedSources' | 'reusedSources'> & {
  date: string
  status: 'recorded' | 'unknown' | 'preview'
}

export type HistoryEdition = Edition & { citations: Citation[] }

export interface HistoryPage {
  editions: (Edition & { total: number })[]
  rows: (Citation & { date: string })[]
  total: number
  offset: number
}

function count(n: number | undefined): n is number {
  return n !== undefined && Number.isSafeInteger(n) && n >= 0
}

function coverage({ sourceCount, failedSources, reusedSources }: BriefTrace) {
  if (reusedSources !== undefined) {
    return count(reusedSources) && sourceCount === undefined && failedSources === undefined ? { reusedSources } : {}
  }
  if (count(sourceCount) && count(failedSources) && failedSources <= sourceCount) return { sourceCount, failedSources }
  return {}
}

function readable(entry: BriefTraceEntry): boolean {
  return entry.itemId.length <= 256 && !!entry.itemId.trim() && !!entry.title.trim() &&
    !!entry.sourceName.trim() && !!entry.url.trim() && entry.urls.includes(entry.url) &&
    entry.urls.every(url => typeof url === 'string') && entry.alsoIn.every(name => typeof name === 'string')
}

function archivedEdition({ date, irJson }: Brief): HistoryEdition {
  const inspection = inspectBriefTrace(irJson)
  if (!inspection) return { date, status: 'unknown', citations: [] }
  const { trace, complete } = inspection
  const info = { date, ...coverage(trace) }
  if (trace.kind === 'preview') return { ...info, status: 'preview', citations: [] }
  // A legacy model label or a current citation flag cannot attest to publication on this date.
  const quiet = trace.kind === 'no-change' || trace.kind === 'incomplete'
  const distinct = new Set(trace.cited.map(entry => entry.itemId)).size === trace.cited.length
  if (!trace.kind || !complete || !distinct || (quiet && trace.cited.length > 0) || !trace.cited.every(readable)) {
    return { ...info, status: 'unknown', citations: [] }
  }
  const citations = trace.cited.map(({ itemId, title, sourceName, url }) => ({
    itemId, title, sourceName, url: replayLink(url)
  }))
  return { ...info, status: 'recorded', citations }
}

/** Use the topic's newest saved editions. Never resolve historical IDs against live items. */
export function buildHistory(briefs: readonly Brief[]): HistoryEdition[] {
  return briefs.slice(0, 7).map(archivedEdition)
}

/** Keep every edition's status visible across pages, including those without a readable trace. */
export function pageHistory(
  history: readonly HistoryEdition[],
  { query, itemId, offset }: { query?: string; itemId?: string; offset: number }
): HistoryPage {
  const term = query?.trim().toLowerCase()
  const rows: HistoryPage['rows'] = []
  let total = 0
  const editions = history.map(({ citations, ...edition }) => {
    const before = total
    for (const row of citations) {
      if (itemId !== undefined && itemId !== row.itemId) continue
      if (term && !row.title.toLowerCase().includes(term) && !row.sourceName.toLowerCase().includes(term)) continue
      total++
      if (total <= offset || rows.length >= REPLAY_PAGE_SIZE) continue
      rows.push({ ...row, date: edition.date, title: replayLabel(row.title, 500), sourceName: replayLabel(row.sourceName, 200) })
    }
    return { ...edition, total: total - before }
  })
  return { editions, rows, total, offset }
}
