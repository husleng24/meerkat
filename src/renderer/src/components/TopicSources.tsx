import { useEffect, useMemo, useState } from 'react'
import { BUCKETS, BUCKET_LABEL, type Bucket, type Source } from '../../../core/domain/types'
import type { MeerkatBridge, SourceRecommendationPayload, SourcesBridge } from '../lib/ipc-types'

interface Props {
  topicId: string
  topicName: string
  onAddSource?: () => void
}

/** Each change replaces the full set, so a selection belongs to exactly one topic. */
export function TopicSources(props: Props): React.JSX.Element {
  const api = window.meerkat
  if (!api?.sources || !api.topics) {
    return <p className="text-[12px] text-ink-3">预览模式下不可用：需要在桌面应用内运行。</p>
  }
  if (!props.topicId) return <p className="text-[12px] text-ink-3">请先选择主题。</p>
  return <SourceSelection key={props.topicId} {...props} catalog={api.sources} topics={api.topics} />
}

function SourceSelection({
  topicId, topicName, onAddSource, catalog, topics
}: Props & {
  catalog: SourcesBridge
  topics: NonNullable<MeerkatBridge['topics']>
}): React.JSX.Element {
  const [sources, setSources] = useState<Source[]>([])
  const [picked, setPicked] = useState<Set<string> | 'loading' | 'failed'>('loading')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [recommendations, setRecommendations] = useState<SourceRecommendationPayload[] | null>([])
  const [query, setQuery] = useState('')
  const loading = picked === 'loading'

  useEffect(() => {
    let cancelled = false
    void catalog.recommend?.({ topicId, limit: 6 })
      .then((list) => { if (!cancelled) setRecommendations(list) })
      .catch(() => { if (!cancelled) setRecommendations(null) })
    return () => { cancelled = true }
  }, [catalog, topicId])

  useEffect(() => {
    if (!loading) return
    let cancelled = false
    void Promise.all([catalog.list(), topics.sourceIds(topicId)])
      .then(([all, ids]) => {
        if (cancelled) return
        setSources(all)
        setPicked(new Set(ids))
      })
      .catch(() => { if (!cancelled) setPicked('failed') })
    return () => { cancelled = true }
  }, [catalog, topics, topicId, loading])

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const visible = q === '' ? sources : sources.filter((s) => s.name.toLowerCase().includes(q))
    const byBucket = new Map<string, Source[]>()
    for (const s of visible) {
      const list = byBucket.get(s.bucketHint) ?? []
      list.push(s)
      byBucket.set(s.bucketHint, list)
    }
    // Keep the section order readers see in their brief.
    const order = new Map(BUCKETS.map((b, i) => [b as string, i]))
    return [...byBucket.entries()].sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99))
  }, [sources, query])

  if (loading) return <p role="status" className="text-[12px] text-ink-3">正在加载事实源…</p>
  if (picked === 'failed') {
    return (
      <p role="alert" className="text-[12px] text-ink-3">
        事实源加载失败
        <button className="ml-2 text-accent hover:underline" onClick={() => setPicked('loading')}>重试</button>
      </p>
    )
  }

  const recs = recommendations?.filter((r) => !picked.has(r.id)) ?? []

  async function apply(next: Set<string>): Promise<void> {
    if (saving) return
    setSaving(true)
    try {
      const result = await topics.setSources({ topicId, sourceIds: [...next] })
      if (!result.ok) {
        setNote(result.error ?? '保存失败')
        return
      }
      setPicked(next)
      setNote(`已更新：本主题 ${next.size} 个事实源`)
    } catch {
      setNote('保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const toggle = (id: string): void => {
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    void apply(next)
  }

  return (
    <fieldset disabled={saving} aria-busy={saving}>
      <div className="mb-2.5 flex items-center gap-3 text-[11.5px] text-ink-3">
        <span>
          已选 <span className="font-semibold tabular-nums text-ink">{picked.size}</span> / {sources.length}
        </span>
        <button
          onClick={() => void apply(new Set(sources.map((s) => s.id)))}
          className="text-accent hover:underline"
        >
          全选
        </button>
        <button onClick={() => void apply(new Set())} className="text-accent hover:underline">
          全不选
        </button>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索源…"
          className="w-32 rounded-md border border-cream bg-white px-2 py-0.5 text-[11.5px] outline-none focus:border-accent"
        />
        {onAddSource && (
          <button onClick={onAddSource} className="text-accent hover:underline">
            ＋ 新建事实源
          </button>
        )}
        <span role="status" className="ml-auto text-ink-3">{saving ? '保存中…' : note}</span>
      </div>

      {sources.length > 0 && picked.size === sources.length && (
        <p className="mb-2.5 text-[11px] text-ink-3">
          已选全部 {sources.length} 个事实源。全选时这个主题的简报会和别的主题高度重复；建议只保留相关的几类。
        </p>
      )}

      {recommendations === null && (
        <p role="status" className="mb-2.5 text-[11px] text-ink-3">推荐加载失败，仍可手动选择事实源。</p>
      )}
      {recs.length > 0 && (
        <div className="mb-2.5 rounded-lg border border-accent/25 bg-accent-soft/40 px-3 py-2">
          <div className="mb-1 flex items-center gap-2 text-[11px] text-ink-3">
            <span>
              ✨ 按「{topicName}」推荐（{recs.length} 个还没加入）
            </span>
            <button
              onClick={() => void apply(new Set([...picked, ...recs.map((r) => r.id)]))}
              className="ml-auto text-accent hover:underline"
            >
              全部加入
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {recs.map((r) => (
              <button
                key={r.id}
                onClick={() => void apply(new Set([...picked, r.id]))}
                title={r.reason}
                className="rounded-full border border-accent/30 bg-white px-2 py-0.5 text-[11px] text-accent transition-colors hover:bg-accent-soft"
              >
                ＋ {r.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card max-h-[300px] overflow-y-auto px-4 py-3">
        {grouped.map(([bucket, list]) => (
          <div key={bucket} className="mb-3 last:mb-0">
            <div className="mb-1 text-[10.5px] font-semibold tracking-[0.06em] text-ink-3">
              {BUCKET_LABEL[bucket as Bucket] ?? bucket}
            </div>
            <div className="grid grid-cols-2 gap-x-4">
              {list.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-[12px] text-ink-2 hover:bg-cream"
                >
                  <input
                    type="checkbox"
                    checked={picked.has(s.id)}
                    onChange={() => toggle(s.id)}
                    className="accent-[#4f46e5]"
                  />
                  <span className="truncate">{s.name}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
        {sources.length === 0 && <p className="text-[12px] text-ink-3">还没有源</p>}
        {sources.length > 0 && grouped.length === 0 && (
          <p className="text-[12px] text-ink-3">没有匹配的事实源；也可以点「＋ 新建事实源」自己加一个。</p>
        )}
      </div>
    </fieldset>
  )
}
