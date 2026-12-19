import type { Item } from '../core/domain/types'
import type { CollectedItem, ItemStore } from '../core/ports/store'
import { itemId, unanchoredId } from '../core/pipeline/item-id'
import type { BuildResult } from '../core/pipeline/run'
import { releasePage } from '../core/pipeline/text'

type Observation = Item & { changedAt: number }

interface PageHistory {
  incoming: Item[]
  prior: Observation[]
}

function sameReport(a: Item, b: Item): boolean {
  return a.sourceId === b.sourceId && a.title === b.title && a.summary === b.summary &&
    a.publishedAt === b.publishedAt
}

/** Earlier versions stored a page and all its same-title entries under one ID.
 * Restore personal state only to its unique representative. Never discard unseen
 * variants on a partial refresh or assign another source's copy that state. */
export function reconcileReleaseHistory(store: ItemStore, batch: BuildResult) {
  const pages = new Map<string, PageHistory>()
  for (const item of batch.observations) {
    const page = releasePage(item.url)
    if (!page) continue
    const legacyId = itemId(page, item.title)
    const group = pages.get(legacyId) ?? { incoming: [], prior: [] }
    group.incoming.push(item)
    pages.set(legacyId, group)
  }
  if (!pages.size) return batch

  const history = store.trackingCandidates([...pages.keys()])
  if (!history.length) return batch
  for (const item of history) pages.get(item.id)!.prior.push(item)
  const existing = store.existingIds([...pages.values()].flatMap(g => g.incoming.map(item => item.id)))
  const changed = new Map<Item, number>()
  const retained = new Map<string, string>()
  for (const [legacyId, { incoming, prior }] of pages) {
    if (!prior.length) continue
    const bound = prior.find(row => row.url.includes('#'))
    if (bound) {
      for (const item of incoming) {
        if (item.url === bound.url) retained.set(item.id, legacyId)
        else if (item.id === legacyId) retained.set(item.id, unanchoredId(legacyId))
      }
      continue
    }

    const primary = prior[0]!
    let complete = !incoming.some(item => item.id === legacyId)
    const successors = new Set<string>()
    for (const report of prior) {
      const matches = incoming.filter(item => sameReport(item, report))
      if (!matches.length || report.sourceId !== primary.sourceId) complete = false
      for (const match of matches) {
        if (!existing.has(match.id)) changed.set(match, report.changedAt)
        if (report === primary) successors.add(match.id)
      }
    }
    const [id] = successors
    if (complete && id && successors.size === 1 && !existing.has(id)) retained.set(id, legacyId)
  }

  const resolve = <T extends Item>(item: T): T => {
    const id = retained.get(item.id)
    return id ? { ...item, id } : item
  }
  const observations = batch.observations.map((item): CollectedItem => {
    const changedAt = changed.get(item)
    return changedAt === undefined ? resolve(item) : { ...resolve(item), changedAt }
  })
  return { ...batch, observations, items: batch.items.map(resolve) }
}
