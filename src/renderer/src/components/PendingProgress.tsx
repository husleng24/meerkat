import { useEffect, useState, useId, useRef, useImperativeHandle, type ReactNode, type Ref } from 'react'
import { storyUpdateKey, type PendingStoryUpdate } from '../../../core/domain/story'
import type { StoryPayload } from '../lib/ipc-types'
import { useStories } from '../lib/useStories'
import { checkState, progressHeadline, topicProgress } from '../../../app/story-progress'
import { StoryUpdateView, storyTime } from './StoryUpdateView'

function PendingItem({ update, judgment, deferAction }: { update: PendingStoryUpdate; judgment?: string; deferAction?: ReactNode }) {
  const { retry } = useStories()
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle')

  async function markRead() {
    const { storyId, batchId, changeKey } = update
    setState('saving')
    try {
      // A successful write refreshes all windows. A stale click only needs a local refresh.
      const changed = await window.meerkat?.stories?.markRead({ storyId, batchId, changeKey })
      if (!changed) retry()
      setState(changed ? 'idle' : 'failed')
    } catch {
      setState('failed')
    }
  }

  const evidence = <StoryUpdateView update={update} />
  return (
    <div className="text-ink-2">
      {!deferAction && evidence}
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 leading-5">
        {deferAction && <details className="min-w-0 flex-1 open:basis-full">
          <summary className="max-w-full cursor-pointer truncate hover:text-accent">
            查看依据 · {update.evidence.sourceName} · {storyTime.format(update.at)}
          </summary>
          {evidence}
        </details>}
        {deferAction}
        <button className="ml-auto shrink-0 text-accent hover:underline" disabled={state === 'saving'} onClick={markRead}>
          {state === 'saving' ? '保存中…' : '标为已看'}
        </button>
      </div>
      {judgment && !update.basisStatus && <p className="break-words">我的判断 · {judgment}</p>}
      {state === 'failed' && <p role="alert" className="text-alert">未能标为已看，请重试。</p>}
    </div>
  )
}

type GroupProps = { story: StoryPayload; judgment?: string }
export type PendingHandle = { reveal: () => void }

function PendingList({ story, judgment }: GroupProps) {
  const { retry } = useStories()
  const size = story.pending.length
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<{ story: StoryPayload; offset: number; rows: PendingStoryUpdate[] }>()
  useEffect(() => {
    if (!offset) return
    if (offset >= story.pendingCount) {
      setOffset(0)
      return
    }
    let active = true
    void window.meerkat?.stories?.pendingPage({ id: story.id, offset })
      .then(rows => { if (active) setPage({ story, offset, rows }) })
      .catch(() => { if (active) setPage({ story, offset, rows: [] }) })
    return () => { active = false }
  }, [story, offset])
  // Only render evidence evaluated against the current list snapshot.
  const rows = !offset ? story.pending : page?.story === story && page.offset === offset ? page.rows : undefined
  return (
    <>
      {!rows ? <p>正在读取…</p> : rows.length ? rows.map(update => (
        <PendingItem key={storyUpdateKey(update)} update={update} judgment={judgment} />
      )) : <p role="alert">无法读取本页待看进展。<button className="text-accent" onClick={retry}>重试</button></p>}
      {story.pendingCount > size && (
        <div className="flex items-center gap-3 text-accent">
          {offset > 0 && <button onClick={() => setOffset(offset - size)}>较新待看</button>}
          <span className="text-ink-2">{offset + 1}–{Math.min(offset + size, story.pendingCount)} / {story.pendingCount}</span>
          {offset + size < story.pendingCount && <button onClick={() => setOffset(offset + size)}>更早待看</button>}
        </div>
      )}
    </>
  )
}

/** Deferral only folds the visible group. New changes reopen it automatically. */
export function PendingUpdates({ story, judgment, compact, ref }: GroupProps & { compact?: boolean; ref?: Ref<PendingHandle> }) {
  const [deferred, setDeferred] = useState<string>()
  const [expanded, setExpanded] = useState(false)
  const section = useRef<HTMLElement>(null)
  useImperativeHandle(ref, () => ({
    reveal() {
      setDeferred(undefined)
      setExpanded(true)
      section.current?.focus({ preventScroll: true })
      section.current?.scrollIntoView?.({ block: 'start' })
    }
  }), [])
  if (!story.pendingCount) return null
  const first = storyUpdateKey(story.pending[0])
  const folded = deferred === first
  const many = story.pendingCount > 1
  const inline = compact && !folded && !(expanded && many)
  const deferAction = <button className="shrink-0 text-ink-2 hover:text-accent" aria-expanded={!folded}
    onClick={() => setDeferred(folded ? undefined : first)}>{folded ? '展开待看' : '稍后再看'}</button>
  return (
    <section ref={section} tabIndex={-1} aria-label="待看进展" className="mt-1 scroll-mt-3 text-[12px] leading-5">
      {!inline && <div className="flex items-center gap-3">
        <span className="font-medium text-accent">{story.pendingCount} 条待看</span>
        {deferAction}
      </div>}
      {!folded && <>
        {expanded && many ? <PendingList story={story} judgment={judgment} /> :
          <PendingItem key={first} update={story.pending[0]} judgment={judgment} deferAction={inline && deferAction} />}
        {many && (
          <button className="text-accent hover:underline" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
            {expanded ? '收起其他进展' : '展开其他 ' + (story.pendingCount - 1) + ' 条'}
          </button>
        )}
      </>}
    </section>
  )
}

