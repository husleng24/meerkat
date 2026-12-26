import type { ProductId, ReleaseObservation } from './product'
import type { Story } from './types'

export interface WeekRequest { id: string; zone: string; day: string }

export interface CheckedRelease {
  tag: string
  url: string
  stage: string
  publishedAt?: number
  /** A bounded quote from the observed revision. Never filled from newer notes. */
  quote: string
  clipped: boolean
  change?: string
}

export interface CheckEntry {
  batchId: number
  at: number
  since: number
  verifiedAt?: number
  complete: boolean
  reason: string
  gap?: string
  progress: number
  corrections: number
  reminded: boolean
  delivery?: CheckDelivery
  pending: number
  releases: CheckedRelease[]
  omitted: number
}

export interface CheckHistory {
  id: string
  product: ProductId
  topic: string
  scheduled: boolean
  source: string
  zone: string
  /** Monday to Sunday, inclusive local dates. */
  start: string
  end: string
  previous: string
  next: string
  closed: boolean
  /** Unknown if lifecycle or check history was truncated during this week. */
  known: boolean
  initial?: Story['status']
  active: boolean
  reminders: number
  days: Array<{ day: string; status: 'future' | 'unknown' | 'inactive' | 'unchecked' | 'checked'; count: number }>
  changes: Array<{ at: number; status: Story['status'] }>
  /** Newest observation first. */
  checks: CheckEntry[]
  /** Current status only. Exclude from frozen weekly samples. */
  latest?: CheckEntry
  warning?: string
}

export type CheckDelivery = 'inApp' | 'system' | 'failed'

/** Only public identities and fixed reasons enter durable check records. */
export interface CheckSnapshot<Key = string> extends Omit<CheckEntry, 'pending' | 'delivery' | 'releases'> {
  references: Array<{ key: Key; tag: string; stage: string; stamp: string; publishedAt?: number }>
}

export interface CheckEvent {
  seq: number
  missingAfter: boolean
  at: number
  status: Story['status']
  check?: CheckSnapshot<number> & { pending: number; delivery?: CheckDelivery }
}

export interface CheckStore {
  /** Membership is scoped to a scan even when adjacent scans finish in the same millisecond. */
  observed(product: ProductId, batchId: number): string[]
  record(storyId: string, snapshot: CheckSnapshot): void
  reportDelivery(storyId: string, batchId: number, result: CheckDelivery): boolean
  observations(product: ProductId, keys: number[]): Map<number, ReleaseObservation>
  events(storyId: string): CheckEvent[]
}
