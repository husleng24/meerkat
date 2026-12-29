import { useEffect, useRef, useState } from 'react'
import { PRODUCTS, productIds, type ProductHistoryEntry, type ProductId, type ProductPreview } from '../../../core/domain/product'
import type { ProductTarget } from '../../../app/product-watch'
import type { StoriesBridge, TopicPayload } from '../lib/ipc-types'
import { useStories } from '../lib/useStories'
import { EvidenceSource } from './StoryUpdateView'

const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric' })

function ReleaseEntry({ entry }: { entry: ProductHistoryEntry }) {
  return (
    <div className="break-words py-2 text-[11.5px] leading-5 text-ink-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold text-ink">{entry.tag}</span>
        <span>{entry.label}</span>
        <span className="text-ink-3">{entry.publishedAt === undefined
          ? '采集于 ' + date.format(entry.observedAt) : '发布于 ' + date.format(entry.publishedAt)}</span>
        <span className="ml-auto"><EvidenceSource sourceName="原文" url={entry.url} /></span>
      </div>
      {entry.title && entry.title !== entry.tag && <p className="text-ink">{entry.title}</p>}
      <p>{entry.explanation}</p>
    </div>
  )
}

interface Props {
  topics: TopicPayload[]
  placement?: 'today' | 'tracking'
  activeTopic?: string
  onOpen: (storyId: string) => void
}

