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
import { composeBrief, type BriefItem, type BriefSourceStats } from '../app/compose-brief'
import { allSourcesFailed, localBrief } from '../app/no-change'
import { indexEntityItems } from '../app/entities'
import { briefDay, briefTitle } from '../app/brief-identity'
import { runCollect, COLLECT_DEFAULTS, type CollectProgress, type CollectResult } from '../app/run-collect'
import { filterAlreadyBriefed } from '../app/brief-selection'
import { preparePublication, type Publication } from '../app/brief-save'
import { RunCancelledError, isAbortError } from '../app/run-cancel'
import { log } from './log'
import { runStoriesAfterCollect } from './story-runner'
import { StoryRefreshFailure } from '../app/story-tracking'
import { promptTextForTopic } from '../app/prompt-profile'
import { applySelectionPolicy, resolveSelectionPolicy } from '../app/selection-policy'
import type { Store } from '../core/ports/store'
import type { SelectionPolicy, Topic } from '../core/domain/types'

export interface DailyDeps {
  /** 成稿用哪家供应商；null = 没配任何 key，简报会降级成"仅聚合" */
  compose: ComposeTarget | null
  promptText: string
}

export interface DailyOutcome extends Publication {
  /** collect：真的抓了一轮；recompose：只用库里已有素材重新成稿 */
  kind: 'collect' | 'recompose'
  collect: CollectResult
  degraded: boolean
  title: string
  /** 跨天去重丢掉的条数 */
  droppedAsBriefed: number
  /** kept 低于下限；只用于说明这期偏薄，不再改变 items */
  filterOverridden: boolean
  linkCheck: { good: number; total: number; rate: number }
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
  if (opts.signal?.aborted) throw new RunCancelledError('collect')
  log(
    'info',
    `采集完成：${collect.nOk}/${collect.nSources} 源 · ${collect.nRaw} 原始 → ${collect.nKept} 条 · ${(collect.elapsedMs / 1000).toFixed(1)}s`
  )

