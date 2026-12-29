import { useEffect, useRef, useState } from 'react'
import { healthOf, suggestReplacement, type HealthLevel } from '../../../app/source-health'
import { requiresSourceUrl } from '../../../app/source-edit'
import { BUCKET_LABEL, type Bucket, type Source, type SourceKind } from '../../../core/domain/types'
import type { SourcesState } from '../lib/useSources'
import type { CreateTopicResult } from '../lib/useTopics'
import type { DomainPayload, TopicPayload } from '../lib/ipc-types'
import { suggestTopic } from '../../../app/suggest-topic'
import { SourcePackPanel } from './SourcePackPanel'

const KIND_LABEL: Record<string, string> = {
  rss: 'RSS',
  atom: 'Atom',
  arxiv: 'arXiv',
  hn: 'HN',
  youtube: 'YouTube',
  'github-trending': 'GitHub',
  hfpapers: 'HF',
  anthropic: 'HTML',
  html: 'HTML'
}

const EMPTY_TOPICS: TopicPayload[] = []

const LEVEL_TEXT: Record<HealthLevel, string> = {
  ok: '正常',
  degraded: '不稳定',
  failing: '失效',
  unknown: '未抓取'
}

interface Props {
  state: SourcesState
  sorted: Source[]
  summary: ReturnType<typeof import('../../../app/source-health').summarizeHealth>
  initialAdding?: boolean
  initialEdit?: boolean
  /** 领域与主题：加源时要选归属 */
  domains?: DomainPayload[]
  topics?: TopicPayload[]
  activeTopic?: string
  activeDomain?: string
  onCreateTopic?: (input: { id: string; name: string }) => Promise<CreateTopicResult>
  onTopicsChanged?: () => void
}

/**
 * 源管理页 = 这个应用的"维修间"。
 * 排序规则：坏源排前面（见 sortByHealth），因为打开这一页的人 90% 是来修东西的。
 */
