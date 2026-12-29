import { useState } from 'react'
import type { BriefItem } from '../lib/parseBrief'
import type { DecisionEditor, useDecisions } from '../lib/useDecisions'
import type { readingEvidence } from '../../../app/brief-cards'
import { replaceLinks } from '../../../app/brief-links'
import { briefDay } from '../../../app/brief-identity'
import { classifyClaim } from '../../../app/trust'
import { WatchControl } from './WatchControl'
import { useWatchCoverage } from '../lib/useWatchCoverage'

type Evidence = ReturnType<typeof readingEvidence>

interface Props {
  item: BriefItem
  evidence: Evidence
  decisions?: ReturnType<typeof useDecisions>
  topicId?: string
  selected: boolean
  /** Undefined until first opened. Collapsing preserves watch drafts and in-flight requests. */
  expanded: boolean | undefined
  saved: boolean
  hidden: boolean
  read: boolean
  onSelect: () => void
  onToggle: () => void
  onToggleSave?: () => void
  onToggleHide?: () => void
  onRead?: () => void
  onComment?: (itemId: string, title: string, topicId: string) => void
  onOpenStory?: (id: string) => void
}

const linkStyle = 'text-accent hover:underline underline-offset-2'

function DraftStatus({ draft, pending }: Pick<DecisionEditor, 'draft' | 'pending'>) {
  if (!draft) return null
  if (pending) return <span role="status">{pending === 'save' ? '判断保存中' : '判断删除中'}</span>
  if (draft.error) return (
    <span role="alert" className="text-alert" title={draft.error.message}>
      {draft.error.action === 'save' ? '判断保存失败' : '判断删除失败'} · 展开重试
    </span>
  )
  return <span className="text-amber-800">判断未保存</span>
}

function ReadingMeta({ item, evidence }: Pick<Props, 'item' | 'evidence'>) {
  const { primary, links, missing } = evidence
  const claim = classifyClaim(item.title, item.body)
  const published = primary?.publishedAt
  const date = published !== undefined && Number.isFinite(new Date(published).getTime()) ? briefDay(published).date : ''
  const source = primary?.sourceName || links[0]?.label
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] font-normal leading-5 text-ink-2">
      {source && <span className="max-w-[22ch] truncate" title={source}>{source}</span>}
      {date && <time dateTime={date} title={date + ' 发布'} className="tabular-nums text-ink-3">{date.slice(5)}</time>}
      {claim !== 'fact' && (
        <span className={claim === 'rumor' ? 'text-red-700' : 'text-amber-800'} title="按措辞识别，请核对原文">
          {claim === 'rumor' ? '传闻' : '含推测'}
        </span>
      )}
      {(!primary || missing > 0) && (
        <span className="text-amber-800">{primary ? '部分链接缺少来源证据' : '缺少来源证据'}</span>
      )}
    </span>
  )
}

function Sources({ evidence, onRead }: Pick<Props, 'evidence' | 'onRead'>) {
  const { links, entries } = evidence
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-ink-2">{links.length ? '原文' : '没有可核对的原文链接'}</span>
        {links.map(({ label, url }, i) => (
          <a key={url} href={url} target="_blank" rel="noreferrer" onClick={onRead} className={linkStyle}>
            {links.length > 1 && (i + 1) + '. '}{label || url} ↗
          </a>
        ))}
      </div>
      {entries.length > 0 && (
        <details className="mt-2 leading-5 text-ink-2">
          <summary className="w-fit cursor-pointer hover:text-ink">来源依据</summary>
          {entries.map(entry => (
            <div key={entry.itemId} className="mt-1.5 border-l-2 border-rule pl-2">
              <p className="text-ink">{entry.title}</p>
              <p>{entry.sourceName}（{tierLabel(entry.tier)}）{entry.alsoIn.length > 0 && ' · 合并报道 ' + entry.alsoIn.join('、')}</p>
            </div>
          ))}
        </details>
      )}
    </>
  )
}