/** Source changes are authorized only for the exact preview the user accepted. */
export function NewProductTracking({ topics, activeTopic, onOpen, placement = 'tracking' }: Props) {
  const [target, setTarget] = useState<ProductTarget>()
  const [preview, setPreview] = useState<ProductPreview>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const api = window.meerkat?.stories
  const topic = topics.find(t => t.id === target?.topicId)
  const available = !!topic

  const panel = useRef<HTMLElement>(null)

  function choose(next?: ProductTarget) {
    setTarget(next)
    setPreview(undefined)
    setError('')
  }

  useEffect(() => {
    if (!target || !available || !api?.productPreview) return
    let active = true
    void api.productPreview(target).then(value => {
      if (active) setPreview(value)
    }).catch(() => {
      if (active) setError('无法读取本地预览，请重试。')
    })
    return () => { active = false }
  }, [api, target, available])

  async function confirm() {
    if (!target || !api || !available || !preview || preview.error || preview.storyId || saving) return
    setSaving(true)
    try {
      const result = await api.startProduct({ ...target, token: preview.token })
      if (!panel.current) return
      if (!result.ok) {
        setError(result.error)
        return
      }
      choose()
      onOpen(result.storyId)
    } catch {
      setError('无法确认跟踪是否已开启，请重新预览。')
    } finally {
      setSaving(false)
    }
  }

  if (!api?.productPreview) return null
  if (!target) {
    const initial = topics.find(t => t.id === activeTopic) ?? topics[0]
    return (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-2">
        <span>关注产品的正式发布与更正</span>
        <button className={placement === 'today'
          ? 'py-2 hover:text-accent hover:underline'
          : 'rounded-lg bg-ink px-3 py-2 font-medium text-white hover:opacity-90'}
          onClick={() => choose({ productId: productIds[0]!, topicId: initial?.id ?? '' })}>
          跟踪产品
        </button>
      </div>
    )
  }

  const selectClass = 'min-w-0 rounded-lg border border-rule bg-white px-2 py-1.5 text-[12px] text-ink'
  return (
    <section ref={panel} aria-label="跟踪产品" className="mb-4 space-y-3 rounded-xl border border-rule bg-white p-4 text-[12px] leading-5 text-ink-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-ink">跟踪产品</h2>
        <button disabled={saving} onClick={() => choose()} className="hover:text-ink">取消</button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1">产品
          <select aria-label="跟踪产品" value={target.productId} disabled={saving} className={selectClass}
            onChange={e => choose({ ...target, productId: e.target.value as ProductId })}>
            {productIds.map(id => <option key={id} value={id}>{PRODUCTS[id].name}</option>)}
          </select>
        </label>
        <label className="grid gap-1">主题
          <select aria-label="跟踪主题" value={target.topicId} disabled={saving} className={selectClass}
            onChange={e => choose({ ...target, topicId: e.target.value })}>
            {!available && <option value="">请选择主题</option>}
            {topics.map(t => <option key={t.id} value={t.id}>{t.name}{!t.enabled && '（手动采集）'}</option>)}
          </select>
        </label>
      </div>
      <p>检查范围 · GitHub 官方发布记录，保留预发布和正式版。开启前的旧版只供查阅。</p>
      {topic?.enabled && <p>检查频率 · 每天本机时间 {String(topic.hour).padStart(2, '0')}:{String(topic.minute).padStart(2, '0')} 随主题检查，错过后 6 小时内补跑。完全退出期间暂停。</p>}
      <p>每次只提醒最新正式版。已提醒的版本发生更正，即使看过也会再次通知。其他版本保留在发布历史中。</p>
      {topic && !topic.enabled && <p className="text-amber-800">该主题未启用定时采集，请手动更新主题以检查发布。</p>}
      {!available && <p role="alert">请先创建并选择一个主题。</p>}
      {available && error && <p role="alert" className="text-alert">
        {error} <button className="text-accent" onClick={() => choose({ ...target })}>重新预览</button>
      </p>}
      {available && !error && !preview && <p role="status">正在读取本地预览…</p>}
      {available && !error && preview && (
        <>
          <div className="rounded-lg bg-cream/60 px-3 py-2">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-medium text-ink">本地预览</span>
              <EvidenceSource sourceName={preview.sourceName} url={preview.sourceUrl} />
            </div>
            {preview.sample ? <ReleaseEntry entry={preview.sample} /> :
              <p className="mt-1 text-ink-3">暂无本地样本，等待下次采集。</p>}
          </div>
          {preview.change && <p className="break-words rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{preview.change}</p>}
          {preview.error && <p role="alert" className="text-alert">{preview.error}</p>}
          {preview.storyId ? (
            <button className="text-accent hover:underline" onClick={() => { choose(); onOpen(preview.storyId!) }}>查看已有跟踪</button>
          ) : !preview.error && (
            <button className="rounded-lg bg-ink px-3 py-2 text-white hover:opacity-90 disabled:opacity-60"
              disabled={saving} onClick={() => void confirm()}>
              {saving ? '开启中…' : preview.change ? '确认变更并开启' : '确认开启跟踪'}
            </button>
          )}
        </>
      )}
    </section>
  )
}

type HistoryPage = Awaited<ReturnType<StoriesBridge['productHistory']>>

/** Page boundaries come from the repository. Browsing history never acknowledges an update. */
export function ProductHistory({ id }: { id: string }) {
  const { revision } = useStories()
  const [offsets, setOffsets] = useState([0])
  const offset = offsets[offsets.length - 1]!
  const [page, setPage] = useState<HistoryPage | 'loading' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setPage('loading')
    const api = window.meerkat?.stories
    if (!api?.productHistory) {
      setPage('failed')
      return
    }
    void api.productHistory({ id, offset }).then(result => {
      if (active) setPage(result)
    }).catch(() => { if (active) setPage('failed') })
    return () => { active = false }
  }, [id, offset, revision, attempt])

  if (page === 'loading') return <p role="status">正在读取发布历史…</p>
  if (page === 'failed') return <p role="alert">无法读取发布历史。<button className="text-accent" onClick={() => setAttempt(attempt + 1)}>重试</button></p>
  return (
    <section aria-label="发布历史" className="mt-2 rounded-lg border border-rule px-3">
      {!page.entries.length && <p className="py-3">暂无发布记录。</p>}
      <div className="divide-y divide-rule">
        {page.entries.map(entry => <ReleaseEntry key={entry.tag} entry={entry} />)}
      </div>
      {(offset > 0 || page.hasMore) && (
        <div className="flex justify-between gap-2 border-t border-rule py-2 text-accent">
          {offset > 0 && <button onClick={() => setOffsets(offsets.slice(0, -1))}>较新版本</button>}
          {page.hasMore && page.entries.length > 0 && (
            <button className="ml-auto" onClick={() => setOffsets([...offsets, offset + page.entries.length])}>更早版本</button>
          )}
        </div>
      )}
    </section>
  )
}
