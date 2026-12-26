/**
 * 「每日一次」的完整流程：采集 → 过滤已推送 → 生成 → 受控落库 → 标记已推送。
 *
 * 依赖通过参数注入（apiKey / promptText），不直接 import electron——
 * 这样端到端脚本可以在普通 Node 里跑完整流程，包括"连跑两天"验证跨天去重。
 *
 * 两条保护性规则都在这里落地：
 *  - 跨天去重（brief-selection）：此前推过的不再推；新增 1–2 条时生成本地简讯
 *  - 覆盖保护（brief-save）：已有正文只接受主动重写，拒稿预览可重试
 *
 * 另外提供 `recomposeDaily`：不重新抓取，只用库里已有的素材重新成稿。
 * 它和 runDaily 共用 `finishBrief`——"怎么成稿、怎么落库、怎么标记已推送"
 * 只能有一份实现，否则重跑出来的简报和正常跑出来的会慢慢对不上。
 */
import { fetchSource } from '../adapters/sources'
import { dedupeAll } from '../core/pipeline/dedupe'
import { createChatComposer, createNoopComposer } from '../adapters/llm/chat-composer'
import { createProviderInstance, type ComposeTarget } from './providers'
import { composeBrief, coverageOf, type BriefItem, type BriefSources } from '../app/compose-brief'
import { allSourcesFailed, localBrief } from '../app/no-change'
import { briefDay, briefTitle } from '../app/brief-identity'
import { runCollect, COLLECT_DEFAULTS, type CollectProgress, type CollectResult } from '../app/run-collect'
import { filterAlreadyBriefed } from '../app/brief-selection'
import { preparePublication, type Publication } from '../app/brief-save'
import { RunCancelledError, isAbortError } from '../app/run-cancel'
import { refreshStories, StoryRefreshFailure, type StoryBatch } from '../app/story-tracking'
import { promptTextForTopic } from '../app/prompt-profile'
import { applySelectionPolicy, resolveSelectionPolicy } from '../app/selection-policy'
import type { Store } from '../core/ports/store'
import type { SelectionPolicy, Topic } from '../core/domain/types'

export interface DailyDeps {
  /** The CLI refreshes the same watches without desktop notifications or file logs. */
  refreshWatches?: (store: Store, batch: StoryBatch) => void
  log?: typeof import('./log').log
  /** Synchronous scheduler writes must commit with the published brief. */
  onPublished?: (publication: Publication) => void
  /** Observations are committed independently of subsequent publication. */
  onSourcesUpdated?: () => void
  /** 成稿用哪家供应商；null = 没配任何 key，简报会降级成"仅聚合" */
  compose: ComposeTarget | null
  promptText: string
}

interface EditionOutcome extends Publication {
  date: string
  degraded: boolean
  title: string
  /** 跨天去重丢掉的条数 */
  droppedAsBriefed: number
  /** kept 低于下限；只用于说明这期偏薄，不再改变 items */
  filterOverridden: boolean
  linkCheck: { good: number; total: number; rate: number }
}

export interface DailyOutcome extends EditionOutcome {
  kind: 'collect'
  collect: CollectResult
}

export interface RecomposeOutcome extends EditionOutcome {
  kind: 'recompose'
  reuse: ReturnType<typeof collectReusableItems>
}

/** 已推送记录保留 90 天，与 Python 原型的口径一致 */
const BRIEFED_TTL_MS = 90 * 86_400_000

export interface RunOptions {
  /** 主题：决定采哪些源、和谁比"昨天"、条目推给谁 */
  topicId: string
  now?: number
  signal?: AbortSignal
  /** 逐源进度；只有采集阶段有，成稿阶段没有 */
  onProgress?: (p: CollectProgress) => void
}

