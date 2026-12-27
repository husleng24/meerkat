/**
 * 选材策略：把「看多宽的窗口、看多少条、选哪些板块、偏好什么词」从代码常量里抽出来。
 *
 * 这些参数直接决定模型看到什么，所以和 prompt 分开管理：prompt 管"怎么写"，
 * 策略管"从什么范围里选"。默认值保持原行为不变。
 */
import type { Bucket, Item, SelectionPolicy } from '../core/domain/types'
import { BUCKETS } from '../core/domain/types'

export const DEFAULT_SELECTION_POLICY: SelectionPolicy = {
  windowHours: 48,
  maxItems: 80,
  targetMin: 15,
  targetMax: 24,
  buckets: [...BUCKETS],
  boostKeywords: [],
  suppressKeywords: []
}

const cleanWords = (words: string[]): string[] =>
  [...new Set(words.map((w) => w.trim()).filter((w) => w.length > 0 && w.length <= 30))].slice(0, 30)

export function resolveSelectionPolicy(input?: Partial<SelectionPolicy> | null): SelectionPolicy {
  if (!input) return { ...DEFAULT_SELECTION_POLICY, buckets: [...DEFAULT_SELECTION_POLICY.buckets] }
  const buckets = Array.isArray(input.buckets)
    ? BUCKETS.filter((b) => input.buckets!.includes(b))
    : [...DEFAULT_SELECTION_POLICY.buckets]
  return {
    windowHours: clampInt(input.windowHours, 1, 24 * 14, DEFAULT_SELECTION_POLICY.windowHours),
    maxItems: clampInt(input.maxItems, 10, 200, DEFAULT_SELECTION_POLICY.maxItems),
    targetMin: clampInt(input.targetMin, 1, 60, DEFAULT_SELECTION_POLICY.targetMin),
    targetMax: clampInt(input.targetMax, 1, 60, DEFAULT_SELECTION_POLICY.targetMax),
    buckets: buckets.length > 0 ? buckets : [...DEFAULT_SELECTION_POLICY.buckets],
    boostKeywords: cleanWords(input.boostKeywords ?? []),
    suppressKeywords: cleanWords(input.suppressKeywords ?? [])
  }
}

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

export interface RankedItem<T extends Item> {
  item: T
  boosted: string[]
  suppressed: string[]
}

/** Rank once before applying the cap. Equal scores retain the deduplicator's order. */
export function rankSelection<T extends Item>(items: T[], policy: SelectionPolicy): RankedItem<T>[] {
  const allowed = new Set<Bucket>(policy.buckets)
  const adjusted = items.filter(item => allowed.has(item.bucket)).map(item => {
    const text = policy.boostKeywords.length || policy.suppressKeywords.length
      ? (item.title + ' ' + item.summary).toLowerCase() : ''
    const matches = (keyword: string) => text.includes(keyword.toLowerCase())
    const boosted = policy.boostKeywords.filter(matches)
    const suppressed = policy.suppressKeywords.filter(matches)
    let score = item.score
    for (const _ of boosted) score += 1.5
    for (const _ of suppressed) score -= 2.5
    return { item: { ...item, score: Math.round(score * 100) / 100 }, boosted, suppressed }
  })
  return adjusted.sort((a, b) => b.item.score - a.item.score)
}

export function takeRanked<T extends Item>(ranked: RankedItem<T>[], maxItems: number): T[] {
  return ranked.slice(0, maxItems).map(row => row.item)
}

export function applySelectionPolicy<T extends Item>(items: T[], policy: SelectionPolicy): T[] {
  return takeRanked(rankSelection(items, policy), policy.maxItems)
}