  // Tracking sees distinct observations. Indexing and composition use the merged articles.
  const itemIds = collect.items.map((item) => item.id)
  const batch = {
    topicId: topic.id, now, observedAt: collect.observedAt, itemIds: collect.itemIds, sourceStats: collect.sourceStats
  }
  // A failed transaction leaves its cursor untouched. A single replay skips committed watches.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      runStoriesAfterCollect(store, batch)
      break
    } catch (e) {
      log('warn', `刷新跟踪失败：${e instanceof Error ? e.message : String(e)}`)
      if (!(e instanceof StoryRefreshFailure)) break
    }
  }
  if (collect.nOk > 0) {
    try {
      indexEntityItems(store, itemIds)
    } catch (e) {
      log('warn', `实体索引失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // ── 跨天去重 ──────────────────────────────────────────
  // 去重按主题算：A 主题推过的内容，B 主题仍然该看到
  const briefed = store.items.briefedIds(now - BRIEFED_TTL_MS, topic.id)
  const filtered = filterAlreadyBriefed(collect.items, briefed)

  return finishBrief(store, deps, {
    kind: 'collect',
    topic,
    policy,
    items: applySelectionPolicy(filtered.items, policy),
    droppedAsBriefed: filtered.dropped,
    filterOverridden: filtered.overridden,
    collect,
    now,
    ...(opts.signal ? { signal: opts.signal } : {})
  })
}

/**
 * 重新成稿：不抓取，直接用库里最近 48 小时的素材再让模型写一遍。
 *
 * 素材范围刻意是"今天还没被推过的 + 今天已经推过的"：
 * 今天推过的必须允许重排（这正是用户想改的那一版），昨天推过的不能再翻出来。
 */
export async function recomposeDaily(
  store: Store,
  deps: DailyDeps,
  opts: { topicId: string; now?: number; signal?: AbortSignal }
): Promise<DailyOutcome> {
  const input = prepareRecompose(store, opts)
  log('info', `重新成稿：复用 ${input.items.length} 条素材（不重新抓取）`)
  return finishBrief(store, deps, input)
}

/** 正式重写和试跑从相同的本地窗口与选材规则开始。 */
export function prepareRecompose(
  store: Store,
  opts: { topicId: string; now?: number; signal?: AbortSignal; selectionPolicy?: Partial<SelectionPolicy> }
): FinishInput {
  const now = opts.now ?? Date.now()
  const topic = store.topics.get(opts.topicId)
  if (!topic) throw new Error(`主题不存在：${opts.topicId}`)
  const policy = resolveSelectionPolicy(opts.selectionPolicy ?? topic.selectionPolicy)

  const pool = collectReusableItems(store, topic.id, now, policy.windowHours)
  pool.items = applySelectionPolicy(pool.items, policy)
  if (pool.items.length === 0) {
    throw new Error(`最近 ${policy.windowHours} 小时没有可用素材，先跑一次「立即采集」`)
  }

  const collect: CollectResult = {
    runId: `recompose-${now}`,
    nSources: pool.sourceStats.length,
    nOk: pool.sourceStats.filter((s) => s.ok).length,
    nRaw: pool.items.length,
    nFiltered: 0,
    nKept: pool.items.length,
    items: pool.items,
    sourceStats: pool.sourceStats,
    elapsedMs: 0
  }

  return {
    kind: 'recompose',
    topic,
    policy,
    items: pool.items,
    droppedAsBriefed: 0,
    filterOverridden: false,
    collect,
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
  windowHours: number = COLLECT_DEFAULTS.windowHours
): { items: BriefItem[]; sourceStats: BriefSourceStats[] } {
  const sourceIds = new Set(store.topics.sourceIds(topicId))
  const sources = store.sources.list().filter((s) => sourceIds.has(s.id))
  const byId = new Map(sources.map((s) => [s.id, s.name]))

  const staleIds = store.items.briefedIdsBefore(now - BRIEFED_TTL_MS, briefDay(now).start, topicId)

  // One topic's duplicate may be another topic's only source.
  const reports = store.items
    .forTopicSince(topicId, now - windowHours * 3_600_000)
    .map((item) => ({ item, sourceName: byId.get(item.sourceId) ?? item.sourceId }))
  const items = dedupeAll(reports).filter((it) => !staleIds.has(it.id))

  const counts = new Map<string, number>()
  for (const it of items) counts.set(it.sourceId, (counts.get(it.sourceId) ?? 0) + 1)
  const sourceStats: BriefSourceStats[] = sources
    .filter((s) => (counts.get(s.id) ?? 0) > 0)
    .map((s) => ({ name: s.name, ok: true, n: counts.get(s.id) ?? 0, note: '' }))

  return { items, sourceStats }
}

interface FinishInput {
  kind: 'collect' | 'recompose'
  topic: Topic
  policy: ReturnType<typeof resolveSelectionPolicy>
  items: BriefItem[]
  droppedAsBriefed: number
  filterOverridden: boolean
  collect: CollectResult
  now: number
  signal?: AbortSignal
}

/** 只生成和校验，试跑到此结束。预算以实际发给供应商的值为准。 */
export async function composePrepared(store: Store, deps: DailyDeps, input: FinishInput, systemMd?: string) {
  const { topic, items, now, collect } = input
  const { sourceStats, elapsedMs } = collect
  const { date, weekday } = briefDay(now)
  const ctx = {
    now,
    windowHours: input.policy.windowHours,
    dateLabel: date,
    weekday,
    topicName: topic.name,
    policy: input.policy,
    ...(topic.editorialFocus ? { editorialFocus: topic.editorialFocus } : {}),
    sourceStats,
    elapsedMs
  }
  let out = localBrief(items, {
    ...ctx, sourceCount: collect.nSources, failedSources: collect.nSources - collect.nOk,
    droppedAsBriefed: input.droppedAsBriefed
  })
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

async function finishBrief(store: Store, deps: DailyDeps, input: FinishInput): Promise<DailyOutcome> {
  const { topic, items, now, collect, kind, droppedAsBriefed, filterOverridden } = input
  if (input.signal?.aborted) throw new RunCancelledError('compose')
  if (kind === 'collect' && !collect.nSources) {
    throw new Error('这个主题没有启用的信息源，先添加事实源再运行')
  }
  if (allSourcesFailed(collect.sourceStats)) {
    throw new Error('所有信息源采集失败，无法判断今天是否有变化')
  }

  const { date, weekday } = briefDay(now)
  const title = briefTitle(topic.name, date, weekday)
  const run = { kind, collect, droppedAsBriefed, filterOverridden, title }
  const plan = preparePublication(store, kind, {
    topicId: topic.id, date, now, items, droppedAsBriefed, filterOverridden,
    sourceCount: kind === 'recompose' ? store.topics.sourceIds(topic.id).length : collect.nSources,
    failedSources: collect.nSources - collect.nOk
  })
  if (plan.kept) {
    log('info', `未写入简报：${plan.kept.notice}`)
    return { ...run, ...plan.kept, degraded: false, linkCheck: { good: 0, total: 0, rate: 0 } }
  }

  const { out } = await composePrepared(store, deps, input)
  if (input.signal?.aborted) throw new RunCancelledError('compose')
  const publication = plan.publish(out)
  const { good, total, rate } = out.linkCheck
  log(
    'info',
    `简报生成：${out.rejection ?? out.model} · ${out.markdown.length} 字符 · 链接校验 ${good}/${total}` +
      (out.issues.length > 0 ? ` · 结构问题：${out.issues.join('；')}` : '')
  )
  if (!publication.save.write) log('warn', `未写入简报：${publication.notice}`)
  return { ...run, ...publication, degraded: out.degraded, linkCheck: { good, total, rate } }
}
