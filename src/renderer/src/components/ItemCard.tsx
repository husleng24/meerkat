import { useState } from 'react'
import type { BriefItem, BriefLink } from '../lib/parseBrief'
import type { BriefTraceEntryPayload, DecisionNotePayload } from '../lib/ipc-types'
import type { DecisionDraft } from '../lib/useDecisions'
import { CLAIM_LABEL, classifyClaim } from '../../../app/trust'
import { WatchControl } from './WatchControl'
import { useWatchCoverage } from '../lib/useWatchCoverage'

/**
 * 同一来源常被引用多次（模型给的是不同 URL）。
 * 直接并排渲染会变成 "TechCrunch TechCrunch TechCrunch"，
 * 所以按来源名归组、只保留一个可点链接，用 ×N 表达次数。
 */
function groupLinks(links: BriefLink[]): Array<{ label: string; url: string; count: number }> {
  const byLabel = new Map<string, { label: string; url: string; count: number }>()
  for (const l of links) {
    const hit = byLabel.get(l.label)
    if (hit) hit.count += 1
    else byLabel.set(l.label, { label: l.label, url: l.url, count: 1 })
  }
  return [...byLabel.values()]
}

interface Props {
  item: BriefItem
  /** 这期引用到的来源证据；旧简报没有 */
  trace?: BriefTraceEntryPayload
  /** 用户写下的判断；没有就是还没判断过 */
  decision?: DecisionNotePayload
  tracking?: { topicId: string; itemId: string }
  initialDraft?: DecisionDraft
  isCurrentDraft?: (draft: DecisionDraft) => boolean
  onDraftChange?: (draft?: DecisionDraft) => void
  onSaveDecision?: (note: string) => Promise<{ ok: boolean; error?: string }>
  onRemoveDecision?: () => Promise<void>
  selected: boolean
  saved: boolean
  hidden: boolean
  read: boolean
  lead?: boolean
  onSelect: () => void
  onToggleSave?: () => void
  onToggleHide?: () => void
  onOpen: () => void
  onRead?: () => void
  /** 有 itemId 时才给评论入口 */
  onComment?: (topicId?: string) => void
}

/**
 * 一条简报。
 *
 * 悬浮卡片：白底 + 1px 边框定轮廓，悬停时加一层很淡的靛蓝投影并上浮 1px。
 * 选中态用靛蓝描边 + 浅底，不用左侧色条——色条是廉价的强调。
 */
