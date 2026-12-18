import { useEffect, useReducer, useState } from 'react'
import { describeNext, describeSchedule, type ScheduleConfig } from '../../../app/schedule'
import type { MeerkatBridge, SchedulePayload } from '../lib/ipc-types'

export function TopicSchedule({ topicId }: { topicId: string }): React.JSX.Element {
  const api = window.meerkat?.schedule
  if (!topicId) return <p className="mt-4 text-[12px] text-ink-3">请先选择主题。</p>
  if (!api) return <p className="mt-4 text-[12px] text-ink-3">排程不可用，请在桌面应用内查看。</p>
  return <ScheduleEditor key={topicId} topicId={topicId} api={api} />
}

function ScheduleEditor({ topicId, api }: {
  topicId: string
  api: NonNullable<MeerkatBridge['schedule']>
}): React.JSX.Element {
  const [schedule, setSchedule] = useState<SchedulePayload | 'loading' | 'failed'>('loading')
  const [pending, setPending] = useState<ScheduleConfig | null>(null)
  const [error, setError] = useState('')
  const [revision, reload] = useReducer((n: number) => n + 1, 0)

  useEffect(() => window.meerkat?.onBriefUpdated?.(reload), [reload])
  useEffect(() => {
    let active = true
    void api.get(topicId).then((snapshot) => {
      if (!active) return
      // A brief update only refreshes the recorded run time. A concurrent save owns the edit.
      setSchedule((prev) => typeof prev === 'string' ? snapshot : { ...prev, lastRunAt: snapshot.lastRunAt })
    }).catch(() => {
      if (active) setSchedule('failed')
    })
    return () => { active = false }
  }, [api, topicId, revision])

  if (schedule === 'loading') return <p className="mt-4 text-[12px] text-ink-3" role="status">正在加载排程…</p>
  if (schedule === 'failed') {
    return (
      <p className="mt-4 text-[12px] text-ink-3" role="alert">
        排程加载失败
        <button className="ml-2 text-accent hover:underline" onClick={() => {
          setSchedule('loading')
          reload()
        }}>重试</button>
      </p>
    )
  }

  const cfg = pending ?? schedule
  const saving = pending !== null
  async function save(change: Partial<ScheduleConfig>): Promise<void> {
    if (saving) return
    const { enabled, hour, minute } = cfg
    const next = { enabled, hour, minute, ...change }
    setError('')
    setPending(next)
    try {
      const result = await api.set({ topicId, ...next })
      if (result.ok) setSchedule((prev) => typeof prev === 'string' ? prev : { ...prev, ...next })
      else setError(result.error ?? '排程保存失败')
    } catch (e) {
      setError(e instanceof Error ? e.message : '排程保存失败')
    } finally {
      setPending(null)
    }
  }

  return (
    <>
      <div className="mt-4 flex items-center justify-between border-t border-cream pt-4">
        <span className="text-[13px] text-ink">启用定时</span>
        <button
          aria-label="启用定时"
          disabled={saving}
          onClick={() => void save({ enabled: !cfg.enabled })}
          className={[
            'relative h-6 w-11 rounded-full transition-colors',
            cfg.enabled ? 'bg-ink' : 'bg-cream'
          ].join(' ')}
          aria-pressed={cfg.enabled}
        >
          <span
            className={[
              'absolute top-0.5 h-5 w-5 rounded-full bg-paper transition-all',
              cfg.enabled ? 'left-[22px]' : 'left-0.5'
            ].join(' ')}
          />
        </button>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <TimeField
          label="时"
          value={cfg.hour}
          max={23}
          disabled={!cfg.enabled}
          readOnly={saving}
          onChange={(v) => void save({ hour: v })}
        />
        <span className="text-[13px] text-ink-3">:</span>
        <TimeField
          label="分"
          value={cfg.minute}
          max={59}
          disabled={!cfg.enabled}
          readOnly={saving}
          onChange={(v) => void save({ minute: v })}
        />
        <div className="ml-auto text-right">
          <div className="text-[12px] font-medium text-ink">{describeSchedule(cfg)}</div>
          <div className="text-[11px] text-ink-3">
            {cfg.enabled ? `下次 ${describeNext(Date.now(), cfg)}` : '不会自动运行'}
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2 border-t border-cream pt-3 text-[11px] text-ink-3">
        <span>
          上次运行：
          {schedule.lastRunAt ? new Date(schedule.lastRunAt).toLocaleString('zh-CN', { hour12: false }) : '从未运行'}
        </span>
      </div>
      {error && <p role="alert" className="mt-2 text-[12px] text-alert">{error}</p>}
    </>
  )
}

function TimeField({
  label,
  value,
  max,
  disabled,
  readOnly,
  onChange
}: {
  label: string
  value: number
  max: number
  disabled: boolean
  readOnly: boolean
  onChange: (v: number) => void
}): React.JSX.Element {
  return (
    <label className="flex flex-col items-center gap-1">
      <input
        type="number"
        min={0}
        max={max}
        value={value}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(e) => {
          const n = Number(e.target.value)
          if (Number.isInteger(n) && n >= 0 && n <= max) onChange(n)
        }}
        className="w-16 rounded-lg border border-cream bg-white px-2 py-1.5 text-center text-[13px] tabular-nums text-ink outline-none focus:border-accent disabled:opacity-40"
      />
      <span className="text-[10px] text-ink-3/70">{label}</span>
    </label>
  )
}
