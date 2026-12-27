import type { SelectionPolicy } from '../core/domain/types'
import { dedupeAll, type MergeObserver } from '../core/pipeline/dedupe'
import type { Store } from '../core/ports/store'
import { briefDay } from './brief-identity'
import { rankSelection } from './selection-policy'

export const BRIEFED_TTL_MS = 90 * 86_400_000

/** Rewriting may reuse today's citations. Earlier citations apply only in this topic. */
export function rankReusableItems(
  store: Store, topicId: string, now: number, policy: SelectionPolicy, onMerge?: MergeObserver
) {
  const byId = new Map(store.sources.list().map(s => [s.id, s.name]))
  const previous = store.items.briefedIdsBefore(now - BRIEFED_TTL_MS, briefDay(now).start, topicId)
  const since = now - policy.windowHours * 3_600_000
  const reports = store.items.forTopicSince(topicId, since)
    .map(item => ({ item, sourceName: byId.get(item.sourceId) ?? item.sourceId }))
  const eligible = dedupeAll(reports, onMerge).filter(item => !previous.has(item.id))
  return { reports, byId, since, previous, ranked: rankSelection(eligible, policy) }
}
