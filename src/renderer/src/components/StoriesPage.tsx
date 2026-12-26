import { useEffect, useRef, useState } from 'react'
import type { StoryPayload, TopicPayload } from '../lib/ipc-types'
import { useStories } from '../lib/useStories'
import { PendingUpdates } from './PendingProgress'
import { EvidenceSource, StoryUpdateView, storyTime } from './StoryUpdateView'
import { requiredSources, storyUpdateKey } from '../../../core/domain/story'
import type { Source } from '../../../core/domain/types'
import { WatchControl } from './WatchControl'
import { TopicName } from '../lib/useTopics'
import { PRODUCTS } from '../../../core/domain/product'
import { ProductRecheck } from './ProductRecheck'
import { NewProductTracking, ProductHistory } from './ProductTracking'

interface Props {
  sources?: Source[]
  topics?: TopicPayload[]
  activeTopic?: string
  onOpenProduct?: (id: string) => void
  /** 打开发起跟踪的那条评论串 */
  onOpen: (story: StoryPayload) => void
  focusStory?: { id: string }
}

const DAY = 86_400_000

function ago(ts: number | undefined): string {
  if (!ts) return '还没检查'
  const diff = Date.now() - ts
  if (diff < 3_600_000) return '刚刚'
  if (diff < DAY) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / DAY)} 天前`
}

const outcomes = {
  progress: '已记录新进展',
  noReport: '未发现新的相关报道',
  unchanged: '重复或较早的报道，未改变已知进展',
  belowThreshold: '有相关变化，尚未达到提醒条件',
  insufficient: '有相关材料，证据不足以确认进展',
  noJudgment: '缺少判断，无法核对反证',
  unsupported: '无法核对当前判断或条件，请修改判断或编辑提醒',
  unverified: '暂时无法确认是否有进展'
}

function WatchCheck({ story }: { story: StoryPayload }) {
  const { check, status, lastMatchAt, watch } = story
  if (!check) {
    if (status !== 'active') return null
    return <p className="text-ink-3">{lastMatchAt === undefined ? '等待首次检查' : '无法回溯上次有效检查，等待按当前设置检查'}</p>
  }
  const scope = story.productId ? '官方来源' : watch?.criticalSourceIds?.length ? '关键来源' : '原始来源'
  // Product checks verify through the start of the scan, which precedes completion.
  const incomplete = story.productId ? !!story.coverageWarning || check.verifiedAt === undefined : check.verifiedAt !== check.at
  const result = story.productId && (check.outcome === 'unchanged' || check.outcome === 'noReport')
    ? '未发现新的正式发布或更正' : outcomes[check.outcome]
  return (
    <p className="flex flex-wrap gap-x-2">
      <span>最近检查 {storyTime.format(check.at)}</span>
      <span>{scope} {check.total ? `${check.covered}/${check.total}` : '未知'}</span>
      {(check.outcome !== 'unsupported' || !story.coverageWarning) && <span>{result}</span>}
      {incomplete && (
        <span className="text-amber-800">{check.verifiedAt === undefined
          ? '暂无有效检查' : '上次有效检查 ' + storyTime.format(check.verifiedAt)}</span>
      )}
    </p>
  )
}

function EarlierUpdates({ id, pendingKeys }: { id: string; pendingKeys: Set<string> }): React.JSX.Element {
  const { revision } = useStories()
  const [expanded, setExpanded] = useState(false)
  const [updates, setUpdates] = useState<StoryPayload['updates'] | 'loading' | 'failed'>('loading')

  useEffect(() => {
    if (!expanded) return
    let active = true
    setUpdates('loading')
    void window.meerkat?.stories?.history({ id })
      .then((rows) => { if (active) setUpdates(rows) })
      .catch(() => { if (active) setUpdates('failed') })
    return () => { active = false }
  }, [expanded, id, revision])

  return (
    <div>
      <button className="hover:text-accent" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起进展' : '更早的进展'}
      </button>
      {expanded && updates === 'loading' && <p>正在读取…</p>}
      {expanded && updates === 'failed' && <p role="alert">读取失败，请收起后重试。</p>}
      {expanded && Array.isArray(updates) && updates.map((update) => {
        const key = storyUpdateKey(update)
        return pendingKeys.has(key) ? <p key={key}>待看 · {update.evidence.title}</p> : <StoryUpdateView key={key} update={update} />
      })}
    </div>
  )
}

export function StoriesPage({ onOpen, focusStory, sources = [], topics = [], activeTopic, onOpenProduct }: Props): React.JSX.Element {
  const { stories, tab, setTab, tabs, loading, failed, retry } = useStories()
  const [statusError, setStatusError] = useState('')
  const [expandedProduct, setExpandedProduct] = useState<string>()
  const api = window.meerkat?.stories

  // 同一条通知只定位一次。后续刷新和手动切换分组不应抢走焦点。
  const handled = useRef<Props['focusStory']>(undefined)
  useEffect(() => {
    if (!focusStory || handled.current === focusStory) return
    const story = stories.find((s) => s.id === focusStory.id)
    if (!story) return
    if (story.status !== tab) {
      setTab(story.status)
      return
    }
    const row = document.getElementById('story-' + story.id)
    row?.focus()
    row?.scrollIntoView?.({ block: 'center' })
    handled.current = focusStory
  }, [focusStory, stories, tab, setTab])

  useEffect(() => () => setTab('active'), [setTab])

  const setStatus = async (id: string, status: StoryPayload['status']): Promise<void> => {
    setStatusError('')
    const updated = await api?.setStatus({ id, status }).catch(() => null)
    if (!updated) setStatusError('跟踪状态未更新，请重试。')
  }

  const openTimeline = async (story: StoryPayload): Promise<void> => {
    const data = await api?.timeline({ id: story.id }).catch(() => null)
    if (!data) {
      onOpen(story)
      return
    }
    window.dispatchEvent(new CustomEvent('meerkat:open-timeline', { detail: data }))
  }

  const names = new Map(sources.map(s => [s.id, s.name]))
  const shown = stories.filter((s) => s.status === tab).sort((a, b) => b.pendingCount - a.pendingCount)

  return (
    <div className="mx-auto max-w-[820px] px-10 pb-24 pt-4">
      <div className="mb-3 flex gap-4 text-[11.5px] text-ink-2 min-[901px]:hidden">
        {tabs.map(({ id, label, count }) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)} className="aria-pressed:text-accent">
            {label} · {count}
          </button>
        ))}
      </div>
      {onOpenProduct && <NewProductTracking topics={topics} activeTopic={activeTopic} onOpen={onOpenProduct} />}
      {loading && <div className="mt-8 text-[12px] text-ink-3">加载中…</div>}
      {failed && (
        <p role="alert" className="mt-3 text-[12px] text-alert">
          跟踪列表加载失败 <button onClick={retry} className="text-accent hover:underline">重试</button>
        </p>
      )}
      {statusError && <p role="alert" className="mt-3 text-[12px] text-alert">{statusError}</p>}

      {!loading && !failed && shown.length === 0 && (
        <div className="mt-8 rounded-xl border border-dashed border-rule px-5 py-10 text-center">
          <p className="text-[12.5px] text-ink-2">
            {tab === 'active' ? '暂无进行中的跟踪。' : tab === 'paused' ? '没有暂停的跟踪。' : '没有已结束的跟踪。'}
          </p>
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">
            在简报或事件详情中选择「有实质进展再告诉我」，也可以在评论中请 @agent 跟踪。
          </p>
        </div>
      )}

      <ul className="space-y-2">
        {shown.map((s) => {
          const product = s.productId && PRODUCTS[s.productId]
          const expanded = expandedProduct === s.id
          const toggleHistory = () => setExpandedProduct(expanded ? undefined : s.id)
          const latest = s.latest
          const recent = s.updates?.[0]
          const pendingKeys = new Set(s.pending.map(storyUpdateKey))
          const required = requiredSources(s.members ?? [], s.watch?.criticalSourceIds)
          return (
          <li key={s.id} id={'story-' + s.id} tabIndex={-1} className="rounded-xl border border-rule bg-white px-4 py-3 focus:border-accent">
            <div className="flex items-start gap-2">
              <span
                className={[
                  'mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full',
                  s.status === 'active' ? 'bg-accent' : 'bg-ink-3/40'
                ].join(' ')}
              />
              <button
                onClick={product ? toggleHistory : () => (s.nodeCount > 0 ? void openTimeline(s) : onOpen(s))}
                aria-expanded={product ? expanded : undefined}
                className="min-w-0 flex-1 text-left"
                title={product ? '查看发布历史' : s.nodeCount > 0 ? '打开完整时间线' : '打开这条跟踪的评论串'}
              >
                <div className="truncate text-[12.5px] font-medium text-ink hover:text-accent">{s.title}</div>
                {!s.watch && <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-ink-2">
                  {s.latestEvent ? (
                    <>
                      <span className="truncate">{s.latestEvent.title}</span>
                      <span className="shrink-0 text-ink-3">· {s.latestEvent.date.slice(5)}</span>
                    </>
                  ) : latest ? (
                    <>
                      <span className="truncate">{latest.title}</span>
                      <span className="shrink-0 text-ink-3">· {ago(latest.at)}</span>
                    </>
                  ) : (
                    <span className="text-ink-3">还没有新素材 · 上次检查 {ago(s.lastMatchAt)}</span>
                  )}
                </div>}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-ink-3">
                  <span className="break-all rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent">
                    <TopicName id={s.topicId} />
                  </span>
                  {product ? <span>正式发布与更正</span> : (
                    <><span>{s.nodeCount} 个节点</span><span>·</span><span>{s.itemCount} 篇报道</span></>
                  )}
                  {!s.watch && s.missCount > 0 && s.status === 'active' && (
                    <span className={s.missCount >= 3 ? 'text-alert/80' : 'text-amber-700/80'}>
                      · 连续 {s.missCount} 次无新进展
                    </span>
                  )}
                </div>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {product ? (
                  <button className="rounded-md px-2 py-1 text-[11px] font-medium text-accent hover:bg-accent-soft"
                    aria-expanded={expanded} onClick={toggleHistory}>
                    {expanded ? '收起历史' : '发布历史'}
                  </button>
                ) : s.nodeCount > 0 && (
                  <button
                    onClick={() => void openTimeline(s)}
                    className="rounded-md px-2 py-1 text-[10.5px] font-medium text-accent hover:bg-accent-soft"
                  >
                    时间线
                  </button>
                )}
                {!product && <button
                  onClick={() => onOpen(s)}
                  disabled={!s.itemId && !s.eventKey}
                  className="rounded-md px-2 py-1 text-[10.5px] text-ink-3 hover:bg-cream hover:text-ink disabled:opacity-40"
                >
                  评论
                </button>}
                {s.status === 'active' ? (
                  <button
                    onClick={() => void setStatus(s.id, 'paused')}
                    className="rounded-md px-2 py-1 text-[10.5px] text-ink-3 hover:bg-cream hover:text-ink"
                  >
                    暂停
                  </button>
                ) : (
                  <button
                    onClick={() => void setStatus(s.id, 'active')}
                    className="rounded-md px-2 py-1 text-[10.5px] text-accent hover:bg-accent-soft"
                  >
                    继续
                  </button>
                )}
                {s.status !== 'archived' && (
                  <button
                    onClick={() => void setStatus(s.id, 'archived')}
                    className="rounded-md px-2 py-1 text-[10.5px] text-ink-3 hover:bg-alert/10 hover:text-alert"
                  >
                    {s.watch ? '结束' : '放弃'}
                  </button>
                )}
              </div>
            </div>
            <div className="mt-2 space-y-1.5 pl-3.5 text-[11.5px] leading-5 text-ink-2">
              {product && <EvidenceSource sourceName={product.repo} url={'https://github.com/' + product.repo + '/releases'} />}
              {!product && s.status !== 'archived' && <WatchControl target={{ story: s, sources }} judgment={s.judgment} />}
              {!product && s.watch && required.size > 0 && (
                <p className="break-words">{s.watch.criticalSourceIds?.length ? '关键来源' : '原始来源'} · {[...required].map(id => names.get(id) ?? id).join('、')}</p>
              )}
              {s.judgment && <p className="break-words">我的判断 · {s.judgment}</p>}
              {s.watch && <WatchCheck story={s} />}
              {s.watch && latest && latest.at > s.createdAt && (latest.title !== recent?.evidence.title || latest.at !== recent.at) && (
                <p className="break-words">最近材料 · {storyTime.format(latest.at)} · {latest.title} <EvidenceSource {...latest} /></p>
              )}
              {s.watch?.mode === 'counter' && !s.judgment && (
                <p className="text-amber-800">原判断已移除，请重新保存判断或调整提醒方式</p>
              )}
              {s.coverageWarning && <p className="text-amber-800">覆盖不全 · {s.coverageWarning}</p>}
              <PendingUpdates story={s} />
              {recent && !pendingKeys.has(storyUpdateKey(recent)) && <StoryUpdateView update={recent} />}
              {s.hasEarlier && <EarlierUpdates id={s.id} pendingKeys={pendingKeys} />}
              {product && <ProductRecheck story={s} readChecks={api?.checkHistory} focusRequest={focusStory?.id === s.id ? focusStory : undefined} />}
              {product && expanded && <ProductHistory id={s.id} />}
            </div>
          </li>
          )
        })}
      </ul>
    </div>
  )
}
