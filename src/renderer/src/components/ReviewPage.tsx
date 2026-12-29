import { useEffect, useState } from 'react'
import type { WeeklyReview } from '../../../app/weekly-review'
import type { EventNotePayload } from '../lib/ipc-types'
import { dispositions, conditions } from '../../../core/domain/recheck'
import { PRODUCTS } from '../../../core/domain/product'
import { StoryUpdateView, storyTime } from './StoryUpdateView'
import { DecisionEvidence } from './DecisionEvidence'
import { storyUpdateKey } from '../../../core/domain/story'

const EVENT_LABEL: Record<string, string> = {
  funding: '融资',
  product: '产品',
  layoff: '裁员',
  regulation: '监管',
  security: '安全',
  research: '研究',
  partnership: '合作',
  other: '其他'
}

/** Fetch one weekly snapshot so notes and counts always cover the same range. */
export function ReviewPage({ onGoToday, storyRevision, onOpenProduct }: { onGoToday: () => void; storyRevision?: number; onOpenProduct?: (id: string) => void }): React.JSX.Element {
  const [review, setReview] = useState<WeeklyReview | null>(null)
  const [revision, setRevision] = useState(0)
  const [failed, setFailed] = useState(false)
  const reload = () => setRevision((n) => n + 1)
  const [editingEvent, setEditingEvent] = useState('')
  const [eventDraft, setEventDraft] = useState('')
  const [eventError, setEventError] = useState('')

  useEffect(() => {
    let cancelled = false
    setFailed(false)
    async function load(): Promise<void> {
      try {
        const data = await window.meerkat?.reviewWeek?.()
        if (!data) throw new Error('周回顾不可用')
        if (!cancelled) setReview(data)
      } catch {
        if (!cancelled) setFailed(true)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [revision, storyRevision])

  if (failed) {
    return (
      <div className="px-10 py-16 text-[13px] text-ink-3" role="alert">
        周回顾加载失败
        <button onClick={reload} className="ml-3 text-accent hover:underline">重试</button>
      </div>
    )
  }
  if (!review) {
    return <div className="px-10 py-16 text-[13px] text-ink-3">加载中…</div>
  }
  const { decisions, eventNotes, storyUpdates = [], productActions = [], productGaps = [], productUpdates = [] } = review

  const saveEventNote = async (note: EventNotePayload): Promise<void> => {
    const text = eventDraft.trim()
    if (!text) {
      setEventError('写一句判断')
      return
    }
    const r = await window.meerkat?.events?.noteSave({
      eventKey: note.eventKey,
      note: text,
      ...(note.entityId ? { entityId: note.entityId } : {}),
      ...(note.title ? { title: note.title } : {}),
      ...(note.eventType ? { eventType: note.eventType } : {}),
      ...(note.latestAt !== undefined ? { latestAt: note.latestAt } : {})
    })
    if (!r?.ok) {
      setEventError(r?.error ?? '保存失败')
      return
    }
    reload()
    setEditingEvent('')
    setEventError('')
  }

  const removeEventNote = async (eventKey: string): Promise<void> => {
    const r = await window.meerkat?.events?.noteRemove(eventKey)
    if (r?.ok) reload()
  }

  return (
    <div className="mx-auto max-w-[860px] px-8 pb-24 pt-7">
      <p className="mb-5 text-[12px] text-ink-3">
        {review.from} 至 {review.through}（北京时间） · 最近 7 天
      </p>

      {productGaps.length > 0 && (
        <section className="mb-5 space-y-2.5 text-[12px] leading-5 text-ink-2">
          <h2 className="text-[14px] font-semibold text-ink">当前待核事项 · {productGaps.length}</h2>
          {productGaps.map(gap => (
            <article key={gap.id} className="rounded-xl bg-amber-50 px-5 py-3">
              <p className="text-amber-800">{gap.title} · {gap.reason}</p>
              <p>最近完整检查 · {gap.verifiedAt !== undefined ? storyTime.format(gap.verifiedAt) : '尚无'}
                <button className="ml-3 text-accent" onClick={() => onOpenProduct?.(gap.id)}>回到复核</button>
              </p>
            </article>
          ))}
        </section>
      )}
      {productActions.length > 0 && (
        <section className="mb-5 space-y-2.5 text-[12px] leading-5 text-ink-2">
          <h2 className="text-[14px] font-semibold text-ink">本周产品决定</h2>
          {productActions.map((action, index) => (
            <article className="card break-words px-5 py-4" key={index}>
              <div className="flex flex-wrap items-baseline gap-2">
                <strong className="text-ink">{PRODUCTS[action.productId].name} · {dispositions[action.disposition]}</strong>
                <span>{storyTime.format(action.at)}</span>
                <button className="ml-auto text-accent hover:underline" onClick={() => onOpenProduct?.(action.storyId)}>查看跟踪</button>
              </div>
              {action.note && <p className="mt-1 whitespace-pre-wrap font-medium text-ink">我的判断 · {action.note}</p>}
              <p>当时条件 · {conditions[action.preference.condition]}
                {action.preference.version && ' · 在用版本 ' + action.preference.version}
                {action.preference.environment && ' · 部署环境 ' + action.preference.environment}
                {action.preference.requirement && ' · 重测条件 ' + action.preference.requirement}
              </p>
              <p>当时规则核对 · {action.assessment.reason}</p>
              <DecisionEvidence action={action} changes={action.changes} />
            </article>
          ))}
        </section>
      )}
      {eventNotes.length > 0 && (
        <section className="mb-5">
          <h2 className="mb-2 text-[14px] font-semibold text-ink">事件判断</h2>
          <div className="space-y-2.5">
            {eventNotes.map((n) => (
              <article key={n.eventKey} className="card px-5 py-4">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-[13px] font-semibold text-ink">{n.title || '未命名事件'}</span>
                  <span className="rounded bg-cream px-1.5 py-0.5 text-[9.5px] text-ink-3">
                    {EVENT_LABEL[n.eventType ?? 'other'] ?? '事件'}
                  </span>
                  <span className="text-[10.5px] text-ink-3">
                    {n.entityId ? `${n.entityId} · ` : ''}
                    {new Date(n.updatedAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })}
                  </span>
                  <span className="ml-auto flex gap-2 text-[10px] text-ink-3">
                    <button
                      onClick={() => {
                        setEditingEvent(n.eventKey)
                        setEventDraft(n.note)
                        setEventError('')
                      }}
                      className="hover:text-accent"
                    >
                      编辑
                    </button>
                    <button onClick={() => void removeEventNote(n.eventKey)} className="hover:text-alert">
                      删除
                    </button>
                  </span>
                </div>
                {editingEvent === n.eventKey ? (
                  <div className="mt-2">
                    <textarea
                      autoFocus
                      rows={3}
                      value={eventDraft}
                      onChange={(e) => setEventDraft(e.target.value)}
                      className="w-full resize-y rounded-lg border border-accent/40 bg-white px-3 py-2 text-[12px] leading-relaxed outline-none"
                    />
                    <div className="mt-1.5 flex items-center gap-2">
                      <button onClick={() => void saveEventNote(n)} className="rounded bg-ink px-2.5 py-1 text-[10.5px] text-paper">
                        保存
                      </button>
                      <button onClick={() => setEditingEvent('')} className="text-[10.5px] text-ink-3 hover:text-ink">
                        取消
                      </button>
                      {eventError && <span className="text-[10.5px] text-alert">{eventError}</span>}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 whitespace-pre-wrap border-l-2 border-accent/30 pl-3 text-[13px] leading-6 text-ink-2">
                    {n.note}
                  </p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {decisions.length === 0 && eventNotes.length === 0 && storyUpdates.length + productActions.length + productGaps.length + productUpdates.length === 0 ? (
        <div className="card grid min-h-[240px] place-items-center px-6 py-10 text-center">
          <div>
            <p className="text-[13px] font-medium text-ink">最近 7 天还没有判断记录</p>
            <p className="mt-2 max-w-[44ch] text-[11.5px] leading-relaxed text-ink-3">
              展开简报条目，点「＋ 记下我的判断」。保存后即可在这里回看当时的理由。
            </p>
            <button onClick={onGoToday} className="mt-4 rounded-lg border border-cream px-3 py-1.5 text-[12px] text-ink-2 hover:border-accent">
              回到今日简报
            </button>
          </div>
        </div>
      ) : decisions.length > 0 && (
        <div className="mb-5 space-y-2.5">
          <h2 className="text-[14px] font-semibold text-ink">内容判断</h2>
          {decisions.map((d) => (
            <article key={d.itemId} className="card px-5 py-4">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                {d.url ? (
                  <a href={d.url} target="_blank" rel="noreferrer" className="text-[13px] font-semibold text-ink hover:text-accent hover:underline">
                    {d.title || '未命名内容'}
                  </a>
                ) : (
                  <span className="text-[13px] font-semibold text-ink">{d.title || '未命名内容'}</span>
                )}
                <span className="text-[10.5px] text-ink-3">
                  {d.sourceName ? `${d.sourceName} · ` : ''}
                  {new Date(d.updatedAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap border-l-2 border-accent/30 pl-3 text-[13px] leading-6 text-ink-2">
                {d.note}
              </p>
            </article>
          ))}
        </div>
      )}

      {productUpdates.length > 0 && (
        <section className="mb-5 space-y-2.5">
          <h2 className="text-[14px] font-semibold text-ink">官方发布与更正</h2>
          {productUpdates.map(update => <StoryUpdateView key={storyUpdateKey(update)} update={update} />)}
        </section>
      )}

      {storyUpdates.length > 0 && (
        <section className="mb-5 space-y-2.5">
          <h2 className="text-[14px] font-semibold text-ink">跟踪进展 · 每周汇总</h2>
          {storyUpdates.map((update) => (
            <article key={storyUpdateKey(update)} className="card px-5 py-4">
              <h3 className="text-[13px] font-semibold text-ink">{update.storyTitle}</h3>
              <StoryUpdateView update={update} />
            </article>
          ))}
        </section>
      )}

      <footer className="mt-5 border-t border-rule pt-4 text-[11.5px] text-ink-2">
        <dl className="flex flex-wrap gap-x-5 gap-y-1">
          {[
            ['产品决定', productActions.length],
            ['内容判断', decisions.length],
            ['事件判断', eventNotes.length],
            ['有判断的天数', review.activeDays],
            ['主题简报期数', review.briefCount],
            ['无新条目的简报', review.noChangeCount]
          ].map(([label, value]) => (
            <div key={label} className="flex gap-1">
              <dt>{label}</dt><dd className="font-semibold tabular-nums text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-ink-3">仅统计本机记录。判断按最后更新时间统计，产品决定按记录时间统计。同一主题每天只计最后一期简报。</p>
      </footer>
    </div>
  )
}
