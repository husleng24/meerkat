import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Recheck, ReviewCommand } from '../../../app/product-recheck'
import { conditions, dispositions, type Disposition, type Preference } from '../../../core/domain/recheck'
import type { StoryPayload } from '../lib/ipc-types'
import { useStories } from '../lib/useStories'
import { PRODUCTS } from '../../../core/domain/product'
import { DecisionEvidence } from './DecisionEvidence'
import { ProductChecks, type ReadChecks } from './ProductChecks'
import { PublicEvidence } from './PublicEvidence'
import { EvidenceSource, storyTime } from './StoryUpdateView'

const field = 'w-full rounded-lg border border-rule bg-white px-2.5 py-1.5 text-[12px] text-ink focus:border-accent'
const primary = 'rounded-lg bg-ink px-3 py-1.5 font-medium text-white disabled:opacity-50'

function CopyEvidence({ view }: { view: Recheck }) {
  const [opened, setOpened] = useState<string>()
  return (
    <details className="mt-2" onToggle={event => setOpened(event.currentTarget.open ? view.token : undefined)}>
      <summary className="cursor-pointer text-accent">复制公开说明 · 整批及相关依据</summary>
      {opened && opened !== view.token ? (
        <p role="alert" className="mt-2 rounded-md bg-amber-50 p-2 text-amber-900">
          依据已变化，旧预览已失效。
          <button className="ml-2 text-accent underline" onClick={() => setOpened(view.token)}>查看最新预览</button>
        </p>
      ) : opened && <Preview key={opened} view={view} />}
    </details>
  )
}

function Preview({ view }: { view: Recheck }) {
  const [include, setInclude] = useState(false)
  const [notice, setNotice] = useState('')
  const attempt = useRef(0)
  const { revision, retry } = useStories()
  useLayoutEffect(() => () => { attempt.current++ }, [revision])
  const action = view.lastAction
  const text = view.publicText + (include && action
    ? '\n\n我的判断（' + storyTime.format(action.at) + '） · ' + dispositions[action.disposition] + ' ' + action.note : '')
  return (
    <>
      <textarea className={field + ' mt-2'} aria-label="复制预览" readOnly value={text} rows={5} />
      {action && <label className="my-1 flex items-center gap-1.5">
        <input type="checkbox" checked={include} onChange={e => { attempt.current++; setInclude(e.target.checked); setNotice('') }} />
        附上上次处置和私人判断
      </label>}
      <button className={primary} onClick={async () => {
        try {
          const current = ++attempt.current
          const latest = await window.meerkat?.stories?.recheck({ id: view.id })
          if (attempt.current !== current) return
          if (latest?.token !== view.token) {
            setNotice('依据已变化，请刷新后重新核对')
            retry()
            return
          }
          await navigator.clipboard.writeText(text)
          setNotice('已复制到剪贴板')
        } catch { setNotice('复制失败，请核对最新依据后重试') }
      }}>复制预览文本</button>
      <span className="ml-2" role="status">{notice}</span>
    </>
  )
}

function ConditionForm({ view, save, busy }: { view: Recheck; save: (input: ReviewCommand) => void; busy: boolean }) {
  const [p, set] = useState(view.preference)
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-accent">设置个人条件 · 可选</summary>
      <fieldset disabled={busy} className="mt-2 grid gap-2 sm:grid-cols-2">
        <label>在用版本<input className={field} maxLength={40} placeholder="例如 2.1.347" value={p.version}
          onChange={e => set({ ...p, version: e.target.value })} /></label>
        <label>部署环境<input className={field} maxLength={120} placeholder="例如非交互模式" value={p.environment}
          onChange={e => set({ ...p, environment: e.target.value })} /></label>
        <label>关注功能<select className={field} value={p.condition}
          onChange={e => set({ ...p, condition: e.target.value as Preference['condition'] })}>
          {Object.entries(conditions).filter(([key]) => !key.startsWith('mcp-') || view.product === 'claude-code')
            .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>重测条件<input className={field} value={p.requirement} maxLength={300} placeholder="例如必须支持离线使用"
          onChange={e => set({ ...p, requirement: e.target.value, condition: p.condition === 'versions' && e.target.value ? 'custom' : p.condition })} /></label>
      </fieldset>
      <p className="my-2 text-ink-3">只保存在本机。自填环境和条件需要手工核对，不改变提醒频率。</p>
      <button className={primary} disabled={busy} onClick={() => save({ id: view.id, token: view.token, preference: p })}>保存条件</button>
    </details>
  )
}

