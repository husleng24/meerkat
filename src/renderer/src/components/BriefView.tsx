import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { BriefItem, ParsedBrief } from '../lib/parseBrief'
import type { BriefData } from '../lib/useBriefData'
import type { BriefComparison } from '../lib/compareBriefs'
import type { FlagsApi } from '../lib/useFlags'
import { evidenceByUrl } from '../lib/itemIds'
import type { useDecisions } from '../lib/useDecisions'
import type { BriefPayload } from '../lib/ipc-types'
import { ItemCard } from './ItemCard'
import { CompareStrip } from './CompareStrip'
import { renderBriefDocument } from '../lib/briefHtml'
import { resolveHighlights, readingEvidence } from '../../../app/brief-cards'
import { coverageWarning, shortLabel } from '../../../app/no-change'
import { auditClaimCoverage, auditTrust, bindClaimCitations, type TrustAudit, type TrustItem } from '../../../app/trust'
import type { SemanticBindingPayload } from '../lib/ipc-types'

interface Props {
  brief: ParsedBrief
  flags: FlagsApi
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
  const notice = trace?.notice
  if (trace?.kind !== 'short' || trace.reusedSources !== undefined || !trace.candidates) return { notice }

  const label = shortLabel(trace.candidates)
  if (!trace.failedSources && notice === label) return { added: trace.candidates }
  if (
    trace.failedSources && trace.sourceCount !== undefined &&
    notice === `${coverageWarning(trace.failedSources, trace.sourceCount)} · ${label}`
  ) {
    return {
      added: trace.candidates,
      notice: `覆盖不全 · ${trace.sourceCount} 个信息源中有 ${trace.failedSources} 个抓取失败`
    }
  }
  return { notice }
}

