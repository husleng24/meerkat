import type { RawItem, Source } from '../domain/types'
import type { ProductId, ReleaseScan } from '../domain/product'

export interface FetchContext {
  /** Collection start in milliseconds. */
  now: number
  windowHours: number
  signal?: AbortSignal
  /** Check official publications from this time, independently of the brief window.
   * Cursors belong to the adapter. Revisit IDs identify earlier mutable publications. */
  releaseScan?: { productId: ProductId; since: number; cursor?: string; revisit: string[] }
}

/** A partial release scan can return usable records and a coverage warning.
 * Adapters that filter locally report the parsed count before selection. */
export type FetchResult =
  | { ok: true; items: RawItem[]; ms: number; parsedCount?: number; releaseScan?: ReleaseScan }
  | { ok: false; error: string; ms: number }

export interface Fetcher {
  readonly kinds: readonly string[]
  /** Return a failed result on source errors so other sources can continue. */
  fetch(source: Source, ctx: FetchContext): Promise<FetchResult>
}
