import type { Bucket } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import type { Sourced } from '../core/pipeline/dedupe'
import { rankReusableItems } from './reusable-items'
import { resolveSelectionPolicy, takeRanked } from './selection-policy'
import { buildHistory } from './selection-history'
import { REPLAY_PAGE_SIZE, replayLabel, replayLink } from './selection-display'

export type Disposition = 'merged' | 'previous' | 'excluded' | 'limited' | 'selected'
export type ReplaySide = Record<Disposition, number> & { maxItems: number }
export type ReplayFilter = 'all' | 'added' | 'removed' | 'kept' | Exclude<Disposition, 'selected'>
export interface ReplaySummary {
  id: string
  topicId: string
  topicName: string
  now: number
  since: number
  sourceCount: number
  inputCount: number
  buckets: Bucket[]
  a: ReplaySide
  b: ReplaySide
  added: number
  removed: number
  kept: number
}

export interface ReplayMaterial {
  itemId: string
  sourceId: string
  sourceName: string
  title: string
  url: string
  summary: string
  bucket: Bucket
  baseScore: number
  inputIndex: number
  alsoIn: string[]
  a: Disposition
  b: Disposition
  change: 'added' | 'removed' | 'kept' | 'none'
  merge?: { basis: 'url' | 'title'; itemId: string; sourceName: string; title: string }
  rank?: number
  score?: number
  boosted: string[]
  suppressed: string[]
}

export interface MaterialPage {
  rows: ReplayMaterial[]
  total: number
  offset: number
}

function side(maxItems: number): ReplaySide {
  return { maxItems, merged: 0, previous: 0, excluded: 0, limited: 0, selected: 0 }
}

/** Freeze both caps and the citation index together. Page requests never re-run selection. */
export function createSelectionReplay(store: Store, topicId: string, now: number, maxItems: number, id: string) {
  const topic = store.topics.get(topicId)
  if (!topic) throw new Error('主题不存在')
  const policy = resolveSelectionPolicy(topic.selectionPolicy)
  if (resolveSelectionPolicy({ maxItems }).maxItems !== maxItems) throw new Error('候选上限无效')

  // A repeated item ID may occur in several reports. Only the representative consumes a slot.
  const merges = new Map<Sourced, NonNullable<ReplayMaterial['merge']>>()
  const { reports, since, previous, ranked } = rankReusableItems(store, topicId, now, policy, (report, owner, basis) => {
    merges.set(report, { basis, itemId: owner.id, sourceName: replayLabel(owner.sourceName, 200), title: replayLabel(owner.title, 500) })
  })
  const representatives = new Set<string>()
  for (const report of reports) {
    const { id, sourceId } = report.item
    if (!id || id.length > 256 || !sourceId || sourceId.length > 256) throw new Error('材料身份无效')
    if (merges.has(report)) continue
    if (representatives.has(id)) throw new Error('材料身份冲突')
    representatives.add(id)
  }
  const positions = new Map(ranked.map((row, index) => [row.item.id, { ...row, rank: index + 1 }]))
  const a = new Set(takeRanked(ranked, policy.maxItems).map(item => item.id))
  const b = new Set(takeRanked(ranked, maxItems).map(item => item.id))
  const summary: ReplaySummary = {
    id, topicId, topicName: replayLabel(topic.name, 200), now, since, sourceCount: store.topics.sourceIds(topicId).length,
    inputCount: reports.length, buckets: policy.buckets, a: side(policy.maxItems), b: side(maxItems),
    added: 0, removed: 0, kept: 0
  }
  const materials = reports.map((report, inputIndex): ReplayMaterial => {
    const { item, sourceName } = report
    const merge = merges.get(report)
    const position = merge ? undefined : positions.get(item.id)
    function outcome(chosen: Set<string>): Disposition {
      if (merge) return 'merged'
      if (previous.has(item.id)) return 'previous'
      if (!position) return 'excluded'
      return chosen.has(item.id) ? 'selected' : 'limited'
    }
    const left = outcome(a)
    const right = outcome(b)
    const change = left === 'selected'
      ? (right === 'selected' ? 'kept' : 'removed')
      : (right === 'selected' ? 'added' : 'none')
    summary.a[left]++
    summary.b[right]++
    if (change !== 'none') summary[change]++
    return {
      inputIndex, itemId: item.id, sourceId: item.sourceId, sourceName,
      title: item.title, url: replayLink(item.url), summary: replayLabel(item.summary, 900), bucket: item.bucket,
      baseScore: item.score, alsoIn: position?.item.alsoIn.map(name => replayLabel(name, 200)) ?? [], merge,
      a: left, b: right, change, rank: position?.rank, score: position?.item.score,
      boosted: position?.boosted ?? [], suppressed: position?.suppressed ?? []
    }
  })
  materials.sort((x, y) => (x.rank ?? Infinity) - (y.rank ?? Infinity))
  return { summary, materials, history: buildHistory(store.briefs.list(7, topicId)) }
}

export type SelectionReplay = ReturnType<typeof createSelectionReplay>

export function pageMaterials(
  materials: readonly ReplayMaterial[],
  { filter = 'all', query, offset }: { filter?: ReplayFilter; query?: string; offset: number }
): MaterialPage {
  const term = query?.trim().toLowerCase()
  const rows: ReplayMaterial[] = []
  let total = 0
  for (const row of materials) {
    if (filter !== 'all' && row.change !== filter && row.a !== filter && row.b !== filter) continue
    if (term && !row.title.toLowerCase().includes(term) && !row.sourceName.toLowerCase().includes(term)) continue
    total++
    if (total > offset && rows.length < REPLAY_PAGE_SIZE) {
      rows.push({ ...row, title: replayLabel(row.title, 500), sourceName: replayLabel(row.sourceName, 200) })
    }
  }
  return { total, offset, rows }
}