type Draft = { token: string; note: string; selected?: Recheck['choices'][number] }

function ActionForm({ view, save, busy, pendingCount, onShowPending }: {
  view: Recheck; save: (input: ReviewCommand) => Promise<boolean>; busy: boolean
  pendingCount: number; onShowPending?: () => void
}) {
  const [draft, setDraft] = useState<Draft>()
  const [recorded, setRecorded] = useState(false)
  const { note, selected, token } = draft ?? { note: '', token: view.token }
  const stale = token !== view.token
  const removed = selected && !view.choices.some(row => row.releaseId === selected.releaseId &&
    row.observedAt === selected.observedAt && row.quote === selected.quote)
  const change = (value: Partial<Draft>) => {
    setRecorded(false)
    setDraft({ token, selected, note, ...value })
  }
  const submit = async (disposition: Disposition) => {
    setRecorded(false)
    if (await save({ id: view.id, token, disposition, note, releaseId: selected?.releaseId })) {
      setDraft(undefined)
      setRecorded(true)
    }
  }
  return (
    <fieldset disabled={busy} className="mt-2 border-t border-rule pt-2">
      <label>处置依据
        <select aria-label="处置依据" className={field + ' mt-1'} value={removed ? 'removed' : selected?.releaseId ?? ''}
          onChange={e => change({ selected: view.choices.find(r => r.releaseId === e.target.value) })}>
          {removed && <option value="removed" disabled>原选择 {selected.tag} 已变化</option>}
          <option value="">{view.sources.length ? '沿用本次核对依据' : '请手选一条官方依据'}</option>
          {view.choices.map(row => <option key={row.releaseId} value={row.releaseId}>
            手选 · {row.tag} · {storyTime.format(row.publishedAt ?? row.observedAt)}
          </option>)}
        </select>
      </label>
      {selected && !removed && <blockquote className="my-1.5 break-words border-l-2 border-rule pl-2">
        <EvidenceSource sourceName={selected.tag} url={selected.url} /> {selected.quote}{selected.truncated && '…（节选）'}
        <p className="text-ink-3">手选依据只记录你的判断，不改变规则核对结果。</p>
      </blockquote>}
      <label className="mt-2 block">我的判断
        <input className={field + ' mt-1'} maxLength={500} placeholder="可选，写下原因或下一步" value={note}
          onChange={e => change({ note: e.target.value })} />
      </label>
      {stale && <p role="alert" className="mt-2 rounded-md bg-amber-50 p-2 text-amber-900">
        {removed ? '所选原文已变化，请重新选择。' : '依据或选择已变化，请先核对上方内容。'} 已保留草稿。
        <button className="ml-2 text-accent underline disabled:opacity-50" disabled={removed} onClick={() => change({ token: view.token })}>
          已核对新依据
        </button>
      </p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {Object.entries(dispositions).map(([id, label]) => (
          <button disabled={busy || stale || (!selected && !view.sources.length)} key={id}
            className="rounded-lg border border-rule bg-white px-3 py-1.5 text-ink hover:border-accent disabled:opacity-50"
            onClick={() => void submit(id as Disposition)}>{label}</button>
        ))}
        {recorded ? <span role="status" className="text-ink">
          已记录到周回顾
          {pendingCount > 0 && onShowPending && <button className="ml-2 text-accent hover:underline" onClick={onShowPending}>
            查看待看（{pendingCount}）
          </button>}
        </span> : <span className="text-ink-3">记录到周回顾，保留待看状态</span>}
      </div>
    </fieldset>
  )
}

function Comparison({ view, showGap }: { view: Recheck; showGap: boolean }) {
  const { sinceCheck, sinceAction, preference, newer } = view
  return (
    <div className="my-2 rounded-lg bg-cream/60 px-3 py-2 text-ink">
      {showGap && view.gap && <p className="text-amber-800">检查有缺口 · {view.verifiedAt ? '最近完整检查 ' + storyTime.format(view.verifiedAt) : '尚无完整检查'}，仅列已知记录。</p>}
      <p>上次检查后 · {sinceCheck ? sinceCheck.length + ' 版' : '待核对'} {sinceCheck?.join('、')}</p>
      {sinceAction ? <details>
        <summary className="cursor-pointer">上次处置后 · {sinceAction.length} 版</summary>
        {sinceAction.length > 0 && <p className="break-words text-ink-2">{sinceAction.join('、')}</p>}
      </details> : <p>尚无上次处置，无法比较。</p>}
      {preference.version ? (
        <details>
          <summary className="cursor-pointer">相对在用版本 {preference.version} · 本地可查 {newer.length} 个更高正式版</summary>
          <p className="text-ink-3">按数字版本比较，可能缺少早期记录。请核对兼容性与实际影响。</p>
          <div className="max-h-52 overflow-auto">
            {newer.map(row => <p className="my-1 break-words" key={row.url}>
              <EvidenceSource sourceName={row.tag} url={row.url} /> {row.summary}
            </p>)}
          </div>
        </details>
      ) : <p>未填写在用版本，无法比较个人变化。</p>}
    </div>
  )
}

function useRecheck(id: string) {
  const { revision, retry } = useStories()
  const [view, setView] = useState<Recheck | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const api = window.meerkat?.stories
  useEffect(() => {
    if (!api?.recheck) return
    let current = true
    void api.recheck({ id }).then(data => { if (current) { setView(data); setFailed(false) } })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [api, id, revision])

  async function save(command: ReviewCommand) {
    if (!api || busy || failed) return false
    setBusy(true)
    try {
      const result = await api.reviewProduct(command)
      setMessage(result.ok ? ('preference' in command ? '条件已保存' : '') : result.error ?? '保存失败')
      retry()
      return result.ok
    } catch { setMessage('保存结果未知，请刷新核对'); retry(); return false }
    finally { setBusy(false) }
  }

  async function refresh(topicId: string) {
    if (busy) return
    setBusy(true)
    try {
      const result = await window.meerkat?.runNow?.(topicId)
      setMessage(result?.ok ? '主题运行结束，请核对检查范围和时间。' : '主题运行未完成，请核对已保存的检查记录。')
    } catch { setMessage('主题运行结果未知，请核对检查记录。') }
    finally { retry(); setBusy(false) }
  }

  return { view: view?.id === id ? view : null, busy, failed, message, save, refresh, retry }
}

function ConditionStatus({ view }: { view: Recheck }) {
  return <p className={view.assessment.state === 'met' ? 'text-accent' : 'text-ink-2'}>
    <strong>规则核对</strong> · {view.assessment.reason}
  </p>
}

/** Show only the condition input and its feedback, without recording a decision. */
export function ProductConditions({ id }: { id: string }) {
  const { view, busy, failed, message, save, retry } = useRecheck(id)
  if (!view || failed) return failed ? <button className="text-alert" onClick={retry}>无法读取复核记录 · 重试</button> : null
  const { preference, assessment } = view
  return <section aria-label="个人条件" className="mt-3 rounded-lg border border-rule px-3 py-2">
    <ConditionForm key={JSON.stringify(preference)} view={view} save={save} busy={busy} />
    {message && <p role="status">{message}</p>}
    {preference.version && <p>相对在用版本 {preference.version} · 本地可查 {view.newer.length} 个更高正式版</p>}
    {assessment.state !== 'none' && <ConditionStatus view={view} />}
    {assessment.evidence && <blockquote className="mt-1 border-l-2 border-accent pl-3">
      {assessment.evidence.quote} <EvidenceSource sourceName={assessment.evidence.tag + ' 原文'} url={assessment.evidence.url} />
    </blockquote>}
  </section>
}

export function ProductRecheck({ story, focusRequest, readChecks, onShowPending }: {
  story: StoryPayload; focusRequest?: { id: string }; readChecks?: ReadChecks; onShowPending?: () => void
}) {
  const { view, busy, failed, message, save, refresh, retry } = useRecheck(story.id)
  const [open, setOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [locate, setLocate] = useState<{ tag: string }>()
  const historyTrigger = useRef<HTMLButtonElement>(null)
  const section = useRef<HTMLElement>(null)
  const handled = useRef<typeof focusRequest>(undefined)
  useEffect(() => {
    if (!view || !focusRequest || handled.current === focusRequest) return
    if (!open) { setOpen(true); return }
    handled.current = focusRequest
    section.current?.focus({ preventScroll: true })
    section.current?.scrollIntoView?.({ block: 'start' })
  }, [focusRequest, view, open])
  if (!window.meerkat?.stories?.recheck) return null
  if (!view) return failed ? <button className="text-alert" onClick={retry}>无法读取复核记录 · 重试</button> : null
  const { lastAction, assessment, preference, basis } = view
  const current = assessment.evidence ?? basis
  const waiting = readChecks && !story.check && !story.lastMatchAt && !lastAction && !view.sources.length && !view.choices.length
  const showCoverage = !readChecks || historyOpen
  return (
    <section ref={section} tabIndex={-1} className="mt-2 scroll-mt-3 break-words rounded-xl border border-rule bg-white px-3 py-2.5 text-[12px] leading-5" aria-label="产品复核">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto text-ink">{PRODUCTS[view.product].name} · {preference.condition !== 'versions' && '关注条件 · '}{conditions[preference.condition]}</strong>
        {story.status === 'active' && <button className="text-ink-2 hover:text-accent" disabled={busy}
          onClick={() => {
            if (readChecks) { setOpen(true); setHistoryOpen(false) }
            void refresh(story.topicId)
          }}>{busy ? '请稍候…' : '重新检查主题'}</button>}
        {readChecks && <button ref={historyTrigger} className="font-medium text-accent" aria-expanded={historyOpen}
          onClick={() => setHistoryOpen(!historyOpen)}>{historyOpen ? '收起检查历史' : '检查历史'}</button>}
        <button className="font-medium text-accent" aria-expanded={open}
          onClick={() => { setLocate(undefined); setOpen(!open) }}>{open ? '收起复核' : '复核与记录'}</button>
      </div>
      {failed && <button role="alert" className="text-alert" onClick={retry}>无法刷新复核记录，以下为历史数据 · 重试</button>}
      {message && <p role="status" className="mt-2 text-ink">{message}</p>}
      {readChecks && (open || historyOpen) && <ProductChecks story={story} read={readChecks}
        historyOpen={historyOpen} close={() => { setHistoryOpen(false); historyTrigger.current?.focus() }}
        inspect={tag => { setOpen(true); setLocate({ tag }) }} />}
      {open && (!waiting || preference.version) && <Comparison view={view} showGap={showCoverage && !waiting} />}
      {open && <PublicEvidence id={story.id} focusRequest={locate} />}
      {lastAction && <div className="my-1.5">
        <p className="font-medium text-ink">上次选择 · {storyTime.format(lastAction.at)} · {dispositions[lastAction.disposition]} {lastAction.note}</p>
        {open && <>
          <DecisionEvidence action={lastAction} changes={view.changes} />
          {view.preferenceChanged && <p className="text-amber-800">你修改了个人条件 · 此前为 {[
            conditions[lastAction.preference.condition], lastAction.preference.version, lastAction.preference.environment,
            lastAction.preference.requirement].filter(Boolean).join(' · ')}</p>}
        </>}
      </div>}
      {(assessment.state !== 'none' || open) && <ConditionStatus view={view} />}
      {open && <>
        {showCoverage && !waiting && <p className="mt-1 text-ink-3">最近完整检查 · {view.verifiedAt ? storyTime.format(view.verifiedAt) : '尚无'}</p>}
        {view.count > 0 && view.latestAt && <p className="mt-1 text-ink-3">最近提醒 · {storyTime.format(view.latestAt)} · 同批 {view.count} 个正式版</p>}
        {current && <blockquote className="my-1.5 border-l-2 border-accent pl-3">
          {basis && <span>{basis.publishedAt ? '发布于 ' : '发现于 '}{storyTime.format(basis.publishedAt ?? basis.observedAt)} · </span>}
          {current.quote}{basis?.truncated && '…（节选）'} <span className="whitespace-nowrap"><EvidenceSource sourceName={current.tag + ' 原文'} url={current.url} /></span>
        </blockquote>}
        {preference.environment && <p>部署环境 · {preference.environment}</p>}
        {preference.requirement && <p>重测条件 · {preference.requirement}</p>}
        <ConditionForm key={JSON.stringify(preference)} view={view} save={save} busy={busy || failed} />
        {!waiting && <ActionForm view={view} save={save} busy={busy || failed} pendingCount={story.pendingCount} onShowPending={onShowPending} />}
        {view.sources.length > 0 || view.lastAction?.basis ? <CopyEvidence view={view} />
          : <p className="mt-2 text-ink-3">获得官方依据后，可记录处置和复制说明。</p>}
      </>}
    </section>
  )
}
