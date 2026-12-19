/** Manual, scheduled and scripted collection share a single ingestion path. */
import type { Source } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import type { FetchContext, FetchResult } from '../core/ports/fetcher'
import { buildCandidates, type SourceBatch } from '../core/pipeline/run'
import type { DedupedItem } from '../core/pipeline/dedupe'
import type { BriefSourceStats } from './compose-brief'
import { RunCancelledError } from './run-cancel'
import { reconcileReleaseHistory } from './release-history'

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

export const COLLECT_DEFAULTS = { windowHours: 48, arxivKeep: 6, concurrency: 6 } as const

// Health and presentation fields can change independently of the request.
function currentSource(store: Store, requested: Source): Source | undefined {
  const current = store.sources.get(requested.id)
  if (!current) return
  const fields = ['createdAt', 'enabled', 'kind', 'url', 'channelId', 'parser', 'windowHours', 'insecure', 'alwaysKeep'] as const
  return fields.every(key => current[key] === requested[key]) ? current : undefined
}

async function fetchReport(deps: CollectDeps, source: Source, ctx: FetchContext): Promise<FetchResult> {
  try {
    return await deps.fetchSource(source, { ...ctx, windowHours: source.windowHours ?? ctx.windowHours })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), ms: 0 }
  }
}

// Called inside the transaction publishing a probe or an entire collection.
function recordFetch(store: Store, requested: Source, result: FetchResult): { source: Source; result: FetchResult } {
  const source = currentSource(store, requested)
  if (!source) {
    return { source: requested, result: { ok: false, error: '来源配置已变更，本次结果未采用', ms: result.ms } }
  }
  if (result.ok) store.sources.recordSuccess(source.id, result.items.length, result.ms)
  else store.sources.recordFailure(source.id, result.error)
  return { source, result }
}

/** Return only a probe result whose source still matches when health is committed. */
export async function probeSource(deps: CollectDeps, source: Source, now: number): Promise<FetchResult> {
  const result = await fetchReport(deps, source, { now, windowHours: COLLECT_DEFAULTS.windowHours })
  return deps.store.transaction(() => recordFetch(deps.store, source, result).result)
}

export async function runCollect(deps: CollectDeps, opts: CollectOptions): Promise<CollectResult & { observedAt: number; itemIds: string[] }> {
  const { store, clock = Date.now } = deps
  const started = opts.now
  const allowed = opts.sourceIds ? new Set(opts.sourceIds) : null
  const sources = store.sources.list().filter((s) => s.enabled && (allowed === null || allowed.has(s.id)))
  const runId = `run-${opts.now}`

  store.runs.start({ id: runId, startedAt: started, nSources: sources.length, nRaw: 0, nKept: 0 })

  const responses: Array<{ source: Source; result: FetchResult; observedAt: number }> = []
  let cursor = 0

  const worker = async (): Promise<void> => {
    for (;;) {
      if (opts.signal?.aborted) return
      const i = cursor++
      if (i >= sources.length) return
      const source = sources[i]!
      const result = await fetchReport(deps, source, {
        now: opts.now, windowHours: opts.windowHours, ...(opts.signal ? { signal: opts.signal } : {})
      })
      if (opts.signal?.aborted) return
      responses.push({ source, result, observedAt: clock() })
      if (opts.onProgress) {
        const current = currentSource(store, source)
        opts.onProgress({
          done: responses.length, total: sources.length, name: current?.name ?? source.name,
          ok: !!current && result.ok, n: current && result.ok ? result.items.length : 0
        })
      }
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

  // A source can change while the other workers finish. Publish health and evidence together.
  return store.transaction(() => {
    const batches: SourceBatch[] = []
    const stats: BriefSourceStats[] = []
    for (const response of responses) {
      const { source, result } = recordFetch(store, response.source, response.result)
      if (result.ok) batches.push({ source, items: result.items, observedAt: response.observedAt })
      stats.push({
        sourceId: source.id, name: source.name, ok: result.ok,
        n: result.ok ? result.items.length : 0, note: result.ok ? '' : result.error.slice(0, 80)
      })
    }

    const candidates = buildCandidates(batches, {
      now: opts.now,
      windowHours: opts.windowHours,
      arxivKeep: opts.arxivKeep
    })

    const built = reconcileReleaseHistory(store.items, candidates)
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
  })
}
