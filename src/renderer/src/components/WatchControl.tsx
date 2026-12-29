import { useEffect, useRef, useState } from 'react'
import { watchConditionError, watchConditionHint, watchJudgmentHint } from '../../../app/story-claim'
import { enabledTopicSources, isCurrentStory } from '../../../core/domain/story'
import type { Source } from '../../../core/domain/types'
import type { StoryPayload, StoryWatch, WatchResult } from '../lib/ipc-types'
import type { useWatchCoverage } from '../lib/useWatchCoverage'
import { useStories } from '../lib/useStories'
import { TopicName } from '../lib/useTopics'

type Target =
  | { itemId: string; topicId: string }
  | { entityId: string; key: string; topicId: string }

type Props = { judgment?: string; onOpenStory?: (id: string) => void; reportPicker?: React.ReactNode } & (
  | { target: Target; coverage: ReturnType<typeof useWatchCoverage> }
  | { target: { story: StoryPayload; sources: Source[] }; coverage?: never }
)

const modes = {
  progress: ['实质进展', '发现上线、撤回、更正等变化时提醒，跳过重复报道。'],
  condition: ['满足条件', '发现符合你所写条件的报道时提醒。请写明产品名、版本或具体动作。'],
  counter: ['出现反证', '发现可能与你的判断相反的报道时提醒，请对照原文核实。'],
  weekly: ['每周汇总', '将进展收进周回顾，不发送即时提醒。']
} as const

function CriticalSources({ topicId, sources, selected, onChange }: {
  topicId: string
  sources: Source[]
  selected: string[]
  onChange: (ids: string[]) => void
}) {
  const [ids, setIds] = useState<string[] | null>()
  useEffect(() => {
    let active = true
    void window.meerkat?.topics?.sourceIds(topicId)
      .then(ids => { if (active) setIds(ids) })
      .catch(() => { if (active) setIds(null) })
    return () => { active = false }
  }, [topicId])

  const options = enabledTopicSources(sources, ids ?? [])
  const unavailable = selected.filter(id => !options.some(s => s.id === id))
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-accent">关键来源 · {selected.length ? '已选 ' + selected.length + ' 个' : '默认使用原始来源'}</summary>
      <p>全部选中来源都检查成功，才算覆盖完整。其他来源仍可提供进展。清空选择可恢复默认。</p>
      {!ids ? <p>{ids === null ? '读取失败，请重新打开编辑提醒。' : '正在读取来源…'}</p> : (
        <div className="mt-1 max-h-40 overflow-y-auto">
          {unavailable.map(id => (
            <button key={id} type="button" className="block text-alert" onClick={() => onChange(selected.filter(s => s !== id))}>
              移除不可用来源 · {sources.find(s => s.id === id)?.name ?? id}
            </button>
          ))}
          {!options.length && <p>该主题暂无可选来源。</p>}
          {options.map(({ id, name }) => (
            <label key={id} className="flex items-center gap-2">
              <input type="checkbox" checked={selected.includes(id)}
                onChange={e => onChange(e.target.checked ? [...selected, id] : selected.filter(s => s !== id))} />
              {name}
            </label>
          ))}
        </div>
      )}
    </details>
  )
}

