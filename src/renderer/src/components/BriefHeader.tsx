import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { BriefItem, ParsedBrief } from '../lib/parseBrief'
import type { BriefData } from '../lib/useBriefData'
import type { TopicRefresh } from '../lib/useTopicRefresh'
import type { BriefComparison } from '../lib/compareBriefs'
import type { SemanticBindingPayload } from '../lib/ipc-types'
import { CompareStrip } from './CompareStrip'
import { renderBriefDocument } from '../lib/briefHtml'
import { auditClaimCoverage, bindClaimCitations, type TrustAudit } from '../../../app/trust'
import { editionNotice, LatestCollection } from './CollectionStatus'

export interface EditionProps {
  brief: ParsedBrief
  trace?: BriefData['trace']
  kind?: BriefData['kind']
  comparison: BriefComparison | null
  previousDate: string
  date: string
  period: BriefData['period']
  refresh?: TopicRefresh
  latestCollection?: BriefData['latestCollection']
  trackingGap?: boolean
  topicName?: string
  rawMarkdown?: string
}

interface Props extends EditionProps {
  audit: TrustAudit
  allItems: BriefItem[]
  onJump: (key: string) => void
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

export function BriefHeader({
  brief, trace, kind = trace?.kind, date, period, topicName, rawMarkdown = '',
  latestCollection, trackingGap, refresh,
  audit, allItems, comparison, previousDate, onJump
}: Props) {
  const day = Date.parse(date)
  const dateLine = Number.isFinite(day) ? editionDate.format(day) : date || brief.title
  const meta = readMeta(brief.meta)
  const today = period === 'today'
  const year = today ? /^\d+年/.exec(dateLine)?.[0] ?? '' : ''
  const { added, notice, failures } = editionNotice(trace)
  const retry = trackingGap || (latestCollection?.failedSources ?? trace?.failedSources ?? 0) > 0
  const canCompare = comparison && comparison.yesterdayTotal > 0
  const warning = sourceWarning(audit)
  const method = kind && editionMethod[kind]
  const [tools, setTools] = useState(false)
  const [panel, setPanel] = useState<'sources' | 'compare' | null>(null)
  const actionsId = useId()
  const more = useRef<HTMLButtonElement>(null)
  const source = useRef<HTMLButtonElement>(null)
  const compare = useRef<HTMLButtonElement>(null)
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

  const sourceButton = (
    <button type="button" ref={source} className={`brief-source brief-disclosure ${warning ? 'text-amber-800' : ''}`}
      title={warning ? '查看来源与引用' : undefined}
      aria-label={warning ? `${warning}，来源与引用` : '来源与引用'}
      aria-expanded={panel === 'sources'} aria-controls={panel === 'sources' ? actionsId + '-sources' : undefined}
      onClick={() => setPanel(panel === 'sources' ? null : 'sources')}>
      <span>{warning || '来源与引用'}</span>
    </button>
  )
  const refreshing = refresh?.state === 'running'
  const refreshButton = refresh && (
    <button type="button" onClick={refresh.start} disabled={refresh.state !== 'idle'}
      className="shrink-0 py-1 hover:text-accent hover:underline disabled:opacity-60"
      title={refresh.state === 'blocked' ? '请等待当前任务完成' : '采集本主题的最新内容，当天已有正式简报时保留原稿'}>
      {refreshing ? (retry ? '检查中…' : '更新中…') : (retry ? '重新检查' : '更新')}
    </button>
  )

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-5 text-ink-2"
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented || (!tools && !panel)) return
        event.preventDefault()
        if (panel) {
          setPanel(null)
          const trigger = panel === 'sources' ? source : compare
          trigger.current?.focus()
        } else {
          setTools(false)
          more.current?.focus()
        }
      }}>
      <h1 className={today ? 'sr-only' : 'text-[16px] font-semibold text-ink'}>{editionHeading[period]}</h1>
      <time dateTime={date || undefined} title={dateLine}
        className={today ? 'order-first text-[16px] font-semibold leading-6 text-ink' : ''}>
        {year && <span className="sr-only">{year}</span>}
        {dateLine.slice(year.length).replace('日周', '日 周')}
      </time>
      {method && kind !== 'model' && added === undefined && <span>{method}</span>}
      {added !== undefined && <span role="status">简讯新增 {added} 条</span>}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 [overflow-wrap:anywhere]">
        {warning && sourceButton}
        {!!failures && !tools && (
          <span className={latestCollection ? 'text-ink-2' : 'text-amber-800'} role="status">
            本期成稿时 {failures} 个信息源抓取失败
          </span>
        )}
        {latestCollection && <LatestCollection collection={latestCollection} />}
        {retry && refreshButton}
        {!retry && refreshing && !tools && <span role="status">更新中…</span>}
        <button type="button" ref={more} aria-expanded={tools} aria-controls={tools ? actionsId : undefined}
          onClick={() => { setTools(!tools); setPanel(null) }}
          aria-label="简报详情与操作" title={tools ? '收起简报详情' : '简报详情与操作'}
          className="flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-rule/70 aria-expanded:bg-rule">
          <svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" fill="currentColor">
            <circle cx="4" cy="10" r="1.45" />
            <circle cx="10" cy="10" r="1.45" />
            <circle cx="16" cy="10" r="1.45" />
          </svg>
        </button>
      </div>
      <div className="order-2 min-w-0 basis-full empty:hidden">
        {tools && (
          <div id={actionsId} className="flex flex-wrap items-center justify-between gap-x-4 py-1">
            <div className="brief-facts">
              {topicName && <span>{topicName}</span>}
              {meta.window && <span>{meta.window}</span>}
              {meta.picked && <span>精选 {meta.picked} 条</span>}
            </div>
            <div className="brief-actions">
              {!warning && sourceButton}
              {canCompare && (
                <button type="button" ref={compare} className="brief-disclosure" aria-expanded={panel === 'compare'}
                  onClick={() => setPanel(panel === 'compare' ? null : 'compare')}>
                  与上期对比
                </button>
              )}
              <button onClick={() => void startShare()} disabled={shareBusy} title="生成手机可读的临时链接">
                {shareBusy ? '生成中…' : '手机阅读'}
              </button>
              {!retry && refreshButton}
            </div>
          </div>
        )}
        {notice && (!failures || tools) && (
          <p role="status" className="mt-1 text-amber-800 [overflow-wrap:anywhere]">{notice}</p>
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
          <section id={actionsId + '-sources'} className="mt-2 mb-1 rounded-xl border border-rule bg-white p-4 text-[12px] text-ink-2 [overflow-wrap:anywhere]">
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
            onJump={onJump}
          />
        )}
      </div>
    </header>
  )
}
