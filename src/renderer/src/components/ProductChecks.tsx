import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CheckEntry, CheckHistory } from '../../../core/domain/check-history'
import { PRODUCTS } from '../../../core/domain/product'
import type { StoriesBridge, StoryPayload } from '../lib/ipc-types'
import { useStories } from '../lib/useStories'
import { EvidenceSource } from './StoryUpdateView'

export type ReadChecks = StoriesBridge['checkHistory']

type Props = {
  story: StoryPayload
  read: ReadChecks
  historyOpen: boolean
  close: () => void
  inspect: (tag: string) => void
}

const days = { unknown: '记录不全', unchecked: '未检查', inactive: '未跟踪', future: '未到', checked: '已检查' }
const changes = { active: '开始或恢复跟踪', paused: '暂停跟踪', archived: '结束跟踪' }
const initial = { active: '周初跟踪中', paused: '周初已暂停', archived: '周初已结束' }
const deliveries = { failed: '投递失败', system: '已请求系统通知', inApp: '已请求站内提醒' }
const link = 'font-medium text-accent hover:underline disabled:opacity-40 disabled:no-underline'

function localDay() {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}

function dateFormat(zone: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).format
}

function Scope({ history }: { history: CheckHistory }) {
  const { product, topic, source, zone } = history
  return <p className="text-ink-2">
    {topic} · <EvidenceSource url={source} sourceName={PRODUCTS[product].repo + ' 官方发布'} /> · {zone}
  </p>
}

function Result({ entry, when, inspect }: {
  entry: CheckEntry; when: (at: number) => string; inspect: Props['inspect']
}) {
  return <>
    <p className="text-ink-2">核对范围 · {when(entry.since)} 至批次开始 {when(entry.batchId)}</p>
    <p>{entry.verifiedAt !== undefined ? '最近完整检查 · ' + when(entry.verifiedAt) : '尚无完整检查'}</p>
    {entry.gap && <p className="text-amber-800">缺口 · {entry.gap}</p>}
    <p>进展 {entry.progress} 条 · 更正 {entry.corrections} 条 · {entry.reminded ? '已产生提醒' : '未产生提醒'}
      {(entry.reminded || entry.progress + entry.corrections > 0) && (entry.pending ? ' · 当前 ' + entry.pending + ' 条待看' : ' · 当前已看')}
      {entry.reminded && <> · {entry.delivery ? deliveries[entry.delivery] : '投递状态未知'}（是否收到待确认）</>}</p>
    {entry.releases.length > 0 && <div className="mt-1 max-h-56 divide-y divide-rule overflow-auto">
      {entry.releases.map((row, i) => <div key={i} className="py-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <button className={link + ' min-w-0 break-words text-left'} onClick={() => inspect(row.tag)}>核对 {row.tag}</button>
          <span>{row.stage} · {row.publishedAt !== undefined ? '发布于 ' + when(row.publishedAt) : '观察于 ' + when(entry.at)}</span>
          <EvidenceSource url={row.url} sourceName="官方原文" />
        </div>
        <blockquote className="whitespace-pre-wrap border-l-2 border-rule pl-2 text-ink-2">
          当时所见{row.clipped && '（节选）'} · {row.quote || '只有发布记录，没有功能正文。'}
        </blockquote>
        {row.change && <p className="text-amber-800">后续变化 · {row.change}</p>}
      </div>)}
    </div>}
    {entry.omitted > 0 && <p className="text-amber-800">另有 {entry.omitted} 条原记录缺失或超出保留上限，无法逐条回溯。</p>}
  </>
}

function Current({ history, story, inspect }: { history: CheckHistory } & Pick<Props, 'story' | 'inspect'>) {
  const { latest, warning } = history
  const when = dateFormat(history.zone)
  const legacy = story.check || story.lastMatchAt !== undefined || !history.known
  return <>
    <Scope history={history} />
    {warning && <p role="alert" className="text-amber-800">{warning}</p>}
    {latest ? <>
      <p className="mt-1">{warning ? '上次保存的检查' : '最近一次尝试'} · {when(latest.at)} · <strong className={latest.complete ? 'text-accent' : 'text-amber-800'}>
        {latest.complete ? '检查完整' : '检查有缺口'}</strong> · {latest.reason}</p>
      <Result entry={latest} when={when} inspect={inspect} />
    </> : legacy ? <p className="text-amber-800">此前检查明细缺失，无法确认当时所见。
      {story.check && '最近一次尝试 · ' + when(story.check.at)}
      {story.check?.verifiedAt !== undefined && ' · 最近完整检查 ' + when(story.check.verifiedAt)}
    </p> : <p className="mt-1 font-medium">{story.status === 'active' && !warning && '等待首次检查 · '}尚无完整检查</p>}
    {story.status === 'active' && (!latest?.complete || warning) && <p className="text-ink-2">
      可选择「重新检查主题」{history.scheduled ? '，或等待主题的下一次排程。' : '。本主题未启用定时检查。'}
    </p>}
  </>
}

