import { useState } from 'react'
import type { Bucket, SelectionPolicy } from '../../../core/domain/types'
import { BUCKETS, BUCKET_LABEL } from '../../../core/domain/types'
import type { TopicPayload } from '../lib/ipc-types'
import { resolveSelectionPolicy } from '../../../app/selection-policy'
import { SelectionReplay } from './SelectionReplay'

interface Props {
  topicId: string
  topics: TopicPayload[]
  onTopicsChanged: () => void | Promise<void>
}

const splitWords = (raw: string): string[] =>
  raw
    .split(/[\n,，、;；]+/)
    .map((w) => w.trim())
    .filter(Boolean)

/**
 * 选材策略：决定模型"从什么范围里选"。
 *
 * prompt 管怎么写，这里管窗口/候选数/目标条数/板块/关键词偏置。
 */
export function SelectionPolicySettings(props: Props): React.JSX.Element {
  return <PolicyEditor key={props.topicId} {...props} />
}

function toDraft(saved?: SelectionPolicy) {
  const policy = resolveSelectionPolicy(saved)
  return {
    ...policy,
    boostKeywords: policy.boostKeywords.join('\n'),
    suppressKeywords: policy.suppressKeywords.join('\n')
  }
}

function PolicyEditor({ topicId, topics, onTopicsChanged }: Props): React.JSX.Element {
  const topic = topics.find((t) => t.id === topicId)
  // 后台更新会重新加载主题和统计。只在用户编辑后保留独立草稿。
  const [draft, setDraft] = useState<ReturnType<typeof toDraft> | null>(null)
  const policy = draft ?? toDraft(topic?.selectionPolicy)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const edit = (patch: Partial<typeof policy>): void => {
    setDraft({ ...policy, ...patch })
    setMsg('')
  }

  const toggleBucket = (b: Bucket): void => {
    const { buckets } = policy
    edit({ buckets: buckets.includes(b) ? buckets.filter((x) => x !== b) : [...buckets, b] })
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    const payload = resolveSelectionPolicy({
      ...policy,
      boostKeywords: splitWords(policy.boostKeywords),
      suppressKeywords: splitWords(policy.suppressKeywords)
    })
    const res = await window.meerkat?.topics?.update({ id: topicId, selectionPolicy: payload }).catch(() => undefined)
    setBusy(false)
    if (!res?.ok) return setMsg(res?.error ?? '保存失败')
    // 列表异步刷新期间继续编辑时，必须基于已确认的新值。
    setDraft(toDraft(payload))
    setMsg('已保存')
    await onTopicsChanged()
  }

  const reset = (): void => {
    setDraft(toDraft())
    setMsg('已恢复默认值，记得保存')
  }

  const num = (key: 'windowHours' | 'maxItems' | 'targetMin' | 'targetMax', label: string, min: number, max: number): React.JSX.Element => (
    <label className="grid gap-1.5 text-[12px] font-medium text-ink-2">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={policy[key]}
        onChange={(e) => edit({ [key]: Number(e.target.value) })}
        className="w-full min-w-0 rounded-lg border border-rule bg-white px-3 py-1.5 text-[13px] text-ink outline-none focus:border-accent"
      />
    </label>
  )

  return (
    <fieldset disabled={busy} className="card min-w-0 px-5 py-5">
      <div className="grid grid-cols-4 gap-3">
        {num('windowHours', '回看窗口（小时）', 1, 336)}
        {num('maxItems', '候选上限', 10, 200)}
        {num('targetMin', '目标最少', 1, 60)}
        {num('targetMax', '目标最多', 1, 60)}
      </div>

      <div className="mt-5 text-[12px] font-medium text-ink-2">参与选材的板块</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {BUCKETS.map((b) => (
          <button
            key={b}
            onClick={() => toggleBucket(b)}
            aria-pressed={policy.buckets.includes(b)}
            className={[
              'rounded-full border px-2.5 py-1 text-[11.5px] transition-colors',
              policy.buckets.includes(b)
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-rule text-ink-3 hover:border-accent hover:text-ink'
            ].join(' ')}
          >
            {BUCKET_LABEL[b]}
          </button>
        ))}
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <label className="text-[12px] font-medium text-ink-2">
          加权关键词（+1.5 分）
          <textarea
            value={policy.boostKeywords}
            onChange={(e) => edit({ boostKeywords: e.target.value })}
            rows={3}
            placeholder="例如：融资，开源，监管"
            className="mt-1.5 block w-full resize-y rounded-lg border border-rule bg-white px-3 py-2 text-[12px] font-normal text-ink outline-none focus:border-accent"
          />
        </label>
        <label className="text-[12px] font-medium text-ink-2">
          降权关键词（−2.5 分）
          <textarea
            value={policy.suppressKeywords}
            onChange={(e) => edit({ suppressKeywords: e.target.value })}
            rows={3}
            placeholder="例如：教程，招聘"
            className="mt-1.5 block w-full resize-y rounded-lg border border-rule bg-white px-3 py-2 text-[12px] font-normal text-ink outline-none focus:border-accent"
          />
        </label>
      </div>

      <p className="mt-2 text-[11.5px] text-ink-3">多个关键词用逗号或换行分隔。</p>
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-rule pt-4">
        <button
          onClick={() => void save()}
          disabled={policy.targetMin > policy.targetMax}
          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-paper disabled:opacity-40"
        >
          保存策略
        </button>
        <button onClick={reset} className="px-1 py-1.5 text-[12px] text-ink-2 hover:text-ink">
          恢复默认
        </button>
        {topic && <SelectionReplay topic={topic} />}
      </div>
      {policy.targetMin > policy.targetMax && (
        <p className="mt-1 text-[10.5px] text-alert">目标最少不能大于目标最多</p>
      )}
      {msg && <p className="mt-1 text-[10.5px] text-ink-3">{msg}</p>}
    </fieldset>
  )
}
