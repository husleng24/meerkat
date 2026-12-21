/** Model use, source coverage and the number of new entries are independent. */
import { briefTitle } from './brief-identity'
import { coverageOf, renderAggregationBrief, type BriefItem, type BriefOutcome, type ComposeBriefContext } from './compose-brief'

export interface BriefStatus {
  noChange: boolean
  notice?: string
}

export const NO_CHANGE_MIN_ITEMS = 3
export const EMPTY_BRIEF_HEADING = '本期简报没有新条目'
export const INCOMPLETE_BRIEF_HEADING = '覆盖不全，暂时无法确认是否有新条目'

export function coverageWarning(failedSources: number, sourceCount: number): string {
  return failedSources ? `覆盖不全，共 ${sourceCount} 个源，${failedSources} 个信息源抓取失败` : ''
}

export interface NoChangeContext {
  topicName: string
  dateLabel: string
  weekday: string
  windowHours: number
  sourceCount: number
  /** Sources reporting a fetch failure during this collection. */
  failedSources: number
  droppedAsBriefed: number
}

/** A complete outage must surface as a failure, not an empty edition. */
export function allSourcesFailed(sourceStats: Array<{ ok: boolean }>): boolean {
  return sourceStats.length > 0 && sourceStats.every((s) => !s.ok)
}

/** This threshold only controls model invocation. */
export function shouldSkipBrief(items: { length: number }): boolean {
  return items.length < NO_CHANGE_MIN_ITEMS
}

export function shortLabel(count: number): string {
  return `简讯 · 新增 ${count} 条`
}

/** Undefined means that the caller should compose a full edition. */
export function localBrief(
  items: BriefItem[],
  ctx: ComposeBriefContext & { droppedAsBriefed: number }
): BriefOutcome | undefined {
  if (!shouldSkipBrief(items)) return undefined
  const local = {
    citedIds: items.map((item) => item.id),
    degraded: false,
    linkCheck: { good: 0, total: 0, rate: 0, bad: [], passed: false },
    usage: { input: 0, output: 0 },
    nItems: items.length,
    issues: []
  }
  if (items.length) {
    const label = 'contributors' in ctx ? '简讯' : shortLabel(items.length)
    return { ...local, kind: 'short', model: 'short', markdown: renderAggregationBrief(items, ctx, label) }
  }

  const coverage = coverageOf(ctx)
  if ('reusedSources' in coverage) {
    throw new Error(`最近 ${ctx.windowHours} 小时没有可用素材，先跑一次「立即采集」`)
  }
  const kind = coverage.failedSources ? 'incomplete' : 'no-change'
  return { ...local, kind, model: kind, markdown: renderNoChangeBrief({ ...ctx, ...coverage }) }
}

/** Candidate counts describe this edition only. Tracked changes are recorded separately. */
export function renderNoChangeBrief(ctx: NoChangeContext): string {
  const failure = coverageWarning(ctx.failedSources, ctx.sourceCount)
  return [
    `# ${briefTitle(ctx.topicName, ctx.dateLabel, ctx.weekday)}`,
    `> 覆盖最近 ${ctx.windowHours} 小时 · ${ctx.sourceCount} 个信息源`,
    `## ${failure ? INCOMPLETE_BRIEF_HEADING : EMPTY_BRIEF_HEADING}`,
    failure
      ? `${failure}。已采集的内容去重后有 0 条新候选。`
      : `本期检查了 ${ctx.sourceCount} 个信息源，去重后有 0 条新候选。本次采集未报告抓取失败。`,
    ctx.droppedAsBriefed > 0 ? `另有 ${ctx.droppedAsBriefed} 条已被往期简报收录，没有重复计入。` : '',
    '可在「事实源」查看采集情况，在「跟踪」查看进展。'
  ].filter(Boolean).join('\n\n')
}
