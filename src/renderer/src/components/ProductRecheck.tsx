import { useEffect, useState } from 'react'
import type { Recheck, ReviewCommand } from '../../../app/product-recheck'
import { conditions, dispositions, type Disposition, type Preference } from '../../../core/domain/recheck'
import type { StoryPayload } from '../lib/ipc-types'
import { useStories } from '../lib/useStories'
import { EvidenceSource, storyTime } from './StoryUpdateView'

const field = 'w-full rounded-lg border border-rule bg-white px-2.5 py-1.5 text-[12px] text-ink focus:border-accent'
const primary = 'rounded-lg bg-ink px-3 py-1.5 font-medium text-white disabled:opacity-50'

function CopyEvidence({ view }: { view: Recheck }) {
  const [include, setInclude] = useState(false)
  const [notice, setNotice] = useState('')
  const action = view.lastAction
  const text = view.publicText + (include && action
    ? '\n\n我的判断（' + storyTime.format(action.at) + '） · ' + dispositions[action.disposition] + ' ' + action.note : '')
  return (
    <details className="mt-2" onToggle={event => {
      if (!event.currentTarget.open) { setInclude(false); setNotice('') }
    }}>
      <summary className="cursor-pointer text-accent">复制公开说明</summary>
      <textarea className={field + ' mt-2'} aria-label="复制预览" readOnly value={text} rows={5} />
      {action && <label className="my-1 flex items-center gap-1.5">
        <input type="checkbox" checked={include} onChange={e => { setInclude(e.target.checked); setNotice('') }} />
        附上上次处置和私人判断
      </label>}
      <button className={primary} onClick={async () => {
        try {
          const latest = await window.meerkat?.stories?.recheck({ id: view.id })
          if (latest?.token !== view.token) {
            setNotice('依据已变化，请重新打开预览')
            return
          }
          await navigator.clipboard.writeText(text)
          setNotice('已复制到剪贴板')
        } catch { setNotice('请手动选择并复制预览文本') }
      }}>复制预览文本</button>
      <span className="ml-2" role="status">{notice}</span>
    </details>
  )
}

function ConditionForm({ view, save, busy }: { view: Recheck; save: (input: ReviewCommand) => void; busy: boolean }) {
  const [p, set] = useState(view.preference)
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-accent">设置个人条件 · 可选</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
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
      </div>
      <p className="my-2 text-ink-3">只保存在本机。自填环境和条件需要手工核对，不改变提醒频率。</p>
      <button className={primary} disabled={busy} onClick={() => save({ id: view.id, token: view.token, preference: p })}>保存条件</button>
    </details>
  )
}

function ActionForm({ view, save, busy }: { view: Recheck; save: (input: ReviewCommand) => void; busy: boolean }) {
  const [note, setNote] = useState('')
  return (
    <div className="mt-2 border-t border-rule pt-2">
      <label>我的判断
        <input className={field + ' mt-1'} maxLength={500} placeholder="可选，写下原因或下一步" value={note} onChange={e => setNote(e.target.value)} />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {Object.entries(dispositions).map(([id, label]) => (
          <button disabled={busy} key={id} className="rounded-lg border border-rule bg-white px-3 py-1.5 text-ink hover:border-accent disabled:opacity-50"
            onClick={() => save({ id: view.id, token: view.token, disposition: id as Disposition, note })}>{label}</button>
        ))}
        <span className="text-ink-3">记录到周回顾，保留待看状态</span>
      </div>
    </div>
  )
}

