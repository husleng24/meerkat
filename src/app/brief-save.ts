/** 同一主题每天只保留一份简报。保存正文、来源证据和已推送标记必须同时成功。 */
import type { BriefKind } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import type { BriefItem, BriefOutcome } from './compose-brief'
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
  if (kind === 'no-change' && hasContent(existing)) return keep('本次无变化')
  if (existing === 'model' && kind !== 'model') return keep('本次只生成了本地稿')

  if (kind !== existing && (!hasContent(existing) || kind === 'model' || existing === 'short')) {
    return { write: true, reason: 'upgraded', detail: '已更新为更完整的简报' }
  }
  return { write: true, reason: 'replaced', detail: '覆盖同一天的旧版本' }
}

interface PublicationInput {
  topicId: string
  date: string
  now: number
  items: BriefItem[]
  sourceCount: number
  failedSources: number
  droppedAsBriefed: number
  filterOverridden: boolean
}

export interface Publication extends BriefStatus {
  save: SaveDecision
  markedBriefed: number
  /** 只有这份内容可以发送。不能事后重读最新简报，那可能是另一轮的结果。 */
  delivery?: { date: string; markdown: string }
}

function existingKind(store: Store, { date, topicId }: PublicationInput): BriefKind | undefined {
  const brief = store.briefs.byDate(date, topicId)
  if (!brief) return undefined
  const trace = parseBriefTrace(brief.irJson)
  const kind = briefKind(brief, trace)
  // 旧版把拒稿预览也记为 none，但只有正式发布才会在同一事务里标记引用。
  if (kind === 'aggregate' && !trace?.kind && trace?.cited.length) {
    const published = store.items.briefedIds(brief.createdAt, topicId)
    if (!trace.cited.some((entry) => published.has(entry.itemId))) return 'preview'
  }
  return kind
}

/** 已发布的正文不参与增量选材，增量也不能取代它。提前返回，避免无效的模型调用。 */
export function preparePublication(store: Store, mode: 'collect' | 'recompose', input: PublicationInput) {
  const existing = existingKind(store, input)
  if (mode === 'collect' && existing && hasContent(existing)) {
    const { items } = input
    const n = items.length
    const reason = n ? `新增 ${n} 条，可重新成稿` : input.failedSources ? '未能确认新增内容' : '本次无变化'
    const titles = shouldSkipBrief(items) ? items.map((i) => `${i.title}（${i.sourceName}）`) : []
    return { kept: retained(input, keep(reason), titles) }
  }
  return { publish: (draft: BriefOutcome) => publishBrief(store, input, draft, decideSave(existing, draft)) }
}

function retained(input: PublicationInput, save: SaveDecision, titles: string[] = []): Publication {
  const coverage = coverageWarning(input.failedSources, input.sourceCount)
  const notice = [coverage, save.detail, ...titles].filter(Boolean).join(' · ')
  return { save, noChange: false, markedBriefed: 0, notice }
}

function publishBrief(store: Store, input: PublicationInput, draft: BriefOutcome, save: SaveDecision): Publication {
  if (!save.write) return retained(input, save)
  const { topicId, date, now, items, ...counts } = input
  const coverage = coverageWarning(counts.failedSources, counts.sourceCount)
  const short = draft.kind === 'short'
  const noChange = draft.kind === 'no-change'
  const notice = [
    coverage,
    short ? shortLabel(items.length) : '',
    draft.rejection ? draft.rejection + '，仅在本地展示原始素材，未发送。' : ''
  ].filter(Boolean).join(' · ')
  const status = { noChange, ...(notice ? { notice } : {}) }
  const trace = buildBriefTrace(items, draft.citedIds, store.sources.list(), {
    ...counts, kind: draft.kind, candidates: items.length, ...status
  })
  const preview = draft.kind === 'preview'
  const marked = preview ? [] : draft.citedIds
  store.transaction(() => {
    store.briefs.save({
      id: `${date}-${topicId}`,
      date, topicId,
      markdown: draft.markdown,
      irJson: JSON.stringify(trace),
      model: draft.model,
      tokensIn: draft.usage.input,
      tokensOut: draft.usage.output,
      linkCheck: short || !items.length ? '' : `${draft.linkCheck.good}/${draft.linkCheck.total}`,
      createdAt: now
    })
    if (marked.length) store.items.markBriefed(marked, now, topicId)
  })
  return {
    save, ...status, markedBriefed: marked.length,
    ...(preview ? {} : { delivery: { date, markdown: draft.markdown } })
  }
}
