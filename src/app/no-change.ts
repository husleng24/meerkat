/** 模型调用阈值、采集覆盖范围和新增条数分别判断。 */
import { briefTitle } from './brief-identity'
import { coverageOf, renderAggregationBrief, type BriefItem, type BriefOutcome, type ComposeBriefContext } from './compose-brief'

export interface BriefStatus {
  noChange: boolean
  notice?: string
}

export const NO_CHANGE_MIN_ITEMS = 3

export function coverageWarning(failedSources: number, sourceCount: number): string {
  return failedSources ? `覆盖不全，共 ${sourceCount} 个源，${failedSources} 个信息源抓取失败` : ''
}

export interface NoChangeContext {
  topicName: string
  dateLabel: string
  weekday: string
  windowHours: number
  sourceCount: number
  /** 这轮抓取失败的源数量；0 表示全部成功 */
  failedSources: number
  droppedAsBriefed: number
}

/** 全部源都失败时不能下「今天没有变化」的结论；调用方应走失败提示 */
export function allSourcesFailed(sourceStats: Array<{ ok: boolean }>): boolean {
  return sourceStats.length > 0 && sourceStats.every((s) => !s.ok)
}

/** 只决定是否调用模型。 */
export function shouldSkipBrief(items: { length: number }): boolean {
  return items.length < NO_CHANGE_MIN_ITEMS
}

export function shortLabel(count: number): string {
  return `简讯 · 新增 ${count} 条`
}

/** 只有确实需要模型时才返回空，避免调用方把“不调模型”理解成“没有变化”。 */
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

/** 给用户看的版本：不装成一篇正常日报，也不留空文件 */
export function renderNoChangeBrief(ctx: NoChangeContext): string {
  const failure = coverageWarning(ctx.failedSources, ctx.sourceCount)
  const heading = failure ? '覆盖不全，暂时无法判断是否有变化' : '今天没有值得改变判断的变化'
  const dropped =
    ctx.droppedAsBriefed > 0
      ? `另有 ${ctx.droppedAsBriefed} 条此前已经推送过，没有重复计入。`
      : ''
  const lines = [
    `# ${briefTitle(ctx.topicName, ctx.dateLabel, ctx.weekday)}`,
    '',
    `> 覆盖最近 ${ctx.windowHours} 小时 · ${ctx.sourceCount} 个信息源`,
    '',
    `## ${heading}`,
    '',
    `本期检查了 ${ctx.sourceCount} 个信息源，去重后有 0 条新候选。`,
    '',
    failure || dropped || '这不是抓取失败，只是今天没有出现足以改变判断的新事实。',
    ...(failure && dropped ? ['', dropped] : []),
    '',
    '你可以明天再看，或直接打开「来源」检查本期采集。'
  ]
  return lines.join('\n')
}
