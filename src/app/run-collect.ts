/** Manual, scheduled and scripted collection share a single ingestion path. */
import type { CollectionCoverage, Source, Topic } from '../core/domain/types'
import { latestCollectionKey } from '../core/domain/schedule'
import type { Store } from '../core/ports/store'
import type { FetchContext, FetchResult } from '../core/ports/fetcher'
import { buildCandidates, type SourceBatch } from '../core/pipeline/run'
import type { DedupedItem } from '../core/pipeline/dedupe'
import type { BriefSourceStats } from './compose-brief'
import { RunCancelledError } from './run-cancel'
import { reconcileReleaseHistory } from './release-history'
import { assessFetch } from './source-health'
import { releaseRequest } from './product-check'
import { productForSource, type ProductId } from '../core/domain/product'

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

export type CollectOptions = {
  now: number
  /** Aborting stops scheduling and discards partial results. */
  signal?: AbortSignal
  windowHours: number
  arxivKeep: number
  concurrency: number
  onProgress?: (p: CollectProgress) => void
} & (
  /** Resolve current subscriptions once, at the start of the batch. */
  | { topic: Topic; sourceIds?: never }
  /** Unscoped collections do not attest to any topic's coverage. Omit IDs to fetch all enabled sources. */
  | { topic?: never; sourceIds?: string[] }
)

/** Only committed, topic-scoped batches can attest to coverage. */
export function latestCollection(store: Store, topicId: string): CollectionCoverage | undefined {
  const saved = store.settings.get<CollectionCoverage>(latestCollectionKey(topicId))
  if (!saved) return
  const { startedAt, finishedAt, sourceCount, failedSources } = saved
  if (![startedAt, finishedAt, sourceCount, failedSources].every(Number.isSafeInteger) ||
      startedAt < 0 || finishedAt < startedAt || sourceCount < 1 || failedSources < 0 || failedSources > sourceCount) return
  return { startedAt, finishedAt, sourceCount, failedSources }
}

function recordTopicCoverage(store: Store, topic: Topic, coverage: CollectionCoverage) {
  if (store.topics.get(topic.id)?.createdAt !== topic.createdAt) return
  const previous = latestCollection(store, topic.id)
  if (previous && previous.startedAt >= coverage.startedAt) return
  store.settings.set(latestCollectionKey(topic.id), coverage)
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

interface SourceResponse {
  source: Source
  result: FetchResult
  observedAt: number
  /** Only a buffered response can be overtaken by a newer health check before commit. */
  atReceipt?: Source
}

// Called inside the transaction publishing a probe or an entire collection.
function recordFetch(store: Store, report: SourceResponse): { source: Source; result: FetchResult } {
  const { result: response, observedAt, atReceipt } = report
  const source = currentSource(store, report.source)
  if (!source) {
    return { source: report.source, result: { ok: false, error: '来源配置已变更，本次结果未采用', ms: response.ms } }
  }
  const result = assessFetch(atReceipt ?? source, response)
  if (atReceipt && (source.lastOkAt !== atReceipt.lastOkAt || source.failStreak !== atReceipt.failStreak)) {
    return { source, result }
  }
  if (result.ok) store.sources.recordSuccess(source.id, result.parsedCount ?? result.items.length, result.ms, observedAt)
  else store.sources.recordFailure(source.id, result.error, response.ok ? 'empty' : undefined)
  return { source, result }
}

/** Return only a probe result whose source still matches when health is committed. */
export async function probeSource(deps: CollectDeps, source: Source, now: number): Promise<FetchResult> {
  const result = await fetchReport(deps, source, { now, windowHours: COLLECT_DEFAULTS.windowHours })
  const observedAt = deps.clock?.() ?? Date.now()
  return deps.store.transaction(() => recordFetch(deps.store, { source, result, observedAt }).result)
}

export async function runCollect(deps: CollectDeps, opts: CollectOptions): Promise<CollectResult & {
  observedAt: number
  itemIds: string[]
  releaseScanCommitted: boolean
}> {
  const { store, clock = Date.now } = deps
  const started = opts.now
  const { topic } = opts
  const sourceIds = topic ? store.topics.sourceIds(topic.id) : opts.sourceIds
  const allowed = sourceIds ? new Set(sourceIds) : null
  const sources = store.sources.list().filter((s) => s.enabled && (allowed === null || allowed.has(s.id)))
  const runId = `run-${opts.now}`

  store.runs.start({ id: runId, startedAt: started, nSources: sources.length, nRaw: 0, nKept: 0 })

  const responses: SourceResponse[] = []
  const scans = new Map<ProductId, Promise<FetchResult>>()
  let cursor = 0

  // Legacy imports can point several local subscriptions at the same repository.
  // Fetch the widest brief window once. Each source retains its own filter and health.
  function collectSource(source: Source) {
    const context = { now: opts.now, windowHours: opts.windowHours, signal: opts.signal }
    const productId = productForSource(source)
    if (!productId) return fetchReport(deps, source, context)
    const pending = scans.get(productId)
    if (pending) return pending
    const aliases = sources.filter(s => productForSource(s) === productId)
    const releaseScan = releaseRequest(store, productId, aliases)
    if (!releaseScan) return fetchReport(deps, source, context)
    const windowHours = Math.max(...aliases.map(s => s.windowHours ?? opts.windowHours))
    const request = fetchReport(deps, { ...source, windowHours }, { ...context, releaseScan })
    scans.set(productId, request)
    return request
  }

  const worker = async (): Promise<void> => {
    for (;;) {
      if (opts.signal?.aborted) return
      const i = cursor++
      if (i >= sources.length) return
      const source = sources[i]!
      const result = await collectSource(source)
      if (opts.signal?.aborted) return
      const current = currentSource(store, source)
      responses.push({ source, result, observedAt: clock(), ...(current ? { atReceipt: current } : {}) })
      if (opts.onProgress) {
        opts.onProgress({
          done: responses.length, total: sources.length, name: current?.name ?? source.name,
          ok: !!current && assessFetch(current, result).ok, n: current && result.ok ? result.items.length : 0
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
    let releaseScanCommitted = false
    for (const response of responses) {
      const { source, result } = recordFetch(store, response)
      if (result.ok) {
        const product = result.releaseScan && productForSource(source)
        if (product && result.releaseScan) {
          const accepted = store.stories.recordReleases(product, result.releaseScan, started, response.observedAt)
          if (accepted) releaseScanCommitted = true
        }
        batches.push({ source, items: result.items, observedAt: response.observedAt })
      }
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
    const itemIds = store.items.recordCollection(built.observations, built.items, opts.now)

    const errors = stats.filter((s) => !s.ok).map((s) => `${s.name}: ${s.note}`)
    const observedAt = clock()
    store.runs.finish(runId, {
      finishedAt: observedAt,
      nRaw: built.nRaw,
      nKept: built.items.length,
      errorsJson: JSON.stringify(errors)
    })
    if (topic && sources.length && stats.length === sources.length) {
      recordTopicCoverage(store, topic, {
        startedAt: started, finishedAt: observedAt, sourceCount: sources.length, failedSources: errors.length
      })
    }

    return {
      runId,
      nSources: sources.length,
      nOk: stats.length - errors.length,
      nRaw: built.nRaw,
      nFiltered: built.nFiltered,
      nKept: built.items.length,
      items: built.items,
      sourceStats: stats,
      elapsedMs: Date.now() - opts.now,
      observedAt,
      releaseScanCommitted,
      itemIds
    }
  })
}
