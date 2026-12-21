import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  PromptDryRunPayload,
  PromptEvaluationPayload,
  PromptProfilePayload,
  PromptVersionPayload,
  TopicPayload
} from '../lib/ipc-types'
import { ChatMarkdown } from './ChatMarkdown'
import { briefDay } from '../../../app/brief-identity'
import { MAX_PROMPT_NAME_LENGTH, PROMPT_VARIABLES, promptWarnings, renderPromptTemplate, samePromptText } from '../../../app/prompt-profile'

interface Props {
  topicId: string
  topics: TopicPayload[]
  onTopicsChanged: () => void | Promise<void>
}

function trialLabel(record: Pick<PromptEvaluationPayload, 'profileName' | 'profileVersion' | 'trial'>): string {
  const { profileName, profileVersion, trial } = record
  const base = profileVersion ? `v${profileVersion}` : '内置'
  if (!trial) return `${profileName} · ${base}（旧记录，内容未核验）`
  const version = trial.draft ? `草稿 ${trial.fingerprint.slice(0, 8)}（基于 ${base}）` : base
  return `${profileName} · ${version}`
}

function trialBudget(trial: PromptDryRunPayload['trial']): string {
  return trial.maxTokens ? `${trial.model} · 输出上限 ${trial.maxTokens} tokens` : '本地生成，未调用模型'
}

/** The preview header already reports trial metrics. Omit the appended editorial notes. */
function trialBody(markdown: string): string {
  return markdown.split('<details>', 1)[0]!.replace(/^(?:---$|> )/gm, '').trim()
}

/** A topic switch starts a separate editing session, including pending writes and trial results. */
export function PromptSettings(props: Props): React.JSX.Element {
  return <PromptEditor key={props.topicId} {...props} />
}

