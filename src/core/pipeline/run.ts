/** Apply source limits once, then keep observations separate from the ranked brief. */
import type { Item, RawItem, Source } from '../domain/types'
import { toItem } from './normalize'
import { dedupeAll, type DedupedItem, type Sourced } from './dedupe'
import { scoreItem, type ScoreContext } from './rank'
import { itemTypeOf } from '../policy/ranking'

export interface SourceBatch {
  source: Source
  observedAt?: number
  items: RawItem[]
}

export interface BuildOptions {
  now: number
  windowHours: number
  arxivKeep: number
}

export interface BuildResult {
  items: DedupedItem[]
  /** All normalized reports before presentation merges related titles and URLs. */
  observations: Item[]
  /** Count after source limits and before merging. */
  nRaw: number
  /** Reports outside the effective time window. */
  nFiltered: number
}

const HOUR_MS = 3_600_000

/** A source may override the collection window. */
export function withinWindow(item: RawItem, source: Source, now: number, windowHours: number): boolean {
  if (item.publishedAt === undefined) return true
  const hours = source.windowHours ?? windowHours
  return item.publishedAt >= now - hours * HOUR_MS
}

export function buildCandidates(batches: SourceBatch[], opts: BuildOptions): BuildResult {
  const ctx: ScoreContext = { now: opts.now, windowHours: opts.windowHours }
  const sourced: Sourced[] = []
  let nFiltered = 0

  for (const { source, items, observedAt } of batches) {
    const fresh: RawItem[] = []
    for (const raw of items) {
      if (withinWindow(raw, source, opts.now, opts.windowHours)) fresh.push(raw)
      else nFiltered += 1
    }

    let picked = fresh
    if (source.kind === 'arxiv') {
      // Limit delayed arXiv dumps by score before mixing sources.
      picked = [...fresh]
        .sort(
          (a, b) =>
            scoreItem(
              {
                title: b.title,
                summary: b.summary ?? '',
                tier: source.tier,
                type: itemTypeOf(source),
                ...(b.publishedAt !== undefined ? { publishedAt: b.publishedAt } : {}),
                ...(b.points !== undefined ? { points: b.points } : {})
              },
              ctx
            ) -
            scoreItem(
              {
                title: a.title,
                summary: a.summary ?? '',
                tier: source.tier,
                type: itemTypeOf(source),
                ...(a.publishedAt !== undefined ? { publishedAt: a.publishedAt } : {}),
                ...(a.points !== undefined ? { points: a.points } : {})
              },
              ctx
            )
        )
        .slice(0, opts.arxivKeep)
    }

    for (const raw of picked) {
      const item: Item = toItem(raw, source, ctx)
      item.fetchedAt = observedAt ?? opts.now
      sourced.push({ item, sourceName: source.name })
    }
  }

  return {
    items: dedupeAll(sourced),
    observations: sourced.map(({ item }) => item),
    nRaw: sourced.length,
    nFiltered
  }
}