export function ItemCard({
  item, evidence, decisions, topicId, selected, expanded, saved, hidden, read,
  onSelect, onToggle, onToggleSave, onToggleHide, onRead, onComment, onOpenStory
}: Props): React.JSX.Element {
  const { reports, direct, incomplete } = evidence.scope
  const [chosen, setChosen] = useState('')
  const report = direct ?? reports.find(r => r.itemId === chosen)
  const title = !direct && report ? report.label : item.title
  const editor = report && decisions?.(report.itemId, item.key)
  const tracking = topicId && report ? { topicId, itemId: report.itemId } : undefined
  const coverage = useWatchCoverage(tracking, 'lazy')
  const selectedTopic = coverage.selected?.id ?? tracking?.topicId
  const picker = !direct && reports.length > 0 && (
    <label className="flex min-w-0 max-w-full items-center gap-2">
      <span className="shrink-0">关联报道</span>
      <select aria-label="关联报道" className="min-w-0 truncate rounded-md border border-rule bg-white px-2 py-1 text-ink"
        value={report?.itemId ?? ''} onChange={e => {
          coverage.clear()
          setChosen(e.target.value)
        }}>
        <option value="">选择报道后跟踪、记录判断或评论</option>
        {reports.map((r, index) => <option key={r.itemId} value={r.itemId}>{index + 1}. {r.label}</option>)}
      </select>
    </label>
  )

  if (hidden) {
    return (
      <div className="flex items-center gap-2 px-4 py-2.5 text-xs text-ink-3">
        <span className="truncate">已隐藏 · {item.title}</span>
        <button onClick={onToggleHide} className="ml-auto shrink-0 text-accent hover:underline">撤销</button>
      </div>
    )
  }

  return (
    <article
      id={`item-${item.key}`}
      aria-current={selected || undefined}
      data-item-id={tracking?.itemId}
      data-item-title={title}
      data-topic-id={selectedTopic}
      onClick={onSelect}
      onFocus={onSelect}
      className="[overflow-wrap:anywhere] aria-[current=true]:bg-accent-soft/65"
    >
      <h3>
        <button
          type="button"
          aria-expanded={expanded ?? false}
          onClick={onToggle}
          className={`flex w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-offset-[-2px] ${selected ? '' : 'hover:bg-accent-soft/35'}`}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-0.5 @min-[570px]:flex-row @min-[570px]:items-baseline @min-[570px]:justify-between">
            <span className={`text-[14.5px] leading-[1.55] ${expanded ? 'font-medium' : 'font-normal'} ${read ? 'text-ink-2' : 'text-ink'}`}>
              {item.title}
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] leading-5 @min-[570px]:shrink-0 @min-[570px]:max-w-[45%]">
              {saved && <span aria-label="已收藏" className="text-accent">★</span>}
              {!expanded && editor && <DraftStatus draft={editor.draft} pending={editor.pending} />}
              <ReadingMeta item={item} evidence={evidence} />
            </span>
          </span>
          <svg aria-hidden="true" viewBox="0 0 16 16" className={`h-4 w-4 shrink-0 text-ink-3 ${expanded ? 'rotate-180' : ''}`}>
            <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" />
          </svg>
        </button>
      </h3>
      {expanded && (
        <div className="px-4 pb-3 text-xs text-ink-2">
          {item.body && <p className="mb-3 text-[14px] leading-[1.75] text-ink">{replaceLinks(item.body, (_, label) => label)}</p>}
          <Sources evidence={evidence} onRead={onRead} />
          {topicId && incomplete && (
            <p className="mt-2 text-amber-800">
              {reports.length ? '部分原文无法跟踪，请从已匹配的报道中选择。' : '无法确定对应的本地报道，暂时无法跟踪。'}
            </p>
          )}
          {editor?.draft && !direct && <p className="mt-2">关联报道 · {title}</p>}
          {editor && (
            <div className="mt-3 flex flex-wrap items-start justify-between gap-2 border-t border-rule pt-2.5 leading-5">
              <Judgment editor={editor} />
            </div>
          )}
        </div>
      )}
      <div hidden={!expanded || !!editor?.draft} className="px-4 pb-3 text-xs text-ink-2">
        {expanded !== undefined && (tracking ? (
          <WatchControl
            key={JSON.stringify([tracking.topicId, tracking.itemId])}
            target={tracking}
            coverage={coverage}
            reportPicker={picker}
            judgment={editor?.decision?.note}
            onOpenStory={onOpenStory}
          />
        ) : picker)}
        {expanded && (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {onComment && tracking && selectedTopic && <button onClick={() => onComment(tracking.itemId, title, selectedTopic)} title="评论 · @agent 整理时间线" className="hover:text-accent">评论</button>}
            {onToggleSave && <button title={saved ? "取消收藏" : "收藏 (s)"} onClick={onToggleSave} className="hover:text-accent">{saved ? '取消收藏' : '收藏'}</button>}
            {onToggleHide && <button title="隐藏 (h)" onClick={onToggleHide} className="hover:text-accent">隐藏</button>}
            {read && <span className="ml-auto">已读</span>}
          </div>
        )}
      </div>
    </article>
  )
}

function Judgment({ editor }: { editor: DecisionEditor }) {
  const { draft, decision } = editor
  return (
    <>
      {draft ? (
        <div className="w-full">
          <textarea
            autoFocus
            rows={2}
            maxLength={2000}
            value={draft.note}
            onChange={(e) => editor.edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') editor.cancel()
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void editor.save()
            }}
            placeholder="我的判断：这件事会改变什么？我准备做什么？"
            className="w-full resize-y rounded-lg border border-accent/40 bg-white px-2.5 py-1.5 text-[13px] leading-relaxed outline-none"
          />
          <div className="mt-1 flex items-center gap-2">
            <button
              disabled={editor.busy}
              onClick={() => void editor.save()}
              className="rounded bg-ink px-2 py-1 text-xs text-paper hover:opacity-90 disabled:opacity-40"
            >
              保存判断
            </button>
            <button onClick={editor.cancel} className="text-xs text-ink-3 hover:text-ink">
              取消
            </button>
            {decision && (
              <button
                disabled={editor.busy}
                onClick={() => void editor.remove()}
                className="ml-auto text-xs text-ink-3 hover:text-alert disabled:opacity-40"
              >
                删除
              </button>
            )}
            {draft.error && !editor.pending && <span role="alert" className="text-alert">{draft.error.message}</span>}
          </div>
        </div>
      ) : editor.resume ? (
        <button onClick={editor.open} className="text-xs text-accent hover:underline">
          同一条目已有草稿 · 在这里继续编辑
        </button>
      ) : decision ? (
        <div className="flex w-full items-start gap-2">
          <span className="shrink-0 font-medium text-accent">我的判断</span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap text-ink-2">{decision.note}</span>
          <button
            onClick={editor.open}
            className="shrink-0 text-xs text-ink-3 hover:text-accent"
          >
            编辑
          </button>
        </div>
      ) : (
        <button
          onClick={editor.open}
          className="text-xs text-ink-3 hover:text-accent"
        >
          ＋ 记下我的判断
        </button>
      )}
    </>
  )
}

function tierLabel(tier: number): string {
  if (tier === 1) return '官方/一手'
  if (tier === 2) return '行业媒体'
  if (tier === 3) return '社区'
  if (tier === 4) return '聚合'
  return '来源'
}