export async function runDaily(store: Store, deps: DailyDeps, opts: RunOptions): Promise<DailyOutcome> {
  const now = opts.now ?? Date.now()
  const topic = store.topics.get(opts.topicId)
  if (!topic) throw new Error(`主题不存在：${opts.topicId}`)
  const policy = resolveSelectionPolicy(topic.selectionPolicy)
  const sourceIds = store.topics.sourceIds(topic.id)
  const collect = await runCollect(
    { store, fetchSource, clock: opts.now === undefined ? Date.now : () => now },
    {
      now,
      sourceIds,
      ...COLLECT_DEFAULTS,
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
      windowHours: policy.windowHours
    }
  )
  deps.onSourcesUpdated?.()
  if (opts.signal?.aborted) throw new RunCancelledError('collect')
  deps.log?.(
    'info',
    `采集完成：${collect.nOk}/${collect.nSources} 源 · ${collect.nRaw} 原始 → ${collect.nKept} 条 · ${(collect.elapsedMs / 1000).toFixed(1)}s`
  )

  // Tracking sees distinct observations, even when composition merges articles.
  const batch = {
    topicId: topic.id, now, observedAt: collect.observedAt, itemIds: collect.itemIds, sourceStats: collect.sourceStats
  }
  const refresh = deps.refreshWatches ?? refreshStories
  // A failed transaction leaves its cursor untouched. A single replay skips committed watches.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      refresh(store, batch)
      break
    } catch (e) {
      deps.log?.('warn', `刷新跟踪失败：${e instanceof Error ? e.message : String(e)}`)
      if (!(e instanceof StoryRefreshFailure)) break
    }
  }

  if (!collect.nSources) throw new Error('这个主题没有启用的信息源，先添加事实源再运行')
  if (allSourcesFailed(collect.sourceStats)) throw new Error('所有信息源采集失败，无法判断今天是否有变化')

  // ── 跨天去重 ──────────────────────────────────────────
  // 去重按主题算：A 主题推过的内容，B 主题仍然该看到
  const briefed = store.items.briefedIds(now - BRIEFED_TTL_MS, topic.id)
  const filtered = filterAlreadyBriefed(collect.items, briefed)

  const edition = await finishBrief(store, deps, {
    topic,
    policy,
    materials: {
      items: applySelectionPolicy(filtered.items, policy),
      sourceStats: collect.sourceStats,
      elapsedMs: collect.elapsedMs
    },
    droppedAsBriefed: filtered.dropped,
    filterOverridden: filtered.overridden,
    now,
    ...(opts.signal ? { signal: opts.signal } : {})
  })
  return { kind: 'collect', collect, ...edition }
}

/** Reuse today’s eligible material without recording a collection or advancing watches. */
export async function recomposeDaily(
  store: Store,
  deps: DailyDeps,
  opts: { topicId: string; now?: number; signal?: AbortSignal }
): Promise<RecomposeOutcome> {
  const input = prepareRecompose(store, opts)
  deps.log?.('info', `重新成稿：复用 ${input.materials.items.length} 条素材（不重新抓取）`)
  const edition = await finishBrief(store, deps, input)
  return { kind: 'recompose', reuse: input.materials, ...edition }
}

/** 正式重写和试跑从相同的本地窗口与选材规则开始。 */
export function prepareRecompose(
  store: Store,
  opts: { topicId: string; now?: number; signal?: AbortSignal; selectionPolicy?: Partial<SelectionPolicy> }
) {
  const now = opts.now ?? Date.now()
  const topic = store.topics.get(opts.topicId)
  if (!topic) throw new Error(`主题不存在：${opts.topicId}`)
  const policy = resolveSelectionPolicy(opts.selectionPolicy ?? topic.selectionPolicy)

  return {
    materials: collectReusableItems(store, topic.id, now, policy),
    topic,
    policy,
    droppedAsBriefed: 0,
    filterOverridden: false,
    now,
    ...(opts.signal ? { signal: opts.signal } : {})
  }
}

/**
 * 可复用素材：该主题源在窗口内抓到的条目，且不是"今天之前就推过"的。
 *
 * 为什么用"今天 0 点"而不是"上次运行时间"：重新成稿发生在当天，
 * 当天推过的条目必须能重新参与；而昨天的条目即使今天又抓到一次，
 * 也不该被当成新素材重新成稿（那正是跨天去重要避免的）。
 */