export function SourcesPage({
  state,
  sorted,
  summary,
  initialAdding = false,
  initialEdit = false,
  domains = [],
  topics = EMPTY_TOPICS,
  activeTopic,
  onCreateTopic,
  onTopicsChanged
}: Props): React.JSX.Element {
  const { probing, progress } = state
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    if (initialAdding) setAdding(true)
  }, [initialAdding])
  const [editing, setEditing] = useState<Source | null>(null)
  const [notice, setNotice] = useState('')
  // 源 → 它属于哪些主题：加源之后这里是用户唯一的反馈，所以每次主题变化都重取
  const [membership, setMembership] = useState<Record<string, string[]> | null>(null)
  useEffect(() => {
    const api = window.meerkat?.topics
    if (!api || topics.length === 0) {
      setMembership(api ? null : {})
      return
    }
    setMembership(null)
    let cancelled = false
    void Promise.all(topics.map(async (t) => [t.id, await api.sourceIds(t.id)] as const)).then((pairs) => {
      if (!cancelled) setMembership(Object.fromEntries(pairs))
    }).catch(() => {
      if (!cancelled) setNotice('暂时无法读取源归属，请刷新后重试')
    })
    return () => {
      cancelled = true
    }
  }, [topics])
  const scopeOf = (source: Source, assigned: TopicPayload[]): string => {
    const enabled = new Set(state.sources.filter((s) => s.enabled && s.id !== source.id).map((s) => s.id))
    return assigned.map((t) => {
      const last = source.enabled && !membership?.[t.id]?.some((id) => enabled.has(id))
      return last ? `${t.name}（操作后没有启用的源）` : t.name
    }).join('、') || '无'
  }

  const change = async (action: () => Promise<string | void>): Promise<void> => {
    try {
      const message = await action()
      if (message) setNotice(message)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '操作失败，请重试')
    }
  }

  const remove = async (s: Source, scope: string): Promise<string | void> => {
    const impact = await window.meerkat?.sources?.removalImpact(s.id)
    if (!impact) throw new Error('未能读取源的移除范围，未作更改')
    const linked = impact.linkedItems ? `其中 ${impact.linkedItems} 条素材关联事件判断、评论或跟踪。` : ''
    const prompt = impact.action === 'archive'
      ? `归档「${s.name}」？将停用并移出所有主题，保留 ${impact.items} 条素材、${impact.decisions} 条判断和 ${impact.saved} 条收藏。${linked}`
      : `永久删除「${s.name}」和已抓取的 ${impact.items} 条素材？此操作不可撤销。若想保留素材，请取消并选择全局停用。`
    if (!window.confirm(`${prompt}\n涉及主题：${scope}`)) return
    const result = await state.remove(s.id)
    if (!result.ok) throw new Error(result.error)
    // 永久删除会广播刷新简报和主题。归档只影响归属。
    if (result.action === 'delete') return `已删除「${s.name}」`
    onTopicsChanged?.()
    return `已归档「${s.name}」，素材与个人记录已保留。要恢复采集，请重新启用并在主题中勾选此源。`
  }

  const toggle = async (s: Source, scope: string): Promise<string | void> => {
    if (s.enabled && !window.confirm(`全局停用「${s.name}」？\n以下主题将停止采集此源：${scope}。\n已抓取的素材和主题归属都会保留。`)) return
    await state.toggle(s.id, !s.enabled)
    return s.enabled ? `已全局停用「${s.name}」` : `已启用「${s.name}」，所属主题：${scope}`
  }

  const replace = async (topic: TopicPayload, from: Source, to: Source): Promise<string | void> => {
    const scope = `仅在「${topic.name}」中将「${from.name}」替换为「${to.name}」？`
    const candidate = `${BUCKET_LABEL[to.bucketHint]} · ${KIND_LABEL[to.kind] ?? to.kind}\n${to.url ?? to.channelId ?? to.id}`
    const titles = await window.meerkat?.sources?.recentTitles(to.id)
    const sample = titles?.length
      ? titles.map((title) => `• ${title.replace(/\s+/g, ' ').slice(0, 100)}`).join('\n')
      : '本地暂无此源的报道样例。'
    const detail = membership?.[topic.id]?.includes(to.id)
      ? '候选已在该主题中，只会移出旧源。'
      : '候选的报道范围可能不同，请确认是否合适。'
    if (!window.confirm(`${scope}\n${candidate}\n${sample}\n\n${detail}其他主题与历史素材不受影响。`)) return
    const result = await window.meerkat?.topics?.replaceSource({ topicId: topic.id, fromId: from.id, toId: to.id })
    if (!result?.ok) throw new Error(result?.error ?? '替换失败')
    onTopicsChanged?.()
    return `「${topic.name}」已改用「${to.name}」`
  }

  // 深链 #sources/edit：等源加载完再打开第一个"需关注的源"，只自动开一次
  const didInitEdit = useRef(false)
  useEffect(() => {
    if (!initialEdit || didInitEdit.current || sorted.length === 0) return
    didInitEdit.current = true
    setEditing(sorted.find((s) => s.failStreak > 0) ?? sorted[0] ?? null)
  }, [initialEdit, sorted])

  return (
    <div className="mx-auto max-w-[900px] px-10 pb-24 pt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-3 whitespace-nowrap text-[11.5px] text-ink-3">
          <span>可用 {summary.ok}</span>
          <span className="h-[3px] w-[3px] rounded-full bg-ink-3/50" />
          <span className={summary.attention > 0 ? 'font-medium text-alert' : ''}>需关注 {summary.attention}</span>
          {summary.attention > 0 && (
            <span className="hidden text-[10.5px] text-ink-3/70 min-[900px]:inline">
              失效 {summary.failing} · 不稳定 {summary.degraded}
            </span>
          )}
          <span className="h-[3px] w-[3px] rounded-full bg-ink-3/50" />
          <span>共 {summary.total}</span>
        </div>
        <div className="flex items-center gap-2">
          {progress && (
            <span className="text-[11px] tabular-nums text-ink-3">
              自检中 {progress.done}/{progress.total}
            </span>
          )}
          <button
            onClick={() => {
              setNotice('')
              setAdding((v) => !v)
            }}
            className="whitespace-nowrap rounded-lg border border-cream px-3 py-2 text-[12px] text-ink/80 transition-colors hover:border-accent hover:text-ink"
          >
            {adding ? '收起' : '新增事实源'}
          </button>
          <button
            onClick={() => void change(state.testAll)}
            disabled={progress !== null}
            className="whitespace-nowrap rounded-lg bg-ink px-3.5 py-2 text-[12px] font-medium text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            全部自检
          </button>
        </div>
      </div>

      <SourcePackPanel
        activeTopic={activeTopic}
        onApplied={() => {
          void state.reload()
          onTopicsChanged?.()
        }}
      />

      {adding && (
        <AddSourceForm
          state={state}
          sources={sorted}
          domains={domains}
          topics={topics}
          activeTopic={activeTopic}
          onCreateTopic={onCreateTopic}
          onDone={(message) => {
            setAdding(false)
            if (message) {
              setNotice(message)
              onTopicsChanged?.()
            }
          }}
        />
      )}

      {editing && (
        <EditSourceForm
          state={state}
          source={editing}
          onDone={() => setEditing(null)}
        />
      )}

      {notice && <p role="status" className="sticky top-0 z-10 mb-3 rounded-lg bg-cream px-3 py-2 text-[12px] text-ink">{notice}</p>}

      <div className="overflow-hidden card">
        {/* 宽屏是表；窄屏每一行折成两行（名称 + 元信息/操作），因为 720px 宽时名称列会被挤成 0 */}
        <div className="hidden grid-cols-[1fr_58px_82px_62px_50px_136px] items-center gap-2 border-b border-cream px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-3/80 min-[900px]:grid">
          <span>名称</span>
          <span>类型</span>
          <span>最近成功</span>
          <span>平均解析</span>
          <span>状态</span>
          <span className="text-right">操作</span>
        </div>

        {sorted.map((s) => {
          const level = healthOf(s)
          const assigned = topics.filter((t) => membership?.[t.id]?.includes(s.id))
          const replacement = s.enabled && level === 'failing' && assigned.length ? suggestReplacement(s, state.sources) : undefined
          const busy = probing.has(s.id)
          return (
            <div
              key={s.id}
              className={[
                'grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 border-b border-cream/70 px-4 py-3 text-[12px] last:border-b-0',
                'min-[900px]:grid-cols-[1fr_58px_82px_62px_50px_136px] min-[900px]:items-center min-[900px]:gap-2 min-[900px]:py-2.5',
                s.enabled ? '' : 'opacity-55'
              ].join(' ')}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setEditing(s)}
                    title="点击编辑名称与地址"
                    className="truncate text-left font-medium text-ink hover:underline hover:decoration-accent hover:underline-offset-2"
                  >
                    {s.name}
                  </button>
                  <span className="shrink-0 rounded bg-cream px-1.5 py-px text-[9.5px] text-ink/60">T{s.tier}</span>
                  {!s.enabled && (
                    <span className="shrink-0 rounded bg-cream px-1.5 py-px text-[9.5px] text-ink-3">已停用</span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px]">
                  {assigned.length > 0 ? (
                    assigned.map((topic) => (
                      <span key={topic.id} className="rounded bg-accent-soft px-1.5 py-px text-accent/80">
                        {topic.name}
                      </span>
                    ))
                  ) : (
                    <span className="text-alert/80">{membership ? '未加入任何主题 · 不会被采集' : '正在读取主题归属…'}</span>
                  )}
                  {s.lastContentAt !== undefined && (
                    <span className="text-ink-3" title="筛选前最近一次读到内容的时间，含来源自检">
                      最近有内容 {relTime(s.lastContentAt)}
                    </span>
                  )}
                  {level === 'ok' && !!s.emptyStreak && (
                    <span className="text-ink-3">最近 {s.emptyStreak} 次列表为空</span>
                  )}
                </div>
                {s.lastError && level !== 'ok' && (
                  <div className="mt-0.5 truncate text-[10.5px] text-alert/90" title={s.lastError}>
                    {s.lastError}
                  </div>
                )}
                {replacement && (
                  <Replacement
                    topics={assigned}
                    activeTopic={activeTopic}
                    candidate={replacement}
                    onReplace={(topic) => void change(() => replace(topic, s, replacement))}
                  />
                )}
              </div>

              <HealthDot
                level={level}
                className="justify-self-end self-center min-[900px]:col-start-5 min-[900px]:row-start-1 min-[900px]:justify-self-start"
              />

              <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-3 min-[900px]:contents">
                <span className="min-[900px]:col-start-2">{KIND_LABEL[s.kind] ?? s.kind}</span>
                <span className="tabular-nums text-ink/60 min-[900px]:col-start-3">
                  <span className="min-[900px]:hidden">最近成功 </span>
                  {relTime(s.lastOkAt)}
                </span>
                <span className="tabular-nums text-ink/60 min-[900px]:col-start-4">
                  <span className="min-[900px]:hidden">平均解析 </span>
                  {s.avgItems !== undefined ? `${Math.round(s.avgItems)} 条` : '—'}
                </span>
                <div className="ml-auto flex gap-1 min-[900px]:col-start-6 min-[900px]:ml-0 min-[900px]:justify-end">
                  <button
                    onClick={() => void change(() => state.testOne(s.id))}
                    disabled={busy}
                    className="shrink-0 whitespace-nowrap rounded border border-cream px-2 py-1 text-[10.5px] text-ink/70 transition-colors hover:border-accent hover:text-ink disabled:opacity-40"
                  >
                    {busy ? '…' : '测试'}
                  </button>
                  <button
                    onClick={() => void change(() => toggle(s, scopeOf(s, assigned)))}
                    disabled={!membership}
                    className="shrink-0 whitespace-nowrap rounded border border-cream px-1.5 py-1 text-[10.5px] text-ink/70 hover:border-accent hover:text-ink disabled:opacity-40"
                  >
                    {s.enabled ? '全局停用' : '启用'}
                  </button>
                  <button
                    onClick={() => void change(() => remove(s, scopeOf(s, assigned)))}
                    disabled={!membership}
                    title="移除"
                    className="grid h-6 w-6 shrink-0 place-items-center rounded border border-cream text-[10.5px] text-ink/40 transition-colors hover:border-alert hover:text-alert"
                  >
                    ✕
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <p className="mt-4 text-[11px] leading-6 text-ink-3/80">
        连续失败 3 次的事实源会被标红；若同类里有健康事实源，会给出"可换用"建议。
        {state.origin === 'sample' && '（当前是预览样例数据）'}
      </p>
    </div>
  )
}

function Replacement({ topics, activeTopic, candidate, onReplace }: {
  topics: TopicPayload[]
  activeTopic?: string
  candidate: Source
  onReplace: (topic: TopicPayload) => void
}): React.JSX.Element {
  const [picked, setPicked] = useState<string>()
  const selected = topics.find((t) => t.id === (picked ?? activeTopic)) ?? topics[0]!
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-3">
      <span className="truncate" title={candidate.name}>可换用：{candidate.name}</span>
      <select aria-label="替换范围" className="max-w-full rounded border border-cream" value={selected.id} onChange={(e) => setPicked(e.target.value)}>
        {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <button
        onClick={() => onReplace(selected)}
        className="rounded border border-cream px-1.5 py-px text-ink/70 hover:border-accent hover:text-accent"
      >
        仅此主题换源
      </button>
    </div>
  )
}

function HealthDot({ level, className = '' }: { level: HealthLevel; className?: string }): React.JSX.Element {
  const color =
    level === 'ok'
      ? 'bg-ink/70'
      : level === 'degraded'
        ? 'bg-accent'
        : level === 'failing'
          ? 'bg-alert'
          : 'bg-ink/25'
  return (
    <span className={`flex items-center gap-1.5 text-[11px] text-ink/70 ${className}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} />
      {LEVEL_TEXT[level]}
    </span>
  )
}

/** 编辑已有源：只改名称/地址/层级/板块；id 与类型不可改（改了等于换了个源） */
function EditSourceForm({
  state,
  source,
  onDone
}: {
  state: SourcesState
  source: Source
  onDone: () => void
}): React.JSX.Element {
  const [name, setName] = useState(source.name)
  // YouTube 源只存 channelId，没有 url——还原成可读可编辑的频道地址
  const [url, setUrl] = useState(
    source.url ?? (source.channelId ? `https://www.youtube.com/channel/${source.channelId}` : '')
  )
  const [tier, setTier] = useState(source.tier)
  const [bucket, setBucket] = useState<Bucket>(source.bucketHint)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    setBusy(true)
    setMsg('')
    const r = await state.update({ id: source.id, name, url, tier, bucketHint: bucket })
    setBusy(false)
    if (r.ok) {
      onDone()
      return
    }
    setMsg(r.error ?? '保存失败')
  }


  return (
    <div className="mb-4 rounded-xl border border-accent/50 bg-white px-5 py-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="text-[12.5px] font-semibold text-ink">编辑：{source.name}</span>
        <span className="rounded bg-cream px-1.5 py-px text-[9.5px] text-ink/60">
          {KIND_LABEL[source.kind] ?? source.kind}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="名称">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          />
        </Field>
        <Field label={sourceAddressLabel(source.kind)}>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          />
        </Field>
        <Field label="层级">
          <select
            value={tier}
            onChange={(e) => setTier(Number(e.target.value) as 1 | 2 | 3)}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          >
            <option value={1}>1 · 一手信源（官方/实验室）</option>
            <option value={2}>2 · 媒体/研究</option>
            <option value={3}>3 · 社区信号</option>
          </select>
        </Field>
        <Field label="板块">
          <select
            value={bucket}
            onChange={(e) => setBucket(e.target.value as Bucket)}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          >
            {(Object.keys(BUCKET_LABEL) as Bucket[]).map((b) => (
              <option key={b} value={b}>
                {BUCKET_LABEL[b]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button
          disabled={busy || name.trim().length < 2}
          onClick={() => void save()}
          className="rounded-lg bg-ink px-3.5 py-1.5 text-[12px] font-medium text-paper disabled:opacity-40"
        >
          {busy ? '保存中…' : '保存'}
        </button>
        <button onClick={onDone} className="text-[12px] text-ink-3 hover:text-ink">
          取消
        </button>
        {msg && <span className="ml-2 text-[11.5px] text-alert">{msg}</span>}
      </div>
    </div>
  )
}

function sourceAddressLabel(kind: SourceKind): string {
  if (kind === 'youtube') return '频道地址（…/channel/UC…）'
  return requiresSourceUrl(kind) ? '地址' : '地址（可留空）'
}
function AddSourceForm({
  state,
  sources,
  domains,
  topics,
  activeTopic,
  onCreateTopic,
  onDone
}: {
  state: SourcesState
  sources: Source[]
  domains: DomainPayload[]
  topics: TopicPayload[]
  activeTopic?: string
  activeDomain?: string
  onCreateTopic?: Props['onCreateTopic']
  onDone: (message?: string) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [kind, setKind] = useState<SourceKind>('rss')
  const [tier, setTier] = useState(2)
  const [bucket, setBucket] = useState<Bucket>('product')
  const [picked, setPicked] = useState<string[]>(() => (activeTopic ? [activeTopic] : []))
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  // 推荐：按名字/域名与各主题语料的重合度，只给一个候选，用户自己决定要不要采用
  const suggestion = suggestTopic(
    { name, url, kind },
    topics,
    Object.fromEntries(
      topics.map((t) => [t.id, sources.map((s) => s.name)])
    )
  )

  const toggle = (id: string): void => {
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  }

  const submit = async (): Promise<void> => {
    setBusy(true)
    setMsg('')
    try {
      const result = await state.add({ name, url, kind, tier, bucketHint: bucket, topicIds: picked })
      if (!result.ok) {
        setMsg(result.error)
        return
      }
      onDone(picked.length
        ? `已添加，并加入 ${picked.length} 个主题。点「测试」可以验证能否抓到内容。`
        : '已添加，尚未加入任何主题，不会被采集。')
    } catch {
      setMsg('未能确认添加结果，请刷新来源列表后再试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset disabled={busy} className="mb-4 card px-5 py-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="名称">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：我的博客"
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          />
        </Field>
        <Field label="类型">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as SourceKind)}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          >
            {['rss', 'atom', 'html', 'youtube', 'arxiv', 'hn', 'github-trending', 'hfpapers'].map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k] ?? k}
              </option>
            ))}
          </select>
        </Field>
        <Field label={sourceAddressLabel(kind)}>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={kind === 'youtube' ? '频道链接或 UC 开头的频道 ID' : 'https://example.com/feed.xml'}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          />
        </Field>
        <Field label="层级">
          <select
            value={tier}
            onChange={(e) => setTier(Number(e.target.value))}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          >
            <option value={1}>1 · 一手信源（官方/实验室）</option>
            <option value={2}>2 · 媒体/研究</option>
            <option value={3}>3 · 社区信号</option>
          </select>
        </Field>
        <Field label="板块">
          <select
            value={bucket}
            onChange={(e) => setBucket(e.target.value as Bucket)}
            className="w-full rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
          >
            {(Object.keys(BUCKET_LABEL) as Bucket[]).map((b) => (
              <option key={b} value={b}>
                {BUCKET_LABEL[b]}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="mt-3">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-[10.5px] text-ink-3">
          <span>归属主题（可多选；不选就不会被采集）</span>
          {suggestion && !picked.includes(suggestion.topicId) && (
            <button
              onClick={() => setPicked((cur) => [...cur, suggestion.topicId])}
              title={suggestion.reason}
              className="rounded-full border border-accent/40 px-2 py-0.5 text-[10.5px] text-accent transition-colors hover:bg-accent-soft"
            >
              ✨ 建议：{suggestion.name} · 采用
            </button>
          )}
        </div>
        <div className="max-h-[160px] overflow-y-auto rounded-lg border border-cream p-2">
          {domains.map((d) => {
            const list = topics.filter((t) => t.domainId === d.id)
            if (list.length === 0) return null
            return (
              <div key={d.id} className="mb-1 last:mb-0">
                <div className="px-1 pb-0.5 text-[10px] font-semibold text-ink-3">{d.name}</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 px-1">
                  {list.map((t) => (
                    <label key={t.id} className="flex cursor-pointer items-center gap-1.5 text-[12px] text-ink-2">
                      <input
                        type="checkbox"
                        checked={picked.includes(t.id)}
                        onChange={() => toggle(t.id)}
                        className="accent-accent"
                      />
                      {t.name}
                    </label>
                  ))}
                </div>
              </div>
            )
          })}
          {topics.length === 0 && <span className="text-[11.5px] text-ink-3">还没有主题</span>}
        </div>
        {onCreateTopic && (
          <button
            onClick={async () => {
              const newName = window.prompt('新主题名')
              if (!newName) return
              const result = await onCreateTopic({ id: `t-${Date.now().toString(36)}`, name: newName })
              setMsg(result.ok ? '' : result.error)
              if (result.ok) setPicked((cur) => [...cur, result.id])
            }}
            className="mt-1.5 text-[11px] text-ink-3 hover:text-ink"
          >
            ＋ 新建主题并加入
          </button>
        )}
      </div>

      <div className="mt-3 flex items-center gap-2">
        <button
          disabled={busy || name.trim().length < 2}
          onClick={() => void submit()}
          className="rounded-lg bg-ink px-3.5 py-1.5 text-[12px] font-medium text-paper disabled:opacity-40"
        >
          {busy ? '添加中…' : '添加'}
        </button>
        <button onClick={() => onDone()} className="text-[12px] text-ink-3 hover:text-ink">
          取消
        </button>
        {msg && <span role="alert" className="ml-2 text-[11.5px] text-alert">{msg}</span>}
      </div>
    </fieldset>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <label className="block">
      <span className="mb-1 block text-[10.5px] text-ink-3">{label}</span>
      {children}
    </label>
  )
}

function relTime(ts?: number): string {
  if (ts === undefined) return '—'
  const diff = Date.now() - ts
  const m = Math.floor(diff / 60_000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前`
  return `${Math.floor(h / 24)} 天前`
}