function PromptEditor({ topicId, topics, onTopicsChanged }: Props): React.JSX.Element {
  const topic = topics.find((t) => t.id === topicId)
  const [profiles, setProfiles] = useState<PromptProfilePayload[]>([])
  const [selectedId, setSelectedId] = useState<string>()
  const [draft, setDraft] = useState<{ name: string; systemMd: string } | null>(null)
  const [versions, setVersions] = useState<PromptVersionPayload[]>([])
  const historyRequest = useRef(0)
  const [showPreview, setShowPreview] = useState(false)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [trial, setTrial] = useState<PromptDryRunPayload | null>(null)
  const [trialBusy, setTrialBusy] = useState(false)
  const [rating, setRating] = useState(0)
  const [notes, setNotes] = useState('')
  const [evaluations, setEvaluations] = useState<PromptEvaluationPayload[]>([])
  const api = window.meerkat?.prompts
  const editorRef = useRef<HTMLTextAreaElement>(null)

  const builtin = profiles.find(p => p.builtin)
  const selected = profiles.find(p => p.id === (selectedId ?? topic?.promptProfileId)) ?? builtin
  const name = draft?.name ?? selected?.name ?? ''
  const systemMd = draft?.systemMd ?? selected?.systemMd ?? ''
  const dirty = !!selected && (!samePromptText(systemMd, selected.systemMd) || name.trim() !== selected.name)
  const warnings = useMemo(() => promptWarnings(systemMd), [systemMd])

  useEffect(() => {
    if (!api) return
    let active = true
    void api.list().then(list => {
      if (active) setProfiles(list)
    }).catch(() => {
      if (active) setMsg('读取简报风格失败，请重新打开设置')
    })
    return () => { active = false }
  }, [api])

  // Returning to the same profile starts a new history session.
  useLayoutEffect(() => {
    setVersions([])
    if (editorRef.current) editorRef.current.scrollTop = 0
    return () => { historyRequest.current++ }
  }, [selected?.id, selected?.version])

  const loadEvaluations = useCallback(async (): Promise<void> => {
    const list = await api?.evaluations(topicId).catch(() => [])
    setEvaluations(list ?? [])
  }, [api, topicId])

  useEffect(() => {
    void loadEvaluations()
  }, [loadEvaluations])

  const edit = (next: { name: string; systemMd: string }): void => {
    // A background topic refresh must not retarget an open draft.
    setSelectedId(selected?.id)
    setDraft(next)
    setMsg('')
  }

  const confirmDiscard = (): boolean => !dirty || window.confirm('放弃尚未保存的简报风格修改？')

  const activate = async (profile: PromptProfilePayload, message: string): Promise<void> => {
    setSelectedId(profile.id)
    setDraft(null)
    setShowPreview(false)
    setMsg(message)
    if (profile.id === selected?.id) return
    try {
      await onTopicsChanged()
    } catch {
      setMsg(`${message}，但主题列表刷新失败`)
    }
  }

  const write = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setMsg('')
    try {
      await action()
    } catch {
      setMsg('保存失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const select = async (profile: PromptProfilePayload): Promise<void> => {
    if (!confirmDiscard()) return
    if (profile.id === selected?.id) return activate(profile, '已恢复默认')
    const res = await window.meerkat?.topics?.update({ id: topicId, promptProfileId: profile.builtin ? null : profile.id })
    if (!res?.ok) return setMsg(res?.error ?? '切换风格失败')
    return activate(profile, profile.builtin ? '已恢复默认，自定义风格和历史版本仍保留' : '已应用到当前主题')
  }

  const applySaved = (profile: PromptProfilePayload, message: string): Promise<void> => {
    setProfiles(list => list.some(p => p.id === profile.id)
      ? list.map(p => p.id === profile.id ? profile : p)
      : [...list, profile])
    return activate(profile, message)
  }

  const save = async (saveAs?: 'copy'): Promise<void> => {
    if (!api || !selected || !systemMd.trim()) return
    const result = await api.save({
      topicId, profileId: selected.id, profileVersion: selected.version, systemMd,
      ...(!selected.builtin ? { name: name.trim() || selected.name } : {}),
      ...(saveAs ? { saveAs } : {})
    })
    if (!result.ok) return setMsg(result.error)
    const created = result.profile.id !== selected.id
    return applySaved(result.profile, created ? '已保存为自定义风格并应用到当前主题' : `已保存 v${result.profile.version}`)
  }

  const remove = async (): Promise<void> => {
    if (!api || !selected || selected.builtin || !builtin) return
    if (!window.confirm(`删除「${selected.name}」及其历史版本？使用此风格的主题都会恢复默认。`)) return
    const res = await api.remove(selected.id)
    if (!res.ok) return setMsg(res.error ?? '删除失败')
    setProfiles(list => list.filter(p => p.id !== selected.id))
    return activate(builtin, '已删除，恢复默认')
  }

  const loadVersions = async (): Promise<void> => {
    if (!api || !selected || selected.builtin) return
    const request = ++historyRequest.current
    setVersions([])
    setMsg('')
    try {
      const rows = await api.versions(selected.id)
      if (request === historyRequest.current) setVersions(rows.filter(row => row.profileId === selected.id))
    } catch {
      if (request === historyRequest.current) setMsg('读取历史版本失败，请重试')
    }
  }

  const restore = async ({ profileId, version }: PromptVersionPayload): Promise<void> => {
    if (!api || selected?.id !== profileId || !confirmDiscard()) return
    const result = await api.restore({ id: profileId, version })
    if (!result.ok) return setMsg(result.error)
    return applySaved(result.profile, `已恢复 v${version}，保存为新版本`)
  }

  const runTrial = async (): Promise<void> => {
    if (!api || !selected) return
    setTrialBusy(true)
    setMsg('')
    try {
      const res = await api.dryRun({
        topicId, systemMd, profileId: selected.id, profileVersion: selected.version
      })
      if (!res.ok || !res.result) return setMsg(res.error ?? '试跑失败')
      setTrial(res.result)
      setRating(0)
      setNotes('')
    } catch {
      setMsg('试跑失败，请重试')
    } finally {
      setTrialBusy(false)
    }
  }

  const saveEvaluation = async (): Promise<void> => {
    if (!api || !trial || rating < 1 || trialBusy) return
    setTrialBusy(true)
    try {
      const res = await api.evaluate({ trialId: trial.trialId, rating, ...(notes.trim() ? { notes: notes.trim() } : {}) })
      if (!res.ok) return setMsg(res.error ?? '保存评测失败')
      setTrial(null)
      setMsg('评测已保存')
      await loadEvaluations()
    } catch {
      setMsg('保存评测失败，请重试')
    } finally {
      setTrialBusy(false)
    }
  }

  if (!api) return <p className="text-[12px] text-ink-3">请在桌面应用中编辑简报风格。</p>
  if (!selected) return <p role="status" className="text-[12px] text-ink-3">{msg || '正在读取简报风格…'}</p>

  const shared = !selected.builtin && topics.some(t => t.id !== topicId && t.promptProfileId === selected.id)
  const valid = !!systemMd.trim() && (selected.builtin || !!name.trim())
  return (
    <div>
      <fieldset disabled={busy || trialBusy} className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="简报风格"
            value={selected.id}
            onChange={(e) => {
              const target = profiles.find(p => p.id === e.target.value)
              if (target) void write(() => select(target))
            }}
            className="min-w-0 max-w-full flex-1 rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          >
            {profiles.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}{!p.builtin && ` · v${p.version}`}
              </option>
            ))}
          </select>
          <button
            onClick={() => void runTrial()}
            disabled={!systemMd.trim()}
            className="rounded-lg border border-accent/40 px-3 py-1.5 text-[11.5px] text-accent hover:bg-accent-soft disabled:opacity-40"
          >
            {trialBusy ? '试跑中…' : '试跑（最近素材）'}
          </button>
          <button
            onClick={() => void write(() => save())}
            disabled={busy || !dirty || !valid}
            className="rounded-lg bg-ink px-3 py-1.5 text-[11.5px] font-medium text-paper disabled:opacity-40"
          >
            {selected.builtin ? '保存' : '保存为新版本'}
          </button>
          <button
            onClick={() => builtin && void write(() => select(builtin))}
            disabled={!builtin || (selected.builtin && !dirty)}
            title="只恢复当前主题，保留自定义风格和历史版本"
            className="px-1 py-1.5 text-[11.5px] text-ink-2 hover:text-ink disabled:opacity-40"
          >
            恢复默认
          </button>
        </div>
        {!selected.builtin && (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <input
              value={name}
              onChange={(e) => edit({ name: e.target.value, systemMd })}
              maxLength={MAX_PROMPT_NAME_LENGTH}
              aria-label="风格名称"
              className="min-w-0 flex-1 rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
              placeholder="风格名称"
            />
            <button disabled={!valid} onClick={() => void write(() => save('copy'))} className="text-[11px] text-ink-2 hover:text-ink disabled:opacity-40">
              另存为副本
            </button>
            <button onClick={() => void loadVersions()} className="text-[11px] text-ink-2 hover:text-ink">
              历史版本
            </button>
            <button onClick={() => void write(remove)} className="text-[11px] text-ink-3 hover:text-alert">
              删除
            </button>
          </div>
        )}
        {shared && (
          <p className="mt-2 text-[11px] text-amber-700">其他主题也在使用这个风格。若只想修改当前主题，请另存为副本。</p>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-ink-3">
          <span>变量：{PROMPT_VARIABLES.join(' ')}</span>
          <button onClick={() => setShowPreview(!showPreview)} className="text-[11px] text-accent hover:underline">
            {showPreview ? '看原文' : '预览变量'}
          </button>
        </div>
        <textarea
          ref={editorRef}
          aria-label="简报提示词"
          value={showPreview ? renderPromptTemplate(systemMd, {
            topic: topic?.name ?? '主题',
            ...briefDay(Date.now()),
            ...(topic?.editorialFocus ? { editorialFocus: topic.editorialFocus } : {})
          }) : systemMd}
          onChange={(e) => edit({ name, systemMd: e.target.value })}
          readOnly={showPreview}
          rows={12}
          spellCheck={false}
          className="mt-2 w-full resize-y rounded-xl border border-cream bg-white px-3 py-2 font-mono text-[11px] leading-5 text-ink outline-none focus:border-accent read-only:bg-cream/40"
        />
      </fieldset>
      {msg && <p role="status" className="mt-1.5 text-[11px] text-ink-2">{msg}</p>}

      {warnings.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-[10.5px] text-amber-700">
          {warnings.map((w) => (
            <li key={w}>· {w}</li>
          ))}
        </ul>
      )}

      {versions.length > 0 && (
        <div className="mt-2 rounded-lg border border-cream bg-cream/30 px-3 py-2">
          <div className="text-[10.5px] font-medium text-ink-3">历史版本</div>
          <ul className="mt-1 space-y-1">
            {versions.map((v) => (
              <li key={v.version} className="flex items-center gap-2 text-[10.5px] text-ink-2">
                <span className="tabular-nums">v{v.version}</span>
                <span className="text-ink-3">{new Date(v.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
                <button disabled={busy || trialBusy} onClick={() => void write(() => restore(v))} className="ml-auto text-accent hover:underline">
                  恢复
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {evaluations.length > 0 && (
        <div className="mt-2 rounded-lg border border-cream bg-cream/30 px-3 py-2">
          <div className="text-[10.5px] font-medium text-ink-3">最近评测</div>
          <ul className="mt-1 space-y-1">
            {evaluations.slice(0, 5).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 text-[10.5px] text-ink-2">
                <span className="text-amber-600">{'★'.repeat(e.rating)}</span>
                <span className="break-words">{trialLabel(e)}</span>
                {e.trial && <span className="text-ink-3">{trialBudget(e.trial)}</span>}
                <span className="text-ink-3">
                  引用 {e.metrics.cited ?? 0} · 链接率 {e.metrics.linkRate ?? 0}%
                </span>
                <span className="ml-auto text-ink-3">{new Date(e.createdAt).toLocaleDateString('zh-CN')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {trial && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/20 p-6 backdrop-blur-[2px]">
          <div className="mx-auto max-w-[860px] rounded-2xl border border-rule bg-white shadow-2xl">
            <div className="sticky top-0 flex items-center gap-3 rounded-t-2xl border-b border-rule bg-white px-5 py-3">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-bold text-ink">试跑 · {trialLabel(trial)}</div>
                <div className="text-[10.5px] text-ink-3">
                  与重新成稿使用相同选材规则 · 引用 {trial.metrics.cited}/{trial.trial.itemIds.length} · 链接率{' '}
                  {trial.metrics.linkRate}% · {trialBudget(trial.trial)}
                </div>
              </div>
              <button onClick={() => setTrial(null)} className="ml-auto text-[11px] text-ink-3 hover:text-ink">
                关闭
              </button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto px-6 py-4">
              {trial.degraded && (
                <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-700">
                  {trial.issues[0] ?? '未配置模型'}，下面仅展示原始素材。
                </p>
              )}
              <ChatMarkdown text={trialBody(trial.markdown)} />
            </div>
            <div className="border-t border-rule px-5 py-3">
              {msg && <p role="status" className="mb-2 text-[11px] text-alert">{msg}</p>}
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[11px] text-ink-3">这次结果打几分？</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    onClick={() => setRating(n)}
                    className={['text-[16px]', n <= rating ? 'text-amber-500' : 'text-ink-3/40'].join(' ')}
                    aria-label={`${n} 星`}
                  >
                    ★
                  </button>
                ))}
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="备注（可选）"
                  className="min-w-[200px] flex-1 rounded-lg border border-cream px-2.5 py-1.5 text-[11px] outline-none focus:border-accent"
                />
                <button
                  onClick={() => void saveEvaluation()}
                  disabled={trialBusy || rating < 1}
                  className="rounded-lg bg-ink px-3 py-1.5 text-[11.5px] font-medium text-paper disabled:opacity-40"
                >
                  保存评测
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