export function ProductRecheck({ story }: { story: StoryPayload }) {
  const { revision, retry } = useStories()
  const [view, setView] = useState<Recheck | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const api = window.meerkat?.stories
  useEffect(() => {
    if (!api?.recheck) return
    let current = true
    void api.recheck({ id: story.id }).then(data => { if (current) setView(data) })
      .catch(() => { if (current) { setView(null); setMessage('无法读取复核记录') } })
    return () => { current = false }
  }, [api, story.id, revision])

  if (!api?.recheck) return null
  if (!view) return message ? <button className="text-alert" onClick={retry}>{message} · 重试</button> : null
  const { lastAction, assessment, preference, newer } = view
  async function save(command: ReviewCommand) {
    if (!api || busy) return
    setBusy(true)
    try {
      const result = await api.reviewProduct(command)
      setMessage(result.ok ? ('preference' in command ? '条件已保存' : '已记录到周回顾') : result.error ?? '保存失败')
      retry()
    } catch { setMessage('保存结果未知，请刷新核对') }
    finally { setBusy(false) }
  }
  async function refresh() {
    if (busy) return
    setBusy(true)
    try {
      const result = await window.meerkat?.runNow?.(story.topicId)
      setMessage(result?.ok ? '主题检查完成，请核对覆盖范围' : result?.error ?? '更新失败')
      retry()
    } catch { setMessage('更新中断，请检查来源') }
    finally { setBusy(false) }
  }
  return (
    <section className="mt-2 rounded-xl border border-rule bg-white px-3 py-2.5 text-[12px] leading-5" aria-label="产品复核">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto text-ink">{preference.condition !== 'versions' && '关注条件 · '}{conditions[preference.condition]}</strong>
        {story.status === 'active' && <button className="text-ink-2 hover:text-accent" disabled={busy}
          onClick={() => void refresh()}>{busy ? '请稍候…' : '重新检查主题'}</button>}
        <button className="font-medium text-accent" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起复核' : '复核与记录'}</button>
      </div>
      {lastAction && <p className="break-words">上次选择 · {storyTime.format(lastAction.at)} · {dispositions[lastAction.disposition]} {lastAction.note}</p>}
      {(assessment.state !== 'none' || open) && <p className={assessment.state === 'met' ? 'text-accent' : 'text-ink-2'}>规则核对 · {assessment.reason}</p>}
      {open && <>
        <p className="mt-1 text-ink-3">最近完整检查 · {view.verifiedAt ? storyTime.format(view.verifiedAt) : '尚无'}
          {view.count > 0 && view.latestAt && '　最近提醒 · ' + storyTime.format(view.latestAt) + ' · 同批 ' + view.count + ' 个正式版'}</p>
        {assessment.evidence && <blockquote className="my-2 break-words border-l-2 border-accent pl-3">
          {assessment.evidence.quote} <EvidenceSource sourceName={assessment.evidence.tag + ' 原文'} url={assessment.evidence.url} />
        </blockquote>}
        {preference.environment && <p>部署环境 · {preference.environment}</p>}
        {preference.requirement && <p>重测条件 · {preference.requirement}</p>}
        {preference.version ? (
          <details className="mt-1">
            <summary className="cursor-pointer text-ink">相对在用版本 {preference.version} · 本地可查 {newer.length} 个更高正式版</summary>
            <p className="text-ink-3">按数字版本比较，可能缺少早期记录。请核对兼容性与实际影响。</p>
            <div className="max-h-52 overflow-auto">
              {newer.map(row => <p className="my-1 break-words" key={row.url}>
                <EvidenceSource sourceName={row.tag} url={row.url} /> {row.summary}
              </p>)}
            </div>
          </details>
        ) : <p>未填写在用版本，无法比较个人变化。</p>}
        <ConditionForm key={JSON.stringify(preference)} view={view} save={save} busy={busy} />
        {view.sources.length > 0 ? <>
          <ActionForm key={view.token} view={view} save={save} busy={busy} />
          <CopyEvidence key={'copy' + view.token} view={view} />
        </> : <p className="mt-2 text-ink-3">获得首条官方依据后，可记录处置和复制说明。</p>}
      </>}
      {message && <p role="status" className="mt-2 text-ink">{message}</p>}
    </section>
  )
}
