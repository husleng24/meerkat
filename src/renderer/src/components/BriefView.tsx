import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { BriefItem, ParsedBrief } from '../lib/parseBrief'
import type { BriefData } from '../lib/useBriefData'
import type { BriefComparison } from '../lib/compareBriefs'
import type { FlagsApi } from '../lib/useFlags'
import type { useDecisions } from '../lib/useDecisions'
import type { BriefPayload } from '../lib/ipc-types'
import { ItemCard } from './ItemCard'
import { CompareStrip } from './CompareStrip'
import { renderBriefDocument } from '../lib/briefHtml'
import { evidenceByUrl, resolveHighlights, readingEvidence } from '../../../app/brief-cards'
import { coverageWarning, shortLabel } from '../../../app/no-change'
import { auditClaimCoverage, auditTrust, bindClaimCitations, type TrustAudit, type TrustItem } from '../../../app/trust'
import type { SemanticBindingPayload } from '../lib/ipc-types'

interface Props {
  brief: ParsedBrief
  trackingStatus?: React.ReactNode
  flags: FlagsApi
  urlToIds: BriefData['urlToIds']
  decisions: ReturnType<typeof useDecisions>
  trace?: BriefPayload['trace']
  kind?: BriefData['kind']
  onOpenStory?: (id: string) => void
  comparison: BriefComparison | null
  previousDate: string
  date: string
  period: BriefData['period']
  /** Omit when viewing an archived edition. */
  onRefresh?: () => void
  refreshing?: boolean
  topicName?: string
  topicId?: string
  /** Fallback for sharing an edition without parsed items. */
  rawMarkdown?: string
}

// Only compact known publication notices. Keep older and custom warnings intact.
function editionNotice(trace: Props['trace']) {
  if (!trace?.notice || trace.reusedSources !== undefined) return { notice: trace?.notice }
  const { notice, failedSources, sourceCount } = trace
  const added = trace.kind === 'short' && trace.candidates ? trace.candidates : undefined
  const label = added && shortLabel(added)
  if (!failedSources) return notice === label ? { added } : { notice }
  if (sourceCount === undefined) return { notice }
  const warning = coverageWarning(failedSources, sourceCount)
  if (notice !== (label ? `${warning} · ${label}` : warning)) return { notice }
  return { added, failures: failedSources, notice: `覆盖不全 · ${sourceCount} 个信息源中有 ${failedSources} 个抓取失败` }
}

function sourceWarning(audit: TrustAudit) {
  if (audit.unsupported === null) return '旧简报无来源证据'
  if (audit.unsupported) return `${audit.unsupported} 条缺少来源证据`
  if (audit.partial) return '部分链接缺少来源证据'
  if (audit.sources === 1 && audit.topShare === 100) return `仅来自 ${audit.topSource}`
  if (audit.topShare >= 60) return `引用 ${audit.sources} 个来源 · ${audit.topSource} 占 ${audit.topShare}%`
  return ''
}

function readMeta(meta: string) {
  return {
    window: /(?:覆盖|回看)最近\s*\d+\s*小时/.exec(meta)?.[0].replace('覆盖最近', '近'),
    sources: /(\d+)\s*个信息源/.exec(meta)?.[1],
    picked: /精选\s*(\d+)\s*条/.exec(meta)?.[1]
  }
}

const editionDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC'
})
const editionMethod = { model: '模型整理', aggregate: '本地聚合', short: '本地简讯', preview: '本地预览', 'no-change': '', incomplete: '' }
const editionHeading = { history: '历史简报', today: '今日简报', latest: '最新简报' }