export function ItemCard({
  item,
  trace,
  decision,
  tracking,
  initialDraft,
  isCurrentDraft,
  onDraftChange,
  onSaveDecision,
  onRemoveDecision,
  selected,
  saved,
  hidden,
  read,
  lead = false,
  onSelect,
  onToggleSave,
  onToggleHide,
  onOpen,
  onRead,
  onComment
}: Props): React.JSX.Element {
  const [draft, setDraft] = useState(initialDraft)
  const [decisionError, setDecisionError] = useState('')
  const coverage = useWatchCoverage(tracking, 'lazy')
  const topicId = coverage.selected?.id ?? tracking?.topicId

  const updateDraft = (note: string | undefined): void => {
    const next = note === undefined ? undefined : { note }
    setDraft(next)
    onDraftChange?.(next)
    setDecisionError('')
  }

  const submitDecision = async (): Promise<void> => {
    if (!draft || !onSaveDecision) return
    const note = draft.note.trim()
    if (!note) {
      setDecisionError('写一句你的判断')
      return
    }
    const r = await onSaveDecision(note)
    if (isCurrentDraft && !isCurrentDraft(draft)) return
    if (r.ok) {
      updateDraft(undefined)
    } else {
      setDecisionError(r.error ?? '保存失败')
    }
  }

  const claim = classifyClaim(item.title, item.body)
  const claimStyle =
    claim === 'rumor'
      ? 'bg-red-50 text-red-700'
      : claim === 'inference'
        ? 'bg-amber-50 text-amber-700'
        : 'bg-cream text-ink-2'

  if (hidden) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-rule bg-white/60 px-4 py-2.5 text-[12px] text-ink-3">
        <span className="truncate">已隐藏 · {item.title}</span>
        <button onClick={onToggleHide} className="ml-auto shrink-0 font-medium text-accent hover:underline">
          撤销
        </button>
      </div>
    )
  }

  return (
    <article
      id={`item-${item.key}`}
      data-item-id={tracking?.itemId}
      data-item-title={item.title}
      data-topic-id={topicId}
      onClick={onSelect}
      className={[
        'card card-hover group relative cursor-default px-[18px]',
        // 选中态要"一眼看到"：加一圈 3px 的靛蓝光晕，不改边框宽度（避免布局抖动）
        selected ? 'border-accent bg-accent-soft/45 shadow-[0_0_0_3px_rgba(79,70,229,0.14)]' : '',
        lead ? 'py-[18px]' : 'py-[15px]'
      ].join(' ')}
    >
      <h3
        className={[
          'max-w-[62ch] font-bold leading-[1.55] tracking-[-0.015em] transition-colors',
          lead ? 'text-[15.5px]' : 'text-[15px]',
          read ? 'text-ink-2' : 'text-ink'
        ].join(' ')}
      >
        {item.title}
      </h3>

      <p
        className={[
          'mt-1.5 max-w-[66ch] leading-[1.75] text-[#39424f]',
          lead ? 'text-[14px]' : 'text-[13.8px]'
        ].join(' ')}
      >
        {item.body}
      </p>

      <footer className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-3">
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] ${claimStyle}`}
          title="按措辞规则标注，不等于事实核查；传闻/推断请回看来源"
        >
          {CLAIM_LABEL[claim]}
        </span>
        {item.links.length > 0 && (
          <span className="rounded-full bg-cream px-2 py-0.5 tabular-nums text-ink-2">{item.links.length} 源</span>
        )}
        <span className="flex flex-wrap items-center gap-x-2.5">
          {groupLinks(item.links).map((l) => (
            <a
              key={l.label}
              href={l.url}
              target="_blank"
              rel="noreferrer"
              onClick={onRead}
              className="text-accent/90 hover:text-accent hover:underline"
            >
              {l.count > 1 ? `${l.label} ×${l.count}` : l.label}
            </a>
          ))}
        </span>
        <span className="ml-auto flex items-center gap-3">
          {onComment && (
            <IconButton label="评论 · @agent 整理时间线" onClick={() => onComment(topicId)}>
              💬
            </IconButton>
          )}
          <span className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            {onToggleSave && (
              <IconButton label={saved ? '取消收藏' : '收藏 (s)'} active={saved} onClick={onToggleSave}>
                {saved ? '★' : '☆'}
              </IconButton>
            )}
            <IconButton label="打开原文 (o)" onClick={onOpen}>
              ↗
            </IconButton>
            {onToggleHide && (
              <IconButton label="隐藏 (h)" onClick={onToggleHide}>
                ✕
              </IconButton>
            )}
          </span>
          {saved && <span className="font-medium text-accent/80">★ 已收藏</span>}
          {read && <span className="text-accent/70">已读</span>}
          {item.dateLabel && <span className="tabular-nums tracking-[0.04em]">{item.dateLabel}</span>}
        </span>
      </footer>

      {trace && (
        <details
          className="mt-2 border-t border-cream/70 pt-2 text-[11px] leading-5 text-ink-2"
          onClick={(e) => {
            e.stopPropagation()
            onSelect()
          }}
        >
          <summary className="cursor-pointer select-none text-ink-2 hover:text-ink">来源依据</summary>
          <p className="mt-1.5">
            {trace.sourceName}（{tierLabel(trace.tier)}）· {relativeTime(trace.publishedAt)}
            {trace.alsoIn.length > 0
              ? ` · 另有 ${trace.alsoIn.length} 个来源合并：${trace.alsoIn.join('、')}`
              : ' · 单一来源'}
          </p>
          <p className="mt-0.5 text-ink-2">这是它进入候选池的来源；最终取舍由本期编辑重点决定。</p>
        </details>
      )}

      {(onSaveDecision || decision || tracking) && (
        <div
          className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-t border-cream/70 pt-2 text-[11px] leading-5 text-ink-2"
          onClick={(e) => e.stopPropagation()}
        >
          {draft ? (
            <div className="w-full">
              <textarea
                autoFocus
                rows={2}
                maxLength={2000}
                value={draft.note}
                onChange={(e) => updateDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') updateDraft(undefined)
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submitDecision()
                }}
                placeholder="我的判断：这件事会改变什么？我准备做什么？"
                className="w-full resize-y rounded-lg border border-accent/40 bg-white px-2.5 py-1.5 text-[11.5px] leading-relaxed outline-none"
              />
              <div className="mt-1 flex items-center gap-2">
                <button
                  onClick={() => void submitDecision()}
                  className="rounded bg-ink px-2 py-1 text-[10.5px] text-paper hover:opacity-90"
                >
                  保存判断
                </button>
                <button onClick={() => updateDraft(undefined)} className="text-[10.5px] text-ink-3 hover:text-ink">
                  取消
                </button>
                {decision && onRemoveDecision && (
                  <button
                    onClick={() => {
                      void onRemoveDecision()
                      updateDraft(undefined)
                    }}
                    className="ml-auto text-[10.5px] text-ink-3 hover:text-alert"
                  >
                    删除
                  </button>
                )}
                {decisionError && <span className="text-alert">{decisionError}</span>}
              </div>
            </div>
          ) : decision ? (
            <div className="flex w-full items-start gap-2">
              <span className="shrink-0 font-medium text-accent">我的判断</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap text-ink-2">{decision.note}</span>
              <button
                onClick={() => updateDraft(decision.note)}
                className="shrink-0 text-[10.5px] text-ink-3 hover:text-accent"
              >
                编辑
              </button>
            </div>
          ) : (
            <button
              onClick={() => updateDraft('')}
              className="text-[10.5px] text-ink-3 hover:text-accent"
            >
              ＋ 记下我的判断
            </button>
          )}
          {tracking && !draft && <WatchControl key={tracking.topicId} target={tracking} coverage={coverage} judgment={decision?.note} />}
        </div>
      )}
    </article>
  )
}

function tierLabel(tier: number): string {
  if (tier === 1) return '官方/一手'
  if (tier === 2) return '行业媒体'
  if (tier === 3) return '社区'
  if (tier === 4) return '聚合'
  return '来源'
}

function relativeTime(ts: number | undefined): string {
  if (ts === undefined) return '时间未知'
  const hours = Math.max(0, (Date.now() - ts) / 3_600_000)
  if (hours < 1) return '刚刚'
  if (hours < 24) return `${Math.floor(hours)} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

function IconButton({
  children,
  label,
  active,
  onClick
}: {
  children: React.ReactNode
  label: string
  active?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={[
        'grid h-6 w-6 place-items-center rounded-md text-[12px] transition-colors',
        active ? 'bg-accent-soft text-accent' : 'text-ink-3 hover:bg-cream hover:text-ink'
      ].join(' ')}
    >
      {children}
    </button>
  )
}