function sourceSummary(audit: TrustAudit) {
  if (audit.unsupported === null) return '旧简报无来源证据'
  if (audit.unsupported) return `${audit.unsupported} 条缺少来源证据`
  if (audit.partial) return '部分链接缺少来源证据'
  if (audit.sources === 1 && audit.topShare === 100) return `仅来自 ${audit.topSource}`
  const top = audit.topShare >= 60 ? ` · ${audit.topSource} 占 ${audit.topShare}%` : ''
  return `引用 ${audit.sources} 个来源${top}`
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
  flags,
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
  const [cursor, setCursor] = useState(0)
  const [expanded, setExpanded] = useState<Map<string, boolean>>(() => new Map())
  function toggleCard(key: string) {
    setExpanded(current => new Map(current).set(key, !current.get(key)))
  }
  const [panel, setPanel] = useState<'sources' | 'compare' | null>(null)
  const cards = useMemo(() => new Map(allItems.map((item, index) => [item.key, {
    index, item, evidence: readingEvidence(item, evidence, idOf(item.key))
  }])), [allItems, evidence, idOf])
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
      const current = allItems[cursor]
      if (!current) return

      switch (e.key) {
        case 'j': {
          e.preventDefault()
          jumpTo(Math.min(cursor + 1, allItems.length - 1))
          break
        }
        case 'k': {
          e.preventDefault()
          jumpTo(Math.max(cursor - 1, 0))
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
  const timing = (
    <>
      <time dateTime={date || undefined} title={dateLine}>
        {year && <span className="sr-only">{year}</span>}
        {dateLine.slice(year.length).replace('日周', '日 周')}
      </time>
      {meta.window && <span>{meta.window}</span>}
    </>
  )
  const { added, notice } = editionNotice(trace)
  const canCompare = comparison && comparison.yesterdayTotal > 0
  const sourceLabel = sourceSummary(audit)
  const headingRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const heading = headingRef.current
    if (!heading || !today) return
    // A long topic or source can outgrow even the widest reading column.
    const fit = () => {
      heading.removeAttribute('data-wrap')
      const labels = heading.querySelectorAll('.truncate')
      if (Array.from(labels).some(label => label.scrollWidth > label.clientWidth)) {
        heading.setAttribute('data-wrap', '')
      }
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [today, topicName, dateLine, brief.meta, kind, added, sourceLabel, canCompare, refreshing, shareBusy])

  return (
    <div ref={listRef} className="mx-auto max-w-[780px] px-9 pb-16 pt-4 max-[760px]:px-[22px] @container">
      <header className="mb-4 border-b border-ink/10 pb-2">
        <div ref={headingRef} data-period={period} className="brief-heading text-[12px] text-ink-2">
          <div className="brief-title flex min-w-0 items-center gap-3 [grid-area:heading] @max-[289px]:gap-1.5">
            <h1 className={today ? 'sr-only' : 'shrink-0 text-[22px] font-bold leading-tight tracking-[-0.03em] text-ink'}>
              {editionHeading[period]}
            </h1>
            {topicName && (
              <span className="truncate rounded-full bg-accent-soft px-2.5 py-0.5 text-accent" title={topicName}>
                {topicName}
              </span>
            )}
            {today && <div className="brief-when">{timing}</div>}
          </div>
          <div className="-mr-2 flex items-center justify-self-end gap-1 whitespace-nowrap [grid-area:actions] @max-[289px]:[&>button]:px-1.5">
            {onRefresh && (
              <>
                <button
                  onClick={onRefresh}
                  disabled={refreshing}
                  title="立即采集并重新生成今天的简报（约 1–2 分钟）"
                  className="rounded-md px-2 py-1.5 hover:bg-white hover:text-accent disabled:opacity-50"
                >
                  {refreshing ? '更新中…' : '更新'}
                </button>
                <span className="h-3 w-px bg-ink/15" />
              </>
            )}
            <button
              onClick={() => void startShare()}
              disabled={shareBusy}
              title="生成手机可读的临时链接"
              className="rounded-md px-2 py-1.5 hover:bg-white hover:text-accent disabled:opacity-50"
            >
              {shareBusy ? '生成中…' : '手机阅读'}
            </button>
          </div>
          <div className="brief-meta">
            <div className="brief-facts">
              {!today && timing}
              {kind && editionMethod[kind] && <span>{editionMethod[kind]}</span>}
              {added !== undefined && <span role="status">简讯新增 {added} 条</span>}
              {meta.sources && <span>{meta.sources} 个<span className="@max-[443px]:hidden">信息</span>源</span>}
              {meta.picked && <span>精选 {meta.picked} 条</span>}
            </div>
            <div className="brief-source" data-warning={audit.unsupported !== 0 || audit.partial > 0 || audit.topShare >= 60}>
              <button
                type="button"
                className="brief-disclosure"
                title={`${sourceLabel}，查看来源与引用`}
                aria-label={`${sourceLabel}，来源与引用`}
                aria-expanded={panel === 'sources'}
                onClick={() => setPanel(panel === 'sources' ? null : 'sources')}
              >
                <span className="truncate">{sourceLabel}</span>
              </button>
            </div>
          </div>
          {canCompare && (
            <button
              type="button"
              className="brief-disclosure brief-compare"
              aria-expanded={panel === 'compare'}
              onClick={() => setPanel(panel === 'compare' ? null : 'compare')}
            >
              与上期对比
            </button>
          )}
        </div>
        {flags.error && (
          <p role="alert" className="my-3 rounded-lg bg-alert/10 px-4 py-3 text-[12px] text-alert">{flags.error}</p>
        )}
        {notice && (
          <div role="status" className="my-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2.5 text-[12px] leading-5 text-amber-900">
            <span>{notice}</span>
            {!!trace?.failedSources && onRefresh && (
              <button className="ml-auto shrink-0 text-accent hover:underline" onClick={onRefresh} disabled={refreshing}>
                {refreshing ? '检查中…' : '重新检查'}
              </button>
            )}
          </div>
        )}

        {shareUrl && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft px-3 py-2 text-[11px] text-ink-2">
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
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-3">
              <span title="按来源名去重，单一来源占比达到 60% 时提示集中">
                来源 <strong className="font-semibold text-ink-2">{audit.sources}</strong>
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
        <section aria-label="三句话速览" className="overflow-hidden rounded-xl border border-rule bg-white/85 px-4">
          {highlights.map((row, i) => (
            <div key={i} className="border-t border-rule first:border-t-0">
              <HighlightRow {...row} number={i + 1} onJump={jumpToCard} />
            </div>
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
                            editor: decisions(id, item.key),
                            tracking: topicId ? { topicId, itemId: id } : undefined,
                            onToggleSave: () => flags.toggle(id, 'isSaved'),
                            onToggleHide: () => flags.toggle(id, 'isHidden'),
                            onRead: () => flags.markRead(id),
                            onComment: (selectedTopicId?: string) =>
                              window.dispatchEvent(
                                new CustomEvent('meerkat:comment-item', {
                                  detail: { itemId: id, title: item.title, topicId: selectedTopicId }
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
      <span className="w-4 shrink-0 pt-px text-[15px] font-bold leading-[1.35] tabular-nums tracking-[-0.02em] text-accent">
        {number}
      </span>
      <span className="min-w-0 text-[14px] leading-[1.6] [overflow-wrap:anywhere] tracking-[-0.008em]">{text}</span>
    </>
  )
  const row = 'flex w-full gap-2.5 py-2.5 text-left text-ink'
  const [target] = targets
  if (!target) return <div className={row}>{content}</div>
  const action = `${row} cursor-pointer rounded-lg hover:text-accent focus-visible:outline-accent`
  if (targets.length === 1) {
    return (
      <button type="button" className={action} title={`跳转到「${target.title}」`} onClick={() => onJump(target.key)}>
        {content}
        <span aria-hidden="true" className="ml-auto shrink-0 self-center text-accent">↓</span>
      </button>
    )
  }
  return (
    <details>
      <summary className={action}>
        {content}
        <span className="ml-auto shrink-0 self-center text-[11px] text-accent">{targets.length} 张卡片</span>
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
