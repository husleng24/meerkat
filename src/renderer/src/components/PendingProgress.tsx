import { useEffect, useState } from 'react'
import { storyUpdateKey, type PendingStoryUpdate } from '../../../core/domain/story'
import type { StoryPayload } from '../lib/ipc-types'
import { useStories } from '../lib/useStories'
import { StoryUpdateView } from './StoryUpdateView'

function PendingItem({ update, judgment }: { update: PendingStoryUpdate; judgment?: string }) {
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

  return (
    <div>
      <StoryUpdateView update={update} />
      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11.5px] leading-5 text-ink-2">
        {judgment && !update.basisStatus && <p className="min-w-0 break-words">我的判断 · {judgment}</p>}
        {state === 'failed' && <span role="alert" className="text-alert">未能标为已看，请重试。</span>}
        <button className="ml-auto shrink-0 text-accent hover:underline" disabled={state === 'saving'} onClick={markRead}>
          {state === 'saving' ? '保存中…' : '标为已看'}
        </button>
      </div>
    </div>
  )
}

type GroupProps = { story: StoryPayload; judgment?: string }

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
export function PendingUpdates({ story, judgment }: GroupProps) {
  const [deferred, setDeferred] = useState<string>()
  const [expanded, setExpanded] = useState(false)
  if (!story.pendingCount) return null
  const first = storyUpdateKey(story.pending[0])
  const folded = deferred === first
  const many = story.pendingCount > 1
  return (
    <section className="mt-2 text-[11.5px] leading-5">
      <div className="flex items-center gap-3">
        <span className="font-medium text-accent">{story.pendingCount} 条待看</span>
        <button className="text-ink-2 hover:text-accent" aria-expanded={!folded}
          onClick={() => setDeferred(folded ? undefined : first)}>{folded ? '展开待看' : '稍后再看'}</button>
      </div>
      {!folded && <>
        {expanded && many ? <PendingList story={story} judgment={judgment} /> :
          <PendingItem key={first} update={story.pending[0]} judgment={judgment} />}
        {many && (
          <button className="text-accent hover:underline" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
            {expanded ? '收起其他进展' : '展开其他 ' + (story.pendingCount - 1) + ' 条'}
          </button>
        )}
      </>}
    </section>
  )
}

export function topicProgress(stories: StoryPayload[], topicId: string) {
  const topic = stories.filter(s => s.topicId === topicId)
  return {
    pending: topic.filter(s => s.pendingCount > 0).sort((a, b) => b.pending[0].batchId - a.pending[0].batchId),
    gaps: topic.filter(s => s.status === 'active' && s.watch && s.watch.mode !== 'weekly' && s.coverageWarning)
  }
}

interface TodayProps {
  progress: ReturnType<typeof topicProgress>
  onOpen: (id: string) => void
  onRefresh: () => void
  refreshing: boolean
  onSources: () => void
}

export function TodayTracking({ progress, onOpen, onRefresh, refreshing, onSources }: TodayProps) {
  const { failed, retry } = useStories()
  const [expanded, setExpanded] = useState(false)
  if (failed) return (
    <p role="alert" className="mx-auto max-w-[820px] px-10 pt-4 text-[12px] text-alert">
      暂时无法确认待看进展和来源覆盖。<button className="text-accent" onClick={retry}>重试</button>
    </p>
  )
  const { pending, gaps } = progress
  if (!pending.length && !gaps.length) return null
  const count = pending.reduce((sum, s) => sum + s.pendingCount, 0)
  const visible = expanded ? pending : pending.slice(0, 3)
  return (
    <section aria-label="本主题跟踪" className="mx-auto max-w-[780px] px-9 pt-5 text-[12px] leading-5 text-ink">
      {!!count && <h2 className="mb-2 text-[14px] font-semibold">{count} 条进展待看</h2>}
      {visible.map(s => (
        <div key={s.id} className="mb-2 rounded-xl border border-rule bg-white px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <h3 className="min-w-0 break-words text-[13px] font-medium">{s.title}</h3>
            <button className="shrink-0 text-accent hover:underline" onClick={() => onOpen(s.id)}>查看跟踪</button>
          </div>
          <PendingUpdates story={s} judgment={s.judgment} />
        </div>
      ))}
      {pending.length > 3 && <button className="mb-2 text-accent hover:underline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : '还有 ' + (pending.length - 3) + ' 项跟踪待看'}
      </button>}
      {!!gaps.length && (
        <div className="rounded-xl bg-amber-50 px-4 py-2.5 text-[11.5px] text-amber-900">
          <div className="flex flex-wrap items-center gap-x-3">
            <h2 className="mr-auto font-semibold">{gaps.length} 项跟踪覆盖不全</h2>
            <button className="hover:underline" disabled={refreshing} onClick={onRefresh}>
              {refreshing ? '更新中…' : '重新采集本主题'}
            </button>
            <button className="hover:underline" onClick={onSources}>检查事实源</button>
          </div>
          {gaps.map(s => (
            <button key={s.id} className="block max-w-full truncate text-left hover:underline" onClick={() => onOpen(s.id)}>
              {s.title} · {s.coverageWarning}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
