/** Manual, scheduled and scripted collection share a single ingestion path. */
import type { Source } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import type { FetchContext, FetchResult } from '../core/ports/fetcher'
import { buildCandidates, type SourceBatch } from '../core/pipeline/run'
import type { DedupedItem } from '../core/pipeline/dedupe'
import type { BriefSourceStats } from './compose-brief'
import { RunCancelledError } from './run-cancel'

export interface CollectDeps {
  store: Store
  clock?: () => number
  fetchSource: (source: Source, ctx: FetchContext) => Promise<FetchResult>
}

export interface CollectProgress {
  done: number
  total: number
  name: string
  ok: boolean
  n: number
}

export interface CollectOptions {
  now: number
  /** Omit to collect every enabled source. */
  sourceIds?: string[]
  /** Aborting stops scheduling and discards partial results. */
  signal?: AbortSignal
  windowHours: number
  arxivKeep: number
  concurrency: number
  onProgress?: (p: CollectProgress) => void
}

export interface CollectResult {
  runId: string
  nSources: number
  nOk: number
  nRaw: number
  nFiltered: number
  nKept: number
  items: DedupedItem[]
  sourceStats: BriefSourceStats[]
  elapsedMs: number
}

const DEFAULTS = { windowHours: 48, arxivKeep: 6, concurrency: 6 } as const

export async function runCollect(deps: CollectDeps, opts: CollectOptions): Promise<CollectResult & { observedAt: number; itemIds: string[] }> {
  const { store, fetchSource, clock = Date.now } = deps
  const started = opts.now
  const allowed = opts.sourceIds ? new Set(opts.sourceIds) : null
  const sources = store.sources.list().filter((s) => s.enabled && (allowed === null || allowed.has(s.id)))
  const runId = `run-${opts.now}`

  store.runs.start({ id: runId, startedAt: started, nSources: sources.length, nRaw: 0, nKept: 0 })

  const batches: SourceBatch[] = []
  const stats: BriefSourceStats[] = []
  let done = 0
  let cursor = 0

  const worker = async (): Promise<void> => {
    for (;;) {
      if (opts.signal?.aborted) return
      const i = cursor++
      if (i >= sources.length) return
      const source = sources[i]!
      let res: FetchResult
      try {
        res = await fetchSource(source, {
          now: opts.now,
          windowHours: source.windowHours ?? opts.windowHours,
          ...(opts.signal ? { signal: opts.signal } : {})
        })
      } catch (e) {
        res = { ok: false, error: e instanceof Error ? e.message : String(e), ms: 0 }
      }

      // A cancelled fetch may throw or return a result. Neither affects source health.
      if (opts.signal?.aborted) return
      if (res.ok) {
        store.sources.recordSuccess(source.id, res.items.length, res.ms)
        batches.push({ source, items: res.items, observedAt: clock() })
        stats.push({ sourceId: source.id, name: source.name, ok: true, n: res.items.length, note: '' })
      } else {
        store.sources.recordFailure(source.id, res.error)
        stats.push({ sourceId: source.id, name: source.name, ok: false, n: 0, note: res.error.slice(0, 80) })
      }

      done += 1
      opts.onProgress?.({ done, total: sources.length, name: source.name, ok: res.ok, n: res.ok ? res.items.length : 0 })
    }
  }

  await Promise.all(Array.from({ length: Math.min(opts.concurrency, sources.length) }, worker))

  // Finish the run record without publishing a partial collection.
  if (opts.signal?.aborted) {
    store.runs.finish(runId, {
      finishedAt: Date.now(),
      nRaw: 0,
      nKept: 0,
      errorsJson: JSON.stringify(['cancelled'])
    })
    throw new RunCancelledError('collect')
  }

  const built = buildCandidates(batches, {
    now: opts.now,
    windowHours: opts.windowHours,
    arxivKeep: opts.arxivKeep
  })

  const observedAt = clock()
  const itemIds = store.items.recordCollection(built.observations, built.items, opts.now)

  const errors = stats.filter((s) => !s.ok).map((s) => `${s.name}: ${s.note}`)
  store.runs.finish(runId, {
    finishedAt: Date.now(),
    nRaw: built.nRaw,
    nKept: built.items.length,
    errorsJson: JSON.stringify(errors)
  })

  return {
    runId,
    nSources: sources.length,
    nOk: stats.filter((s) => s.ok).length,
    nRaw: built.nRaw,
    nFiltered: built.nFiltered,
    nKept: built.items.length,
    items: built.items,
    sourceStats: stats,
    elapsedMs: Date.now() - opts.now,
    observedAt,
    itemIds
  }
}

export const COLLECT_DEFAULTS = DEFAULTS
