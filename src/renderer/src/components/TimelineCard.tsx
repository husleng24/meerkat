import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { timelineNow, type EventTimeline } from '../../../app/event-timeline'
import { TimelineTracking } from './TimelineTracking'

const STATUS_LABEL: Record<string, string> = {
  confirmed: '已确认',
  reported: '报道',
  rumor: '未证实'
}

/**
 * 事件时间线卡：agent 在评论串里的主要产出。
 *
 * 版型取舍：
 *  - 先给"现在到哪一步"，再给阶段，最后才是事件；不只堆时间轴
 *  - 默认最新在上，可切换"从头看"；上次看过的位置标出来
 *  - 缺口和待确认单独成块，不埋在长文里
 */
export function TimelineCard({
  timeline,
  storyId
}: {
  timeline: EventTimeline
  storyId?: string
}): React.JSX.Element {
  const byId = new Map((timeline.items ?? []).map((i) => [i.id, i]))
  const [newestFirst, setNewestFirst] = useState(true)
  const [questionsOpen, setQuestionsOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const phases = timeline.phases
  const latest = phases.at(-1)
  const nowText = timelineNow(timeline)
  const nodeCount = phases.length
  const reportCount = new Set(phases.flatMap((p) => p.sourceItemIds)).size

  const indexed = phases.map((phase, index) => ({ phase, index }))
  const chips = nodeCount > 4 ? [indexed[0], ...indexed.slice(-3)] : indexed

  const seenKey = `meerkat.timeline.seen.${storyId ?? timeline.title}`
  const [seenAt] = useState<string | null>(() => {
    if (typeof localStorage === 'undefined') return null
    try {
      return localStorage.getItem(seenKey)
    } catch {
      return null
    }
  })
  const newCount = seenAt ? phases.filter((p) => p.date > seenAt).length : 0

  useEffect(() => {
    if (typeof localStorage === 'undefined' || !latest) return
    try {
      localStorage.setItem(seenKey, latest.date)
    } catch {
      /* 隐私模式写不了就算了 */
    }
  }, [seenKey, latest])

  const ordered = newestFirst ? indexed.toReversed() : indexed
  const visible = expanded ? ordered : ordered.slice(0, 3)
  const list = useRef<HTMLOListElement>(null)
  const [target, setTarget] = useState<number | null>(null)

  function jump(index: number): void {
    if (!visible.some((entry) => entry.index === index)) setExpanded(true)
    setTarget(index)
  }

  useLayoutEffect(() => {
    if (target === null) return
    list.current?.querySelector(`[data-phase="${target}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    setTarget(null)
  }, [target])

  return (
    <div className="overflow-hidden rounded-xl border border-rule bg-white">
      <div className="border-b border-rule/70 bg-[linear-gradient(180deg,#fbfaff,#fff)] px-3.5 py-3">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 text-[13px] font-semibold leading-snug text-ink">{timeline.title}</span>
          {timeline.mode === 'deterministic' && (
            <span className="shrink-0 rounded bg-cream px-1.5 py-px text-[9px] text-ink-3">按日期整理</span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[10px] tabular-nums text-ink-3">
          <span>
            {timeline.range.from} → {timeline.range.to}
          </span>
          <span>·</span>
          <span>{nodeCount} 个节点</span>
          <span>·</span>
          <span>{reportCount} 篇报道</span>
        </div>
        {nowText && (
          <div className="mt-2 rounded-lg bg-accent-soft px-2.5 py-1.5 text-[11px] leading-relaxed text-[#3730a3]">
            <span className="font-semibold">现在：</span>
            {nowText.length > 90 ? `${nowText.slice(0, 90)}…` : nowText}
          </div>
        )}
        {timeline.note && <p className="mt-1 text-[10px] leading-relaxed text-ink-3">{timeline.note}</p>}
      </div>

      <div className="flex flex-wrap gap-1 px-3.5 pt-2.5">
        {chips.map(({ phase: p, index }) => (
          <button
            key={index}
            onClick={() => jump(index)}
            className={[
              'shrink-0 rounded-full border px-2 py-[3px] text-[9.5px] transition-colors',
              index === phases.length - 1
                ? 'border-[#c7d2fe] bg-accent-soft font-medium text-accent'
                : 'border-rule bg-white text-ink-3 hover:border-accent hover:text-ink'
            ].join(' ')}
            title={p.headline}
          >
            {p.headline.length > 10 ? `${p.headline.slice(0, 10)}…` : p.headline}
            <span className="ml-1 opacity-60">{p.date.slice(5)}</span>
          </button>
        ))}
      </div>

      {newCount > 0 && seenAt && (
        <div className="mx-3.5 mt-2 flex items-center gap-1.5 rounded-md bg-emerald-50 px-2 py-1 text-[9.5px] text-emerald-700">
          上次查看后新增 {newCount} 条
          <span className="ml-auto opacity-70">已读至 {seenAt}</span>
        </div>
      )}

      <div className="flex items-center gap-2 px-3.5 pt-2 text-[9.5px] text-ink-3">
        <button
          onClick={() => setNewestFirst(true)}
          className={newestFirst ? 'font-semibold text-ink-2' : 'hover:text-ink'}
        >
          最新在上
        </button>
        <span>·</span>
        <button
          onClick={() => setNewestFirst(false)}
          className={!newestFirst ? 'font-semibold text-ink-2' : 'hover:text-ink'}
        >
          从头看
        </button>
        <span className="ml-auto">共 {nodeCount} 个节点</span>
      </div>

      <ol ref={list} className="px-3.5 pb-1 pt-1">
        {visible.map(({ phase: p, index }) => (
          <li key={`${p.date}-${index}`} data-phase={index} className="relative py-2 pl-4">
            <span className="absolute left-0 top-[13px] h-1.5 w-1.5 rounded-full bg-accent" />
            {index !== 0 && <span className="absolute bottom-[-8px] left-[2.5px] top-[20px] w-px bg-rule" />}
            <div className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-[9.5px] tabular-nums text-ink-3">{p.date}</span>
              <span className="text-[11.5px] font-medium leading-snug text-ink">{p.headline}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {p.confidence === 'multi-source' && (
                <span className="rounded bg-[#f5f3ff] px-1 py-px text-[8.5px] text-[#6d28d9]">多来源</span>
              )}
              {p.status === 'rumor' && (
                <span className="rounded bg-alert/10 px-1 py-px text-[8.5px] text-alert">未证实</span>
              )}
              {p.status === 'confirmed' && (
                <span className="rounded bg-emerald-50 px-1 py-px text-[8.5px] text-emerald-700">已确认</span>
              )}
              {p.confidence === 'single-source' && p.status !== 'confirmed' && (
                <span className="rounded bg-cream px-1 py-px text-[8.5px] text-ink-3">单一来源</span>
              )}
              <span className="text-[8.5px] text-ink-3">{STATUS_LABEL[p.status] ?? p.status}</span>
            </div>
            {p.detail && (
              <p className={['mt-1 text-[10.5px] leading-relaxed text-ink-2', expanded ? '' : 'line-clamp-2'].join(' ')}>
                {p.detail}
              </p>
            )}
            <div className="mt-1 flex flex-wrap gap-1">
              {[...new Map(
                p.sourceItemIds
                  .map((id) => byId.get(id))
                  .filter((x): x is NonNullable<typeof x> => Boolean(x))
                  .map((src) => [src.sourceName, src] as const)
              ).values()].map((src) => (
                <a
                  key={src.id}
                  href={src.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded bg-[#f8f7f3] px-1.5 py-px text-[9px] text-ink-3 hover:text-accent"
                >
                  {src.sourceName}
                </a>
              ))}
            </div>
          </li>
        ))}
      </ol>

      {ordered.length > 3 && (
        <div className="px-3.5 pb-1">
          <button onClick={() => setExpanded((v) => !v)} className="text-[9.5px] text-accent hover:underline">
            {expanded ? '收起' : `展开其余 ${ordered.length - 3} 个节点`}
          </button>
        </div>
      )}

      {timeline.gaps.length > 0 && (
        <div className="mx-3.5 mb-2 flex items-center gap-1.5 rounded-md border border-dashed border-rule px-2 py-1 text-[9.5px] text-ink-3">
          <span>⌁</span>
          <span>{timeline.gaps.join('；')}</span>
        </div>
      )}

      {timeline.openQuestions.length > 0 && (
        <div className="mx-3.5 mb-2 border-t border-rule/70 pt-2">
          <button
            onClick={() => setQuestionsOpen((v) => !v)}
            className="flex w-full items-center gap-1.5 text-left text-[9.5px] text-ink-3"
          >
            <span className="font-semibold text-ink-2">待确认 {timeline.openQuestions.length} 项</span>
            <span className="min-w-0 flex-1 truncate">{timeline.openQuestions[0]}</span>
            <span className="text-accent">{questionsOpen ? '收起' : '展开'}</span>
          </button>
          {questionsOpen && (
            <ul className="mt-1.5 space-y-1 text-[9.5px] leading-relaxed text-ink-2">
              {timeline.openQuestions.map((q, i) => (
                <li key={i}>· {q}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mx-3.5 border-t border-rule/70 pt-2">
        <button
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent('meerkat:open-timeline', {
                detail: { timeline, storyId }
              })
            )
          }
          className="text-[9.5px] text-accent hover:underline"
        >
          展开完整时间线 →
        </button>
      </div>

      {storyId && (
        <div className="mx-3.5 flex items-center gap-2 border-t border-rule/70 py-2 text-[9.5px] text-ink-3">
          <TimelineTracking storyId={storyId} />
        </div>
      )}
    </div>
  )
}
