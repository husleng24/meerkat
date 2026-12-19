/** Compare each report with the retained representatives only. Fuzzy matches
 * are not transitive, and a merged report must not bridge distinct entries. */
import type { Item } from '../domain/types'
import { conflictingChanges } from './change'
import { isReleaseEntry, titleKey } from './text'
import { sequenceRatio } from './similarity'
import { DEDUPE_MAX_LEN_DIFF, DEDUPE_RATIO } from '../policy/ranking'

export interface Sourced {
  item: Item
  sourceName: string
}

/** 去重后仍带来源名，供简报里标注"另见" */
export interface DedupedItem extends Item {
  sourceName: string
}

export interface DedupeState {
  kept: DedupedItem[]
}

export function createDedupeState(): DedupeState {
  return { kept: [] }
}

function isDuplicate(item: Item, key: string, candidate: DedupedItem): boolean {
  if (item.url === candidate.url) return true
  if (isReleaseEntry(item.url) || isReleaseEntry(candidate.url)) return false
  const k2 = titleKey(candidate.title)
  if (!key || !k2) return false
  if (Math.abs(key.length - k2.length) >= DEDUPE_MAX_LEN_DIFF) return false
  return sequenceRatio(key, k2) > DEDUPE_RATIO && !conflictingChanges(item.title, candidate.title)
}

/**
 * 吸收一条。返回是否被合并（true = 视为重复，未进入 kept）。
 * 纯逻辑但会修改 state，调用方按顺序 feed 即可。
 */
export function absorb(state: DedupeState, entry: Sourced): boolean {
  const key = titleKey(entry.item.title)
  for (const candidate of state.kept) {
    if (!isDuplicate(entry.item, key, candidate)) continue
    if (entry.sourceName !== candidate.sourceName && !candidate.alsoIn.includes(entry.sourceName)) {
      candidate.alsoIn.push(entry.sourceName)
    }
    return true
  }
  // A previous brief may have merged sources that are no longer in this selection.
  state.kept.push({ ...entry.item, alsoIn: [], sourceName: entry.sourceName })
  return false
}

/** Break score ties by source so concurrent fetch order never selects the representative. */
export function dedupeAll(entries: Sourced[]): DedupedItem[] {
  const state = createDedupeState()
  const sorted = [...entries].sort((a, b) => b.item.score - a.item.score || a.item.sourceId.localeCompare(b.item.sourceId))
  for (const e of sorted) absorb(state, e)
  return state.kept
}