/** Only an explicit edit can replace the reminder for an existing story. */
export function WatchControl({ target, judgment, coverage, onOpenStory, reportPicker }: Props): React.JSX.Element {
  const { stories, revision } = useStories()
  const editing = 'story' in target
  const [draft, setDraft] = useState<StoryWatch | 'quick'>()
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  useEffect(() => () => { saving.current = false }, [])
  const [error, setError] = useState('')
  // The command response only bridges the wait for the next shared list refresh.
  const [receipt, setReceipt] = useState<{ revision: number; id: string; existing?: boolean }>()
  const [confirmed, setConfirmed] = useState(false)
  const event = 'key' in target
  const checking = event || (!editing && !!draft)
  const { scope, selected } = coverage ?? {}
  const topicId = selected?.id ?? ''
  const uncovered = !!selected?.sourceCount && selected.total > 0 && !selected.covered
  const blocked = checking && (!selected?.sourceCount || !selected.total || (uncovered && !confirmed))
  const saved = editing ? target.story.watch : undefined
  const current = editing ? undefined : stories.find((s) => isCurrentStory(s,
    event ? { topicId, eventKey: target.key } : { itemId: target.itemId, topicId: topicId || target.topicId }
  ))
  const itemTopic = 'itemId' in target && (
    <>「<TopicName id={topicId || target.topicId} fallback={selected?.name} />」 · </>
  )

  const picker = !checking ? null : scope === undefined ? (
    <span role="status" className="text-[11px] text-ink-2">正在检查来源覆盖…</span>
  ) : scope === null ? (
    <button type="button" className="text-[11px] text-alert" onClick={coverage?.reload}>来源覆盖读取失败，点击重试</button>
  ) : (
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-2">
      <label className="flex items-center gap-1">跟踪主题
        <select
          className="max-w-44 rounded-md border border-rule bg-white px-2 py-1 text-ink"
          aria-label="跟踪主题" value={topicId} disabled={busy}
          onChange={(e) => {
            coverage?.change(e.target.value)
            setError('')
            setReceipt(undefined)
            setConfirmed(false)
          }}
        >
          {!selected && <option value="">请选择主题</option>}
          {scope.topics.map((t) => (
            <option key={t.id} value={t.id} disabled={!t.sourceCount}>
              {t.name} · {t.sourceCount ? `覆盖 ${t.covered}/${t.total}` : '未启用来源'}
            </option>
          ))}
        </select>
      </label>
      {!!selected?.sourceCount && <span>检查 {selected.sourceCount} 个来源，覆盖 {selected.covered}/{selected.total} 个原始来源</span>}
      {!scope.topics.some((t) => t.sourceCount) && <span>请先为主题启用信息源。</span>}
      {(selected ?? scope.topics[0])?.total === 0 && <span>原始报道已不存在。</span>}
      {uncovered && !current && (
        <label className="flex items-center gap-1 text-alert">
          未覆盖原始来源
          <input type="checkbox" aria-label="仅跟踪其他来源" disabled={busy}
            checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          仅跟踪其他来源
        </label>
      )}
    </div>
  )

  async function save(command: () => Promise<WatchResult> | undefined): Promise<void> {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const result = await command()
      if (!saving.current) return
      if (!result?.ok) {
        if (result?.coverage) {
          coverage?.show(result.coverage)
          setConfirmed(false)
          if (!draft && 'itemId' in target) setDraft('quick')
        }
        setError(result?.error || '提醒未保存，请重试。')
        return
      }
      if (!editing && result.storyId) setReceipt({ revision, id: result.storyId, existing: result.existing })
      setConfirmed(false)
      setDraft(undefined)
    } catch {
      setError('无法确认保存结果，请核对后重试。')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  function submit(watch: StoryWatch) {
    const api = window.meerkat
    const options = { topicId, watch, ...(uncovered && confirmed ? { allowUncovered: true } : {}) }
    return save(() => editing
      ? api?.stories?.configure({ id: target.story.id, watch })
      : event
        ? api?.events?.toStory({ ...target, ...options })
        : api?.stories?.start({ ...target, ...options }))
  }

  function begin(value: StoryWatch) {
    if ('itemId' in target) coverage?.reload()
    setError('')
    setDraft(value)
  }

  function cancel() {
    if ('itemId' in target) coverage?.clear()
    setDraft(undefined)
    setError('')
    setConfirmed(false)
  }

  const activeReceipt = receipt?.revision === revision ? receipt : undefined
  const storyId = current?.id ?? activeReceipt?.id
  const report = reportPicker && (
    <fieldset disabled={busy || !!draft} className="mb-2 min-w-0 basis-full">{reportPicker}</fieldset>
  )
  if (storyId && !draft) {
    const status = current
      ? current.status === 'paused' ? '已暂停' : '跟踪中'
      : activeReceipt?.existing ? '已在跟踪' : '已跟踪'
    return (
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-2">
        {report}
        {event && picker}
        <span role="status">{itemTopic}{status}</span>
        {onOpenStory
          ? <button className="text-accent hover:underline" onClick={() => onOpenStory(storyId)}>管理跟踪</button>
          : <span>可在跟踪页调整提醒</span>}
      </div>
    )
  }

  if (!draft) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 text-[11px] leading-5">
        {report}
        {picker}
        {itemTopic}
        {editing ? (
          <span className="break-words text-ink-2">
            {saved ? modes[saved.mode][0] : '关键词提醒'}{saved?.condition && ' · ' + saved.condition}
          </span>
        ) : (
          <button
            disabled={busy || blocked}
            className="font-medium text-accent hover:underline disabled:opacity-50"
            onClick={() => {
              if (event) void submit({ mode: 'progress' })
              // A previously selected watch may have ended in another window.
              else if (selected && selected.id !== target.topicId) setDraft('quick')
              else void save(() => window.meerkat?.stories?.start({ ...target, watch: 'quick' }))
            }}
          >
            有实质进展再告诉我
          </button>
        )}
        <button
          className="text-ink-2 hover:text-accent hover:underline"
          disabled={busy}
          onClick={() => begin(saved ?? { mode: 'progress' })}
        >
          {editing ? '编辑提醒' : '设置提醒'}
        </button>
        {error && <span role="alert" className="text-alert">{error}</span>}
      </div>
    )
  }

  const quick = draft === 'quick'
  const watch: StoryWatch = quick ? { mode: 'progress' } : draft
  const { mode } = watch
  const condition = watch.condition?.trim()
  const required = mode === 'condition'
  const conditionError = watchConditionError(watch)
  const hint = conditionError ?? watchConditionHint(watch)
  const judgmentHint = mode === 'counter' && judgment ? watchJudgmentHint(judgment) : undefined
  const invalid = !!current || blocked || !!conditionError || (mode === 'counter' && !judgment)
  return (
    <form
      className="w-full rounded-xl border border-rule bg-cream/30 p-3 text-[11.5px] leading-5 text-ink-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !invalid) void submit({
          mode, ...(condition && { condition }),
          ...(watch.criticalSourceIds?.length && { criticalSourceIds: watch.criticalSourceIds })
        })
      }}
    >
      <fieldset disabled={busy}>
        <legend className="font-bold text-ink">{quick ? '有实质进展再告诉我' : '什么时候告诉我？'}</legend>
        {report}
        {picker}
        {current ? (
          <span role="status">该主题已在跟踪，可在跟踪页调整提醒。</span>
        ) : !quick && (
          <>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(Object.keys(modes) as StoryWatch['mode'][]).map((key) => (
                <button
                  key={key} type="button" aria-pressed={key === mode}
                  disabled={key === 'counter' && !judgment}
                  onClick={() => { setError(''); setDraft({ ...watch, mode: key }) }}
                  className="rounded-full border border-rule bg-white px-2.5 py-0.5 text-ink-2 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent disabled:opacity-50"
                >
                  {modes[key][0]}
                </button>
              ))}
            </div>
            <p className="mt-2">{modes[mode][1]}</p>
            {!judgment && saved?.mode !== 'counter' && <p>先保存判断，才能启用反证提醒。</p>}
            {editing && (
              <CriticalSources topicId={target.story.topicId} sources={target.sources}
                selected={watch.criticalSourceIds ?? []} onChange={ids => setDraft({ ...watch, criticalSourceIds: ids })} />
            )}
            <label className="mt-2 block">
              等待的变化{required ? '（必填）' : '（选填）'}
              <input
                aria-label="等待的变化" required={required} maxLength={160}
                placeholder="例如，自托管版本正式发布"
                className="mt-1 w-full rounded-lg border border-rule bg-white px-2.5 py-1.5 text-[12px] text-ink focus:border-accent"
                value={watch.condition ?? ''}
                onChange={(e) => {
                  setError('')
                  const value = e.target.value
                  setDraft({ ...watch, condition: value })
                }}
              />
            </label>
            <div aria-live="polite">
              {hint && <p className={conditionError ? 'mt-1 text-alert' : 'mt-1 text-ink-2'}>{hint}</p>}
              {judgmentHint && <p className="mt-1 text-alert">{judgmentHint}</p>}
            </div>
          </>
        )}
        {error && <p role="alert" className="mt-1 text-alert">{error}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="mr-auto text-[10.5px] text-ink-2">仅在本地匹配已采集的报道，可能漏报或误报。</span>
          <button type="button" className="px-2 hover:text-ink" onClick={cancel}>取消</button>
          <button type="submit" disabled={invalid} className="rounded-md bg-ink px-3 py-1 font-medium text-paper disabled:opacity-40">
            {editing ? '保存提醒' : '开始跟踪'}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
