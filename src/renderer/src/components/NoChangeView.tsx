import { EMPTY_BRIEF_HEADING, INCOMPLETE_BRIEF_HEADING } from '../../../app/no-change'
import type { BriefData } from '../lib/useBriefData'
import type { TopicRefresh } from '../lib/useTopicRefresh'
import { LatestCollection } from './CollectionStatus'

interface Props {
  date: string
  kind: 'incomplete' | 'no-change'
  period: BriefData['period']
  topicName?: string
  trace: BriefData['trace']
  refresh?: TopicRefresh
  latestCollection?: BriefData['latestCollection']
  onOpenSources?: () => void
}

export function NoChangeView({
  date,
  kind,
  period,
  topicName,
  trace,
  refresh,
  latestCollection,
  onOpenSources
}: Props): React.JSX.Element {
  const historical = period === 'history'
  const { sourceCount, failedSources, candidates, droppedAsBriefed } = trace ?? {}
  const incomplete = kind === 'incomplete' || (failedSources ?? 0) > 0
  const heading = incomplete ? INCOMPLETE_BRIEF_HEADING : EMPTY_BRIEF_HEADING
  const coverage = failedSources
    ? `本期信息源中有 ${failedSources} 个抓取失败。`
    : '本期信息源覆盖不足。'
  const summary = sourceCount !== undefined && candidates !== undefined
    ? '跟踪进展单独记录，可在「跟踪」查看。'
    : '这期简报没有留存完整的来源统计。'
  return (
    <div className="mx-auto max-w-[780px] px-9 pb-5 max-[760px]:px-[22px]">
      <section className="card px-6 py-5">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium tabular-nums text-ink-3">
          {topicName && <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-accent">{topicName}</span>}
          {date}
        </div>
        <h1 className="mt-3 text-[20px] font-bold leading-tight tracking-[-0.03em] text-ink">
          {historical ? '历史简报' : heading}
        </h1>
        {historical && <p className="mt-2 font-medium text-ink">{heading}</p>}
        <p className="mt-2 text-[13px] leading-6 text-ink-2">
          {incomplete
            ? coverage + (refresh && latestCollection?.failedSources !== 0 ? '请检查来源后重试。' : '')
            : summary}
        </p>

        {latestCollection && <div className="mt-2 text-[12px]"><LatestCollection collection={latestCollection} /></div>}
        <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-cream pt-3 text-[12px]">
          <div>
            <dt className="text-ink-3">信息源</dt>
            <dd className="mt-1 text-[18px] font-semibold tabular-nums text-ink">{sourceCount ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-ink-3">新候选</dt>
            <dd className="mt-1 text-[18px] font-semibold tabular-nums text-ink">{candidates ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-ink-3">此前已收录</dt>
            <dd className="mt-1 text-[18px] font-semibold tabular-nums text-ink">{droppedAsBriefed ?? '—'}</dd>
          </div>
        </dl>

        {(refresh || onOpenSources) && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {refresh && (
              <button
                onClick={refresh.start}
                disabled={refresh.state !== 'idle'}
                title={refresh.state === 'blocked' ? '请等待当前任务完成' : undefined}
                className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {refresh.state === 'running' ? '检查中…' : '重新检查'}
              </button>
            )}
            {onOpenSources && (
              <button onClick={onOpenSources} className="text-[11.5px] text-accent hover:underline">
                查看当前事实源
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
