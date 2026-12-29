/** Publish an edition, its evidence and its citation marks atomically. */
import { briefRevision } from './brief-revision'
import { isDeepStrictEqual } from 'node:util'
import type { Brief, BriefKind } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { reuseNotice, type BriefCoverage, type BriefItem, type BriefOutcome } from './compose-brief'
import { briefKind, buildBriefTrace, parseBriefTrace } from './brief-trace'
import { coverageWarning, shortLabel, shouldSkipBrief, type BriefStatus } from './no-change'

export type SaveReason =
  | 'first' // 当天第一次
  | 'replaced' // 覆盖了旧版（新版不差）
  | 'kept-existing' // 拒绝写入，保留旧版
  | 'upgraded' // 用更完整的简报替换了当天的旧版

export interface SaveDecision {
  write: boolean
  reason: SaveReason
  /** 给人看的说明，会进日志/通知 */
  detail: string
}

const NO_NEW_CANDIDATES = '本次采集没有可新增的简报条目'

function keep(reason: string): SaveDecision {
  return { write: false, reason: 'kept-existing', detail: reason + '，已保留当天已有的简报' }
}

function hasContent(kind: BriefKind): boolean {
  return kind === 'short' || kind === 'aggregate' || kind === 'model'
}

/** 增量采集已在成稿前分流。这里仅判断首稿、失败重试和用户主动重写。 */
export function decideSave(existing: BriefKind | undefined, draft: Pick<BriefOutcome, 'kind' | 'rejection'>): SaveDecision {
  if (!existing) return { write: true, reason: 'first', detail: '当天第一份简报' }

  const { kind } = draft
  if (kind === 'preview') return keep(draft.rejection ?? '成稿校验失败')
  if (kind === 'incomplete') return keep('未能确认新增内容')
  if (kind === 'no-change' && hasContent(existing)) return keep(NO_NEW_CANDIDATES)
  if (existing === 'model' && kind !== 'model') return keep('本次只生成了本地稿')

  if (kind !== existing && (!hasContent(existing) || kind === 'model' || existing === 'short')) {
    return { write: true, reason: 'upgraded', detail: '已更新为更完整的简报' }
  }
  return { write: true, reason: 'replaced', detail: '覆盖同一天的旧版本' }
}

type PublicationInput = BriefCoverage & {
  topicId: string
  date: string
  now: number
  items: BriefItem[]
  droppedAsBriefed: number
  filterOverridden: boolean
}

export interface Publication extends BriefStatus {
  /** Retention details without the collection status, including any unbriefed titles. */
  retainedReason?: string
  /** Present only when this run wrote an edition, including a local preview. */
  briefKind?: BriefKind
  save: SaveDecision
  markedBriefed: number
  /** 只有这份内容可以发送。不能事后重读最新简报，那可能是另一轮的结果。 */
  delivery?: { date: string; markdown: string; revision: string }
}

function existingKind(store: Store, brief?: Brief): BriefKind | undefined {
  if (!brief) return undefined
  const trace = parseBriefTrace(brief.irJson)
  const kind = briefKind(brief, trace)
  // Older previews and published aggregates share a model label. Only publications marked citations.
  if (kind === 'aggregate' && !trace?.kind && trace?.cited.length) {
    const published = store.items.briefedIds(brief.createdAt, brief.topicId)
    if (!trace.cited.some((entry) => published.has(entry.itemId))) return 'preview'
  }
  return kind
}

/** Skip incremental drafts that cannot replace today's edition. Never hold a transaction across model work. */
export function preparePublication(store: Store, input: PublicationInput) {
  const read = () => store.briefs.byDate(input.date, input.topicId)
  const baseline = read()
  const existing = existingKind(store, baseline)
  if ('sourceCount' in input && existing && hasContent(existing)) {
    const { items } = input
    const n = items.length
    const reason = n ? `新增 ${n} 条，可重新成稿` : input.failedSources ? '未能确认新增内容' : NO_NEW_CANDIDATES
    const titles = shouldSkipBrief(items) ? items.map((i) => `${i.title}（${i.sourceName}）`) : []
    return { kept: retained(input, keep(reason), titles) }
  }
  function publish(draft: BriefOutcome): Publication {
    return store.transaction(() => {
      if (!store.topics.get(input.topicId)) throw new Error('成稿期间主题已删除，未保存简报')
      // A second process may have committed another draft, even with the same timestamp.
      if (!isDeepStrictEqual(read(), baseline)) return retained(input, keep('成稿期间简报已更新'))
      return publishBrief(store, input, draft, decideSave(existing, draft))
    })
  }
  return { publish }
}

function coverageNotice(input: PublicationInput) {
  return 'sourceCount' in input
    ? coverageWarning(input.failedSources, input.sourceCount)
    : reuseNotice(input.reusedSources, input.items.length)
}

function retained(input: PublicationInput, save: SaveDecision, titles: string[] = []): Publication {
  const retainedReason = [save.detail, ...titles].join(' · ')
  const notice = [coverageNotice(input), retainedReason].filter(Boolean).join(' · ')
  return { save, noChange: false, markedBriefed: 0, retainedReason, notice }
}

function publishBrief(store: Store, input: PublicationInput, draft: BriefOutcome, save: SaveDecision): Publication {
  if (!save.write) return retained(input, save)
  const { topicId, date, now, items, ...counts } = input
  const short = draft.kind === 'short'
  const noChange = draft.kind === 'no-change'
  const notice = [
    coverageNotice(input),
    short && 'sourceCount' in input ? shortLabel(items.length) : '',
    draft.rejection ? draft.rejection + '，仅供本地预览，未发送。' : ''
  ].filter(Boolean).join(' · ')
  const status = { noChange, ...(notice ? { notice } : {}) }
  const trace = buildBriefTrace(items, draft.citedIds, store.sources.list(), {
    ...counts, kind: draft.kind, candidates: items.length, ...status,
    ...(draft.attempt ? { attempt: draft.attempt } : {})
  })
  const preview = draft.kind === 'preview'
  const marked = preview ? [] : draft.citedIds
  const brief: Brief = {
    id: `${date}-${topicId}`,
    date, topicId,
    markdown: draft.markdown,
    irJson: JSON.stringify(trace),
    model: draft.model,
    tokensIn: draft.usage.input,
    tokensOut: draft.usage.output,
    linkCheck: short || !items.length ? '' : `${draft.linkCheck.good}/${draft.linkCheck.total}`,
    createdAt: now
  }
  store.briefs.save(brief)
  if (marked.length) store.items.markBriefed(marked, now, topicId)
  return {
    save, ...status, briefKind: draft.kind, markedBriefed: marked.length,
    ...(preview ? {} : { delivery: { date, markdown: draft.markdown, revision: briefRevision(brief) } })
  }
}