export function collectReusableItems(
  store: Store,
  topicId: string,
  now: number,
  policy = resolveSelectionPolicy(store.topics.get(topicId)?.selectionPolicy)
) {
  const byId = new Map(store.sources.list().map((s) => [s.id, s.name]))

  const staleIds = store.items.briefedIdsBefore(now - BRIEFED_TTL_MS, briefDay(now).start, topicId)

  // One topic's duplicate may be another topic's only source.
  const reports = store.items
    .forTopicSince(topicId, now - policy.windowHours * 3_600_000)
    .map((item) => ({ item, sourceName: byId.get(item.sourceId) ?? item.sourceId }))
  const items = applySelectionPolicy(dedupeAll(reports).filter((it) => !staleIds.has(it.id)), policy)

  const counts = new Map<string, number>()
  for (const it of items) counts.set(it.sourceId, (counts.get(it.sourceId) ?? 0) + 1)
  const contributors = Array.from(counts, ([id, n]) => ({ name: byId.get(id) ?? id, n }))

  return { items, contributors }
}

interface FinishInput {
  topic: Topic
  policy: SelectionPolicy
  materials: BriefSources & { items: BriefItem[] }
  droppedAsBriefed: number
  filterOverridden: boolean
  now: number
  signal?: AbortSignal
}

/** 只生成和校验，试跑到此结束。预算以实际发给供应商的值为准。 */
export async function composePrepared(store: Store, deps: DailyDeps, input: FinishInput, systemMd?: string) {
  const { topic, now } = input
  const { items, ...sources } = input.materials
  const { date, weekday } = briefDay(now)
  const ctx = {
    now,
    windowHours: input.policy.windowHours,
    dateLabel: date,
    weekday,
    topicName: topic.name,
    policy: input.policy,
    ...(topic.editorialFocus ? { editorialFocus: topic.editorialFocus } : {}),
    ...sources
  }
  let out = localBrief(items, { ...ctx, droppedAsBriefed: input.droppedAsBriefed })
  let maxTokens = 0
  if (!out) {
    const target = deps.compose
    const provider = target ? createProviderInstance(target.provider, target.key) : null
    if (provider) maxTokens = 32_000
    const composer =
      target && provider
        ? createChatComposer({
            provider,
            model: target.model,
            systemPrompt: systemMd ?? promptTextForTopic(store, topic, deps.promptText),
            maxTokens
          })
        : createNoopComposer()

    try {
      out = await composeBrief(composer, items, ctx, input.signal)
    } catch (e) {
      if (isAbortError(e)) throw new RunCancelledError('compose')
      throw e
    }
    if (input.signal?.aborted) throw new RunCancelledError('compose')
  }

  return { out, maxTokens }
}

async function finishBrief(store: Store, deps: DailyDeps, input: FinishInput): Promise<EditionOutcome> {
  const { topic, materials, now, droppedAsBriefed, filterOverridden } = input
  if (input.signal?.aborted) throw new RunCancelledError('compose')

  const { date, weekday } = briefDay(now)
  const title = briefTitle(topic.name, date, weekday)
  const run = { date, droppedAsBriefed, filterOverridden, title }
  const plan = preparePublication(store, {
    topicId: topic.id, date, now, items: materials.items, droppedAsBriefed, filterOverridden,
    ...coverageOf(materials)
  })
  if (plan.kept) {
    deps.log?.('info', `未写入简报：${plan.kept.notice}`)
    return { ...run, ...plan.kept, degraded: false, linkCheck: { good: 0, total: 0, rate: 0 } }
  }

  const { out } = await composePrepared(store, deps, input)
  if (input.signal?.aborted) throw new RunCancelledError('compose')
  const publication = store.transaction(() => {
    const saved = plan.publish(out)
    deps.onPublished?.(saved)
    return saved
  })
  const { good, total, rate } = out.linkCheck
  deps.log?.(
    'info',
    `简报生成：${out.rejection ?? out.model} · ${out.markdown.length} 字符 · 链接校验 ${good}/${total}` +
      (out.issues.length > 0 ? ` · 结构问题：${out.issues.join('；')}` : '')
  )
  if (!publication.save.write) deps.log?.('warn', `未写入简报：${publication.notice}`)
  return { ...run, ...publication, degraded: out.degraded, linkCheck: { good, total, rate } }
}