function Week({ history, inspect }: { history: CheckHistory; inspect: Props['inspect'] }) {
  const { start, end, closed, known, active, reminders, checks } = history
  const when = dateFormat(history.zone)
  return <>
    <p className="font-medium text-ink">{start} 至 {end} · {closed ? '已结束' : '本周尚未结束'}</p>
    <Scope history={history} />
    <p className={known ? 'my-1' : 'my-1 text-amber-800'}>
      {history.initial && initial[history.initial] + ' · '}
      {!known ? '记录不全，无法确认整周情况' : !active ? '当周未跟踪' : checks.length + ' 次检查 · ' + reminders + ' 次提醒'}
    </p>
    <ol className="mb-1 flex flex-wrap gap-1">
      {history.days.map(item => <li key={item.day} className="min-w-14 flex-1 rounded-md bg-white py-1 text-center">
        <div className="text-ink-2">{item.day.slice(5)}</div>
        <div className={item.status === 'unchecked' || item.status === 'unknown' ? 'text-amber-800' : 'text-ink'}>
          {item.status === 'checked' ? item.count + ' 次' : days[item.status]}
        </div>
      </li>)}
    </ol>
    {history.changes.map((change, index) => <p key={index}>{when(change.at)} · {changes[change.status]}</p>)}
    {checks.map(entry => <details key={entry.batchId} className="mt-1 rounded-md bg-white px-2 py-1">
      <summary className="cursor-pointer">
        观察于 {when(entry.at)} · <strong className={entry.complete ? 'text-accent' : 'text-amber-800'}>
          {entry.complete ? '检查完整' : '检查有缺口'}</strong> · {entry.reason}
      </summary>
      <Result entry={entry} when={when} inspect={inspect} />
    </details>)}
  </>
}

export function ProductChecks({ story, read, historyOpen, inspect, close }: Props) {
  const { revision } = useStories()
  const panel = useRef<HTMLElement>(null)
  const [selected, setSelected] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [reply, setReply] = useState<{ day: string; zone: string; revision: number; value: CheckHistory | null }>()
  const today = localDay()
  const day = selected ?? today
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  // Retain the expanded batch and keyboard focus across read-state changes within a week.
  const history = reply?.day === day && reply.zone === zone && (historyOpen || revision === reply.revision)
    ? reply.value : undefined

  useLayoutEffect(() => {
    if (historyOpen) panel.current?.focus()
    else setSelected(undefined)
  }, [historyOpen])

  useEffect(() => {
    if (!historyOpen || history?.closed) return
    const midnight = new Date()
    midnight.setHours(24, 0, 0, 0)
    const timer = setTimeout(() => setAttempt(n => n + 1), midnight.getTime() - Date.now())
    return () => clearTimeout(timer)
  }, [historyOpen, history?.closed, today, zone])

  useEffect(() => {
    let current = true
    const receive = (value: CheckHistory | null) => {
      if (current) setReply({ day, zone, revision, value: value?.id === story.id && value.product === story.productId ? value : null })
    }
    void read({ id: story.id, day, zone }).then(receive, () => receive(null))
    return () => { current = false }
  }, [story.id, story.productId, day, zone, revision, attempt, read])

  return <section ref={panel} aria-label={historyOpen ? '检查历史' : '检查状态'} tabIndex={-1}
    className="mt-2 rounded-lg bg-cream/60 px-3 py-2 text-ink"
    onKeyDown={event => {
      if (historyOpen && event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.stopPropagation()
        event.preventDefault()
        close()
      }
    }}>
    {historyOpen && <div className="mb-1 flex flex-wrap items-center gap-x-4">
      <strong className="mr-auto">检查历史</strong>
      <button className={link + ' aria-disabled:opacity-40'} aria-disabled={!history}
        onClick={() => history && setSelected(history.previous)}>上一周</button>
      <button className={link + ' aria-disabled:opacity-40'} aria-disabled={!history?.closed}
        onClick={() => history?.closed && setSelected(history.next)}>下一周</button>
      <button className={link} onClick={() => setSelected(undefined)}>回到本周</button>
    </div>}
    {history && reply?.revision !== revision && <p role="status">正在更新，暂时显示上次读取的记录。</p>}
    {history === undefined ? <p role="status">正在读取检查记录…</p>
      : history === null ? <p role="alert" className="text-alert">无法读取检查记录。<button className={link}
        onClick={() => { panel.current?.focus(); setReply(undefined); setAttempt(attempt + 1) }}>重试读取</button></p>
      : historyOpen ? <Week history={history} inspect={inspect} />
      : <Current history={history} story={story} inspect={inspect} />}
  </section>
}