/** Key by edition revision so open panels, sharing and model results stay with their own brief. */
export function BriefView({
  brief,
  trackingStatus,
  flags,
  urlToIds,
  decisions,
  trace,
  kind = trace?.kind,
  onOpenStory,
  comparison,
  previousDate,
  date,
  period,
  onRefresh,
  refreshing = false,
  topicName,
  topicId,
  rawMarkdown = ''
}: Props): React.JSX.Element {
  const day = Date.parse(date)
  const dateLine = Number.isFinite(day) ? editionDate.format(day) : date || brief.title
  const allItems = useMemo(() => brief.sections.flatMap((s) => s.items), [brief])
  const highlights = useMemo(() => resolveHighlights(brief.highlights, allItems), [brief.highlights, allItems])
  const { idOf } = flags
  const evidence = useMemo(() => evidenceByUrl(trace), [trace])
  const [cursor, setCursor] = useState<number>()
  const [expanded, setExpanded] = useState<Map<string, boolean>>(() => new Map())
  function toggleCard(key: string) {
    setExpanded(current => new Map(current).set(key, !current.get(key)))
  }
  const [panel, setPanel] = useState<'actions' | 'sources' | 'compare' | null>(null)
  const actionsId = useId()
  const more = useRef<HTMLButtonElement>(null)
  const cards = useMemo(() => new Map(allItems.map((item, index) => [item.key, {
    index, item, evidence: readingEvidence(item, evidence, urlToIds, idOf(item.key))
  }])), [allItems, evidence, urlToIds, idOf])
  const audit = useMemo(() => {
    const items: TrustItem[] = Array.from(cards.values(), ({ item, evidence }) => ({
      title: item.title,
      body: item.body,
      sourceNames: evidence.sourceNames,
      hasTrace: !!evidence.primary,
      missingLinks: evidence.missing
    }))
    return auditTrust(items, !!trace)
  }, [cards, trace])
  const claimCoverage = useMemo(
    () =>
      auditClaimCoverage(
        allItems.map((item) => ({ text: item.body || item.title, hasLink: item.links.length > 0 }))
      ),
    [allItems]
  )
  const claimCitations = useMemo(
    () =>
      allItems.flatMap((item) =>
        bindClaimCitations({ title: item.title, body: item.body, links: item.links }).map((claim, index) => ({
          ...claim,
          id: `${item.key}-${index}`,
          candidates: item.links
        }))
      ),
    [allItems]
  )

  const semanticBind = async (): Promise<void> => {
    const api = window.meerkat?.claims
    if (!api) return
    setSemanticBusy(true)
    setSemanticMsg('')
    try {
      const payload = claimCitations.slice(0, 100).map((c) => ({
        id: c.id,
        text: c.text,
        candidates: c.candidates.map((l) => ({ name: l.label, url: l.url }))
      }))
      const r = await api.semanticBind(payload)
      if (!r.ok) {
        setSemanticMsg(r.error ?? '语义核对失败')
        return
      }
      const next: Record<string, SemanticBindingPayload> = {}
      for (const binding of r.bindings ?? []) next[binding.id] = binding
      setSemantic(next)
      setSemanticMsg(`已核对 ${r.bindings?.length ?? 0} 条（模型语义判断）`)
    } finally {
      setSemanticBusy(false)
    }
  }
  const [shareUrl, setShareUrl] = useState('')
  const [shareBusy, setShareBusy] = useState(false)
  const [shareMsg, setShareMsg] = useState('')
  const [semantic, setSemantic] = useState<Record<string, SemanticBindingPayload>>({})
  const [semanticBusy, setSemanticBusy] = useState(false)
  const [semanticMsg, setSemanticMsg] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const active = useRef(false)

  const startShare = async (): Promise<void> => {
    const api = window.meerkat?.share
    if (!api) {
      setShareMsg('预览模式下不可用')
      return
    }
    setShareBusy(true)
    setShareMsg('')
    try {
      const doc = renderBriefDocument(brief, dateLine, rawMarkdown)
      const r = await api.start({ title: brief.title, html: doc.html })
      if (!active.current) return
      if (!r.ok || !r.url) {
        setShareMsg(r.error ?? '分享失败')
        return
      }
      setShareUrl(r.url)
      try {
        await navigator.clipboard.writeText(r.url)
        setShareMsg('链接已复制，手机与电脑需在同一 Wi-Fi')
      } catch {
        setShareMsg('链接已生成，请手动复制')
      }
    } finally {
      setShareBusy(false)
    }
  }

  const stopShare = async (): Promise<void> => {
    await window.meerkat?.share?.stop()
    setShareUrl('')
    setShareMsg('已停止分享')
  }

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      void window.meerkat?.share?.stop()
    }
  }, [])

  const jumpTo = useCallback((index: number) => {
    const item = allItems[index]
    if (!item) return
    setCursor(index)
    const card = listRef.current?.querySelector<HTMLElement>(`#card-${item.key}`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [allItems])

  function jumpToCard(key: string) {
    const index = cards.get(key)?.index
    if (index === undefined) return
    // The scroll target must have its expanded height before centering.
    if (!flags.of(idOf(key)).isHidden && !expanded.get(key)) {
      flushSync(() => toggleCard(key))
    }
    jumpTo(index)
  }

  const openFirstLink = useCallback(
    (key: string) => {
      const it = allItems.find((i) => i.key === key)
      const url = it?.links[0]?.url
      if (!url) return
      window.open(url, '_blank', 'noopener,noreferrer')
      flags.markRead(flags.idOf(key))
    },
    [allItems, flags]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"]'))) return
      const index = cursor ?? 0
      const current = allItems[index]
      if (!current) return

      switch (e.key) {
        case 'j': {
          e.preventDefault()
          jumpTo(Math.min(index + 1, allItems.length - 1))
          break
        }
        case 'k': {
          e.preventDefault()
          jumpTo(Math.max(index - 1, 0))
          break
        }
        case 'g':
          jumpTo(0)
          break
        case 'G':
          jumpTo(allItems.length - 1)
          break
        case 's':
          flags.toggle(flags.idOf(current.key), 'isSaved')
          break
        case 'o':
          openFirstLink(current.key)
          break
        case 'h':
          flags.toggle(flags.idOf(current.key), 'isHidden')
          break
        case 'm':
          flags.toggle(flags.idOf(current.key), 'isRead')
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [allItems, cursor, jumpTo, flags, openFirstLink])

  const meta = readMeta(brief.meta)
  const today = period === 'today'
  const year = today ? /^\d+年/.exec(dateLine)?.[0] ?? '' : ''
  const { added, notice, failures } = editionNotice(trace)
  const retry = notice && trace?.failedSources ? onRefresh : undefined
  const canCompare = comparison && comparison.yesterdayTotal > 0
  const warning = sourceWarning(audit)
  const method = kind && editionMethod[kind]
  const sourceButton = (
    <button
      type="button"
      className={`brief-source brief-disclosure ${warning ? 'text-amber-800' : ''}`}
      title={warning ? '查看来源与引用' : undefined}
      aria-label={warning ? `${warning}，来源与引用` : '来源与引用'}
      aria-expanded={panel === 'sources'}
      onClick={() => setPanel(panel === 'sources' ? 'actions' : 'sources')}
    >
      <span>{warning || '来源与引用'}</span>
    </button>
  )

  return (
    <div ref={listRef} className="mx-auto max-w-[780px] px-9 pb-16 pt-3 max-[760px]:px-[22px] @container">
      <header className="mb-2 text-[12px] leading-5 text-ink-2" onKeyDown={event => {
        if (event.key !== 'Escape' || !panel) return
        event.preventDefault()
        setPanel(null)
        more.current?.focus()
      }}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h1 className={today ? 'sr-only' : 'text-[16px] font-semibold text-ink'}>
            {editionHeading[period]}
          </h1>
          <time dateTime={date || undefined} title={dateLine}
            className={today ? 'text-[16px] font-semibold leading-6 text-ink' : ''}>
            {year && <span className="sr-only">{year}</span>}
            {dateLine.slice(year.length).replace('日周', '日 周')}
          </time>
          {trackingStatus}
          {method && kind !== 'model' && added === undefined && <span>{method}</span>}
          {added !== undefined && <span role="status">简讯新增 {added} 条</span>}
          <div className="ml-auto flex min-w-0 items-center gap-3 [overflow-wrap:anywhere]">
            {warning && sourceButton}
            {refreshing && !panel && <span role="status">更新中…</span>}
            <button type="button" ref={more} aria-expanded={!!panel} aria-controls={actionsId}
              onClick={() => setPanel(panel ? null : 'actions')}
              aria-describedby={failures && !panel ? actionsId + '-gap' : undefined}
              aria-label="简报详情与操作" title={panel ? '收起简报详情' : '简报详情与操作'}
              className="flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-2 rounded-md hover:bg-rule/70 aria-expanded:bg-rule">
              {failures && !panel && <span id={actionsId + '-gap'} className="pl-1 text-amber-800" role="status">{failures} 个信息源抓取失败</span>}
              <svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" fill="currentColor">
                <circle cx="4" cy="10" r="1.45" />
                <circle cx="10" cy="10" r="1.45" />
                <circle cx="16" cy="10" r="1.45" />
              </svg>
            </button>
          </div>
        </div>
        <div id={actionsId} hidden={!panel}>
          {panel && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 py-2">
              <div className="brief-facts">
                {topicName && <span>{topicName}</span>}
                {meta.window && <span>{meta.window}</span>}
                {meta.picked && <span>精选 {meta.picked} 条</span>}
              </div>
              <div className="brief-actions">
                {!warning && sourceButton}
                {canCompare && (
                  <button type="button" className="brief-disclosure" aria-expanded={panel === 'compare'}
                    onClick={() => setPanel(panel === 'compare' ? 'actions' : 'compare')}>
                    与上期对比
                  </button>
                )}
                <button onClick={() => void startShare()} disabled={shareBusy} title="生成手机可读的临时链接">
                  {shareBusy ? '生成中…' : '手机阅读'}
                </button>
                {onRefresh && !retry && (
                  <button onClick={onRefresh} disabled={refreshing} title="立即采集并重新生成今天的简报（约 1–2 分钟）">
                    {refreshing ? '更新中…' : '更新'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        {flags.error && (
          <p role="alert" className="my-3 rounded-lg bg-alert/10 px-4 py-3 text-[12px] text-alert">{flags.error}</p>
        )}
        {notice && (!failures || panel) && (
          <div role="status" className="mt-1 flex flex-wrap items-baseline gap-x-3 text-amber-800 [overflow-wrap:anywhere]">
            <span>{notice}</span>
            {retry && (
              <button className="py-1 text-ink-2 underline decoration-ink-3/50 underline-offset-4 hover:text-ink disabled:opacity-50"
                onClick={retry} disabled={refreshing} title="重新采集本主题并生成今天的简报">
                {refreshing ? '检查中…' : '重新检查'}
              </button>
            )}
          </div>
        )}
        {shareUrl && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft px-3 py-2 text-[11px] text-ink-2">
            <span className="font-medium text-accent">手机阅读</span>
            <a href={shareUrl} target="_blank" rel="noreferrer" className="min-w-0 break-all text-ink underline underline-offset-2">
              {shareUrl}
            </a>
            <button
              onClick={() => void navigator.clipboard.writeText(shareUrl)}
              className="ml-auto rounded border border-accent/30 px-2 py-0.5 text-[10.5px] hover:bg-white"
            >
              复制链接
            </button>
            <button onClick={() => void stopShare()} className="rounded border border-accent/30 px-2 py-0.5 text-[10.5px] hover:bg-white">
              停止
            </button>
          </div>
        )}
        {shareMsg && !shareUrl && <p className="mb-3 text-[10.5px] text-ink-3">{shareMsg}</p>}

        {panel === 'sources' && (
          <section className="mt-2 mb-1 rounded-xl border border-rule bg-white p-4 text-[12px] text-ink-2 [overflow-wrap:anywhere]">
            <h2 className="mb-2 text-[13px] font-semibold text-ink">来源与引用</h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2">
              {kind === 'model' && <span>{method}</span>}
              {meta.sources && <span>成功采集 {meta.sources} 个信息源</span>}
              <span title="按来源名去重，单一来源占比达到 60% 时提示集中">
                引用 <strong className="font-semibold">{audit.sources}</strong> 个来源
                {audit.topSource ? ` · ${audit.topSource} ${audit.topShare}%` : ''}
                {audit.topShare >= 60 && <span className="ml-1 text-amber-700">集中</span>}
              </span>
              <span>按措辞识别 · 含推测 {audit.inference} · 传闻 {audit.rumor}，请核对原文</span>
              <span title="正文句子沿用条目链接，仍需核对原文">
                正文引用覆盖 {claimCoverage.rate}% · {claimCoverage.cited}/{claimCoverage.claims} 句
              </span>
              {brief.highlights.length > 0 && <span>速览 {brief.highlights.length} 条，未逐条绑定来源</span>}
              <span title="未保存来源证据的条目数量和占比">
                {audit.unsupported === null
                  ? '旧简报无来源证据'
                  : `缺少来源证据 ${audit.unsupported}/${audit.total} · ${audit.unsupportedRate ?? 0}%`}
                {audit.partial > 0 && ` · 另有 ${audit.partial} 条的部分链接缺少来源证据`}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3">
              <h3 className="font-semibold text-ink">每句引用明细</h3>
              <button
                onClick={() => void semanticBind()}
                disabled={semanticBusy || claimCitations.length === 0}
                className="py-1 text-accent hover:underline disabled:opacity-40"
              >
                {semanticBusy ? '语义核对中…' : '语义核对（模型）'}
              </button>
            </div>
            {semanticMsg && <p role="status">{semanticMsg}</p>}
            <div className="mt-2 max-h-[260px] space-y-1.5 overflow-y-auto pr-1">
              {claimCitations.length === 0 && <p>这一期没有可拆分的断言。</p>}
              {claimCitations.map((claim) => {
                const semanticRow = semantic[claim.id]
                const sources =
                  semanticRow && semanticRow.sources.length > 0
                    ? semanticRow.sources.map((url) => ({
                        name: claim.candidates.find((c) => c.url === url)?.label ?? url,
                        url
                      }))
                    : claim.sources
                const label = semanticRow
                  ? semanticRow.sources.length > 0
                    ? `语义 ${Math.round(semanticRow.confidence * 100)}%`
                    : '语义无匹配'
                  : sources.length === 0
                    ? '无来源'
                    : claim.direct
                      ? '直接'
                      : '条目级'
                return (
                  <div key={claim.id} className="flex gap-2 border-t border-rule/70 pt-1.5 first:border-t-0">
                    <span
                      className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 self-start text-[11px] ${
                        sources.length === 0
                          ? 'bg-red-50 text-red-700'
                          : semanticRow
                            ? 'bg-violet-50 text-violet-700'
                            : claim.direct
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-cream text-ink-2'
                      }`}
                    >
                      {label}
                    </span>
                    <div className="min-w-0">
                      <p className="leading-5 text-ink-2">{claim.text}</p>
                      {sources.length > 0 && (
                        <p className="mt-0.5 flex flex-wrap gap-x-2">
                          {sources.map((s) => (
                            <a key={`${s.name}-${s.url}`} href={s.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                              {s.name}
                            </a>
                          ))}
                        </p>
                      )}
                      {semanticRow?.reason && <p className="mt-0.5 text-ink-3">{semanticRow.reason}</p>}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )}
        {panel === 'compare' && canCompare && (
          <CompareStrip
            comparison={comparison}
            previousDate={previousDate}
            onJump={jumpToCard}
          />
        )}
      </header>

      {highlights.length > 0 && (
        <section aria-label="三句话速览">
          {highlights.map((row, i) => (
            <HighlightRow key={i} {...row} number={i + 1} onJump={jumpToCard} />
          ))}
        </section>
      )}

      {brief.sections.map((section) => {
        const visible = section.items.filter((i) => !flags.of(flags.idOf(i.key)).isHidden).length
        return (
          <section key={section.items[0]?.key ?? section.heading} className="mt-5">
            <h2 className="mb-2.5 flex items-center gap-2 pl-0.5 text-[13px] font-bold text-ink">
              {section.heading.replace(/^[\u2460-\u2473]\s*/, '')}
              <span className="text-[11px] font-medium tabular-nums text-ink-3">{visible}</span>
            </h2>
            <div className="overflow-hidden rounded-xl border border-rule bg-white/85 divide-y divide-rule">
              {section.items.map((item) => {
                const { index: globalIndex, evidence: cardEvidence } = cards.get(item.key)!
                const id = flags.idOf(item.key)
                const f = flags.of(id)
                return (
                  <div
                    key={id ? `${id}:${item.key}` : item.key}
                    id={`card-${item.key}`}
                    tabIndex={-1}
                    className="scroll-mt-4 focus-visible:outline-offset-[-2px]"
                    onKeyDown={e => {
                      if (e.target === e.currentTarget && e.key === 'Enter' && !f.isHidden) toggleCard(item.key)
                    }}
                  >
                    <ItemCard
                      item={item}
                      evidence={cardEvidence}
                      topicId={topicId}
                      expanded={expanded.get(item.key)}
                      onToggle={() => toggleCard(item.key)}
                      onOpenStory={onOpenStory}
                      selected={globalIndex === cursor}
                      saved={f.isSaved}
                      hidden={f.isHidden}
                      read={f.isRead}
                      onSelect={() => setCursor(globalIndex)}
                      {...(id
                        ? {
                            decisions,
                            onToggleSave: () => flags.toggle(id, 'isSaved'),
                            onToggleHide: () => flags.toggle(id, 'isHidden'),
                            onRead: () => flags.markRead(id),
                            onComment: (itemId: string, title: string, selectedTopicId: string) =>
                              window.dispatchEvent(
                                new CustomEvent('meerkat:comment-item', {
                                  detail: { itemId, title, topicId: selectedTopicId }
                                })
                              )
                          }
                        : {})}
                    />
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      {brief.punchline && (
        <section className="relative mt-6 overflow-hidden rounded-2xl bg-[linear-gradient(135deg,#111827,#1f2937)] px-6 py-5">
          <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-[radial-gradient(circle,rgba(99,102,241,0.5),transparent_70%)]" />
          <div className="relative">
            <div className="mb-2 text-[10.5px] font-semibold tracking-[0.18em] text-[#9ca3af]">今日一句</div>
            <p className="max-w-[58ch] text-[15.5px] font-semibold leading-[1.75] tracking-[-0.01em] text-[#f3f4f6]">
              {brief.punchline}
            </p>
          </div>
        </section>
      )}

      <div className="mt-5 flex items-center gap-2 text-[11px] text-ink-3">
        <Kbd>?</Kbd>
        <span>查看全部快捷键</span>
        {flags.counts.total > 0 && (
          <span className="ml-auto tabular-nums">
            已读 {flags.counts.read} / {flags.counts.total} · 收藏 {flags.counts.saved}
          </span>
        )}
      </div>
    </div>
  )
}

function HighlightRow({ text, targets, number, onJump }: {
  text: string
  targets: BriefItem[]
  number: number
  onJump: (key: string) => void
}): React.JSX.Element {
  const content = (
    <>
      <span className="w-3 shrink-0 text-[12px] leading-6 tabular-nums text-ink-3">
        {number}
      </span>
      <span className="min-w-0 text-pretty text-[14px] leading-6 [overflow-wrap:anywhere]">{text}</span>
    </>
  )
  const row = 'flex w-full gap-2.5 py-2 text-left text-ink'
  const [target] = targets
  if (!target) return <div className={row}>{content}</div>
  const action = `${row} highlight-jump cursor-pointer hover:text-accent focus-visible:outline-accent`
  const hint = 'highlight-hint ml-auto shrink-0 self-center text-[12px] text-ink-2'
  if (targets.length === 1) {
    return (
      <button type="button" className={action} title={`跳转到「${target.title}」`} onClick={() => onJump(target.key)}>
        {content}
        <svg className={hint} aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M8 2v11m-5-5 5 5 5-5" />
        </svg>
      </button>
    )
  }
  return (
    <details>
      <summary className={action}>
        {content}
        <span className={hint}>{targets.length} 张卡片</span>
      </summary>
      <div className="flex flex-col gap-1 pb-3 pl-[26px]">
        {targets.map(item => (
          <button
            key={item.key}
            type="button"
            className="rounded-lg py-1 text-left text-[13px] text-accent hover:underline"
            onClick={() => onJump(item.key)}
          >
            {item.title}
          </button>
        ))}
      </div>
    </details>
  )
}

function Kbd({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <kbd className="mr-0.5 rounded border border-rule bg-white px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
      {children}
    </kbd>
  )
}