export { topicProgress }

const outcomes = {
  progress: '已记录新进展',
  noReport: '未发现新的相关报道',
  unchanged: '本次仅发现重复或较早的报道',
  belowThreshold: '有相关变化，尚未达到提醒条件',
  insufficient: '有相关材料，证据不足以确认进展',
  noJudgment: '缺少判断，无法核对反证',
  unsupported: '无法核对跟踪对象或条件，请检查判断和提醒设置',
  unverified: '暂时无法确认是否有进展'
}

export function WatchCheck({ story }: { story: StoryPayload }) {
  const { check, status, lastMatchAt, watch } = story
  if (!check) {
    if (status !== 'active') return null
    return <p className="text-ink-3">{lastMatchAt === undefined ? '等待首次检查' : '无法回溯上次有效检查，等待按当前设置检查'}</p>
  }
  const scope = story.productId ? '官方来源' : watch?.criticalSourceIds?.length ? '关键来源' : '原始来源'
  const incomplete = checkState(story) === 'incomplete'
  const result = story.productId && (check.outcome === 'unchanged' || check.outcome === 'noReport')
    ? '未发现新的正式发布或更正' : outcomes[check.outcome]
  return (
    <p className="flex flex-wrap gap-x-2">
      <span>最近检查 {storyTime.format(check.at)}</span>
      <span>{scope} {check.total ? `${check.covered}/${check.total}` : '未知'}</span>
      <span>{result}</span>
      {story.productId && !incomplete && check.verifiedAt !== undefined && <span>检查至 {storyTime.format(check.verifiedAt)}</span>}
      {incomplete && (
        <span className="text-amber-800">{check.verifiedAt === undefined
          ? '暂无有效检查' : '上次有效检查 ' + storyTime.format(check.verifiedAt)}</span>
      )}
    </p>
  )
}

interface TodayProps {
  progress: ReturnType<typeof topicProgress>
  inline?: boolean
  onOpen: (id: string) => void
  onRefresh: () => void
  refreshing: boolean
  onSources: () => void
  onManage: () => void
}

export function TodayTracking({ progress, inline, onOpen, onRefresh, refreshing, onSources, onManage }: TodayProps) {
  const { loading, failed, retry } = useStories()
  const [expanded, setExpanded] = useState(false)
  const [details, setDetails] = useState(false)
  const id = useId()
  const frame = 'mx-auto max-w-[780px] px-9 pt-4 text-[12px] leading-5 max-[760px]:px-[22px]'
  if (loading) return <p className={frame} role="status">正在读取跟踪状态…</p>
  if (failed) return (
    <p role="alert" className={frame + ' text-alert'}>
      暂时无法确认待看进展和来源覆盖。<button className="text-accent" onClick={retry}>重试</button>
    </p>
  )
  const { summary, quietSummary, pending, details: items, gaps, active } = progress
  const visible = expanded ? pending : pending.slice(0, 3)
  return (
    <section aria-label="本主题跟踪" className={inline ? 'contents' : frame}>
      <div className={gaps.length ? 'text-amber-800' : 'text-ink-2'}>
        {items.length ? (
          <button aria-label="检查详情" title={details ? '收起详情' : '检查详情'} aria-controls={id}
            aria-describedby={id + '-summary'} aria-expanded={details} className="brief-disclosure py-1"
            onClick={() => setDetails(!details)}>
            <span id={id + '-summary'} role="status">{inline && !details && quietSummary ? quietSummary : summary}</span>
          </button>
        ) : (
          <>
            <span role="status">{summary}</span>
            <button className="ml-3 py-1 hover:text-accent hover:underline" onClick={onManage}>{active ? '管理跟踪' : '添加跟踪'}</button>
          </>
        )}
      </div>
      {items.length > 0 && <div id={id} hidden={!details} className="order-last mt-2 min-w-0 basis-full divide-y divide-rule rounded-lg border border-rule bg-white px-3 text-ink-2">
        {items.map(s => <div key={s.id} className="py-2">
          <button className="max-w-full truncate text-left text-accent hover:underline" onClick={() => onOpen(s.id)}>{s.title}</button>
          <WatchCheck story={s} />
          {s.coverageWarning && <p className="break-words text-amber-800">{s.coverageWarning}</p>}
        </div>)}
        <div className="flex gap-4 py-2 text-accent">
          <button className="hover:underline" disabled={refreshing} onClick={onRefresh}>
            {refreshing ? '更新中…' : '重新采集本主题'}
          </button>
          <button className="hover:underline" onClick={onSources}>检查事实源</button>
        </div>
      </div>}
      {visible.map(s => (
        <div key={s.id} className="mt-2 rounded-xl border border-rule bg-white px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <h3 className="min-w-0 break-words text-[14px] font-semibold text-ink">{progressHeadline(s, s.pending[0])}</h3>
            <button className="shrink-0 text-accent hover:underline" onClick={() => onOpen(s.id)}>查看跟踪</button>
          </div>
          <PendingUpdates story={s} judgment={s.judgment} compact />
        </div>
      ))}
      {pending.length > 3 && <button className="mt-2 text-accent hover:underline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : '还有 ' + (pending.length - 3) + ' 项跟踪待看'}
      </button>}
    </section>
  )
}
