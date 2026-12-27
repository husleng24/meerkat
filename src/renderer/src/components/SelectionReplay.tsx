import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HistoryPage } from '../../../app/selection-history'
import { resolveSelectionPolicy } from '../../../app/selection-policy'
import type { MaterialPage, ReplayFilter, ReplayMaterial, ReplaySummary } from '../../../app/selection-replay'
import { BUCKET_LABEL } from '../../../core/domain/types'
import type { TopicPayload } from '../lib/ipc-types'
import { EvidenceSource } from './StoryUpdateView'

const field = 'rounded-lg border border-rule bg-white px-2.5 py-1.5 text-xs text-ink focus:border-accent'
const action = 'rounded-lg bg-ink px-3.5 py-1.5 font-medium text-white hover:bg-accent disabled:opacity-40'
const link = 'font-medium text-accent hover:underline disabled:opacity-40 disabled:no-underline'
const change = { added: '新增', removed: '移除', kept: '保留' }
const reasons = { merged: '合并', previous: '此前已引用', excluded: '板块未选', limited: '超出上限', selected: '进入候选' }
const when = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
})

export function SelectionReplay({ topic }: { topic: TopicPayload }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <button type="button" ref={trigger} aria-haspopup="dialog" onClick={() => setOpen(true)}
      className="rounded-lg border border-accent/30 bg-white px-3 py-1.5 text-[11.5px] font-medium text-accent hover:bg-accent-soft">
      试算选材
    </button>
    {open && <ReplayDialog topic={topic} exit={() => { setOpen(false); trigger.current?.focus() }} />}
  </>
}

function ReplayDialog({ topic, exit }: { topic: TopicPayload; exit: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [limit, setLimit] = useState(() => String(resolveSelectionPolicy(topic.selectionPolicy).maxItems))
  const [request, setRequest] = useState<{ maxItems: number }>()
  const [result, setResult] = useState<ReplaySummary | null>()
  const valid = /^\d+$/.test(limit) && Number(limit) >= 10 && Number(limit) <= 200
  const loading = request && result === undefined
  const { id: topicId } = topic
  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    input.current!.focus()
    input.current!.select()
    return () => modal.close()
  }, [])

  useEffect(() => {
    if (!request) return
    const api = window.meerkat?.selectionReplay
    if (!api) return setResult(null)
    let live = true
    let handle: string | undefined
    const release = (id: string) => { void api.close({ topicId, id }).catch(() => {}) }
    void api.open({ topicId, maxItems: request.maxItems }).then(summary => {
      if (!live) return release(summary.id)
      handle = summary.id
      setResult(summary)
    }).catch(() => { if (live) setResult(null) })
    return () => {
      live = false
      if (handle) release(handle)
    }
  }, [topicId, request])

  function close() {
    dialog.current?.close()
    exit()
  }

  return <dialog ref={dialog} aria-label="试算选材" onCancel={close}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        close()
      }
    }}
    className="m-auto max-h-[calc(100vh-32px)] w-[860px] max-w-[calc(100vw-40px)] flex-col overflow-y-auto rounded-2xl bg-white text-xs leading-5 text-ink tabular-nums shadow-xl open:flex backdrop:bg-ink/30 backdrop:backdrop-blur-[2px]">
    <div className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 border-b border-rule bg-paper px-5 py-2.5">
      <h2 className="text-[16px] font-bold">试算选材</h2>
      <span className="truncate border-l border-rule pl-3 text-ink-2" title={topic.name}>{result?.topicName ?? topic.name}</span>
      <button type="button" aria-label="关闭试算" title="关闭试算 (Esc)" className="col-start-4 row-start-1 rounded-md px-2 py-1 text-base text-ink-2 hover:bg-cream" onClick={close}>✕</button>
      <form className={'flex flex-wrap items-center gap-x-3 gap-y-1 ' + (result ? 'col-start-3 row-start-1' : 'col-span-4')} noValidate
        onSubmit={event => {
          event.preventDefault()
          if (!valid || loading) return
          setResult(undefined)
          setRequest({ maxItems: Number(limit) })
        }}>
        <label>试算上限
          <input type="number" aria-label="试算上限" aria-invalid={!valid} ref={input} value={limit} min={10} max={200}
            onChange={event => { setLimit(event.target.value); setRequest(undefined); setResult(undefined) }}
            className={field + ' ml-2 w-20'} />
        </label>
        <button type="submit" className={action} disabled={!valid || !!loading}>
          {loading ? '试算中…' : result ? '重新试算' : '开始试算'}
        </button>
        {!valid ? <span role="alert" className="text-alert">请输入 10 至 200 的整数</span> :
          !result && <span className="text-ink-2">沿用已保存的其他规则。试算不改设置，不生成简报。</span>}
      </form>
    </div>
    {result ? <Results summary={result} /> : <div className="px-5 py-4 text-ink-2">
      {result === null ? <p role="alert" className="text-alert">无法读取本地材料。请在桌面应用中重试。</p> :
        loading ? <p role="status">正在读取本地材料…</p> :
          <p>已保存上限为 {resolveSelectionPolicy(topic.selectionPolicy).maxItems} 条。输入想比较的上限，查看哪些材料会进入候选，也能回查最近七期的引用。</p>}
    </div>}
  </dialog>
}

function Comparison({ trial }: { trial: ReplaySummary }) {
  return <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-2">
      <span>已保存 · 上限 {trial.a.maxItems} <strong className="ml-1 text-[14px] text-ink">候选 {trial.a.selected}</strong></span>
      <span>→</span>
      <span>试算 · 上限 {trial.b.maxItems} <strong className="ml-1 text-[14px] text-ink">候选 {trial.b.selected}</strong></span>
      <div className="ml-auto flex gap-3 font-medium">
        <span className="text-accent">新增 {trial.added}</span><span>移除 {trial.removed}</span><span>保留 {trial.kept}</span>
      </div>
    </div>
    <div className="rounded-lg border border-rule bg-paper px-2.5 py-1.5">
      <table className="w-full table-fixed text-center">
        <thead className="text-[11px] text-ink-2"><tr>
          <th className="text-left font-medium">去向</th>
          {Object.values(reasons).map(reason => <th key={reason} className="font-medium">{reason}</th>)}
        </tr></thead>
        <tbody>{([trial.a, trial.b]).map((side, index) => (
          <tr key={index}>
            <th className="text-left font-medium">{index === 0 ? '已保存' : '试算'}</th>
            <td>{side.merged}</td><td>{side.previous}</td><td>{side.excluded}</td><td>{side.limited}</td>
            <td className="font-semibold text-accent">{side.selected}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
    <p className="text-[11px] text-ink-2">
      {trial.a.maxItems === trial.b.maxItems && '上限相同。'}
      本次只看本地材料，未重新采集。进入候选不代表正文会引用。
    </p>
  </>
}

function Material({ row, summary, inspect }: {
  row: ReplayMaterial; summary: ReplaySummary; inspect: () => void
}) {
  return <details className="group border-b border-rule [overflow-wrap:anywhere] last:border-0" data-material={row.itemId}
    onToggle={event => { if (event.currentTarget.open) event.currentTarget.scrollIntoView?.({ block: 'nearest' }) }}>
    <summary className="flex cursor-pointer list-none items-center gap-3 px-1 py-2 hover:text-accent" style={{ outlineOffset: '-2px' }}>
      <span className="w-16 shrink-0 text-[11px] font-medium text-accent">
        {row.change === 'none' ? reasons[row.a] : change[row.change]}
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-medium group-open:line-clamp-none">{row.title}</span>
        <span className="block text-[11px] text-ink-2">{row.sourceName} · {BUCKET_LABEL[row.bucket]}</span>
      </span>
      {row.rank !== undefined && <span className="shrink-0 text-ink-2">第 {row.rank} 名 · {row.score} 分</span>}
      <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center text-base leading-5 text-ink-3 group-open:rotate-90">›</span>
    </summary>
    <div className="mb-2.5 space-y-1 rounded-lg bg-cream/70 px-3 py-2.5 text-ink-2">
      <p className="font-medium text-ink">已保存（上限 {summary.a.maxItems}）{reasons[row.a]}　→　试算（上限 {summary.b.maxItems}）{reasons[row.b]}</p>
      {row.merge && <p>因{row.merge.basis === 'url' ? '原文地址相同' : '标题相似'}，合并至「{row.merge.title}」 · {row.merge.sourceName}</p>}
      {row.a === 'previous' && <p>本主题过去 90 天内、北京时间今天零点前已引用。重新成稿时不重复选入。</p>}
      {row.a === 'excluded' && <p>本次仅选 {summary.buckets.map(b => BUCKET_LABEL[b]).join('、')}</p>}
      {row.rank !== undefined && <p>
        原分 {row.baseScore}
        {row.boosted.map(key => <span key={key}> ＋ 加权「{key}」</span>)}
        {row.suppressed.map(key => <span key={key}> − 压低「{key}」</span>)}
        {' → '}{row.score} 分
        {!row.boosted.length && !row.suppressed.length && ' · 未命中加减分关键词'}
        <span className="ml-2 text-[11px]">分数高的优先，同分沿用去重后的顺序。</span>
      </p>}
      {row.alsoIn.length > 0 && <p>共同来源 · {row.alsoIn.join('、')}</p>}
      <p className="whitespace-pre-wrap">{row.summary || '仅有标题，缺少摘录。'}</p>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <EvidenceSource url={row.url} sourceName={row.url || '无可用原文链接'} />
        <button type="button" className={link} onClick={inspect}>查这条的引用</button>
      </div>
    </div>
  </details>
}

function History({ page, filtered }: { page: HistoryPage; filtered: boolean }) {
  if (!page.editions.length) return <p className="py-3 text-ink-2">本主题尚无已保存的简报。</p>
  return <>
    <p className="py-1.5 text-ink-2">最近 {page.editions.length} 期 · {page.editions.at(-1)!.date} 至 {page.editions[0]!.date}</p>
    {page.editions.map(edition => {
      const matches = page.rows.filter(row => row.date === edition.date)
      return <section key={edition.date} className="border-t border-rule py-2" aria-label={edition.date}>
        <div className="flex flex-wrap items-center gap-x-4 text-ink-2">
          <strong className="text-ink">{edition.date}</strong>
          {edition.status === 'preview' ? <span>仅预览，不能证明已发布</span>
            : edition.status === 'unknown' ? <span className="text-amber-800">记录不足，无法还原</span>
              : edition.total ? <span className="text-accent">这期有引用记录 · {edition.total} 条{!matches.length && '，见其他页'}</span>
                : <span>{filtered ? '可读记录中未找到' : '这期未记录引用'}</span>}
          {edition.failedSources !== undefined && <span>检查 {edition.sourceCount} 个来源 · 来源失败 {edition.failedSources} 个</span>}
          {edition.reusedSources !== undefined && <span>仅复用本地 {edition.reusedSources} 个来源</span>}
        </div>
        {matches.map(row => <div key={row.itemId} className="mt-1.5 [overflow-wrap:anywhere]">
          <p>{row.title}</p>
          <span className="text-ink-2">{row.sourceName} · </span>
          <EvidenceSource url={row.url} sourceName={row.url || '无可用原文链接'} />
        </div>)}
      </section>
    })}
  </>
}

type Lookup = { query: string; offset: number; filter?: ReplayFilter; target?: ReplayMaterial }
const empty = { query: '', offset: 0 }

function Results({ summary }: { summary: ReplaySummary }) {
  const [materials, setMaterials] = useState<Lookup>(empty)
  const [history, setHistory] = useState<Lookup>()
  const historyButton = useRef<HTMLButtonElement>(null)
  const [page, setPage] = useState<MaterialPage | HistoryPage | null>()
  const current = history ?? materials
  const search = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const { topicId, id } = summary

  useEffect(() => {
    let live = true
    const api = window.meerkat!.selectionReplay!
    const { query, offset, target, filter } = current
    const args = { topicId, id, offset, query: query.trim() }
    const read = async () => {
      try {
        const value = history
          ? await api.history(target ? { topicId, id, offset, itemId: target.itemId } : args)
          : await api.materials({ ...args, filter: filter ?? 'all' })
        if (live) setPage(value)
      } catch { if (live) setPage(null) }
    }
    void read()
    return () => { live = false }
  }, [current, history, topicId, id])

  function show(next: Lookup, past = !!history) {
    setPage(undefined)
    if (past) setHistory(next)
    else {
      setMaterials(next)
      setHistory(undefined)
    }
    if (results.current) results.current.scrollTop = 0
  }

  return <div className="flex min-h-0 flex-col gap-1 px-5 pt-1 pb-2 [&>*:not(:last-child)]:shrink-0">
    <div className="flex flex-wrap items-center gap-x-5 border-b border-rule">
      <button type="button" aria-pressed={!history} onClick={() => history && show(materials, false)}
        className="border-b-2 border-transparent py-1.5 font-medium text-ink-2 aria-pressed:border-accent aria-pressed:text-accent">
        本次试算
      </button>
      <button ref={historyButton} type="button" aria-pressed={!!history} onClick={() => !history && show(empty, true)}
        className="border-b-2 border-transparent py-1.5 font-medium text-ink-2 aria-pressed:border-accent aria-pressed:text-accent">
        历史引用
      </button>
      {!history && <span className="ml-auto text-[11px] text-ink-2">
        {when.format(summary.since)} 至 {when.format(summary.now)} 试算 · 北京时间 · {summary.inputCount} 份材料
      </span>}
    </div>
    {history
      ? <p className="text-ink-2">仅查本主题最近七期保存的引用。当前试算无法解释过去的遗漏。</p>
      : <Comparison trial={summary} />}
    {current.target
      ? <div className="flex items-center gap-3">
          <span className="min-w-0 truncate font-medium">按条目核对 · {current.target.title}</span>
          <button type="button" className={link + ' shrink-0'} onClick={() => {
            historyButton.current?.focus()
            show({ ...empty })
          }}>查找全部引用</button>
        </div>
      : <form className="flex flex-wrap items-center gap-2"
          onSubmit={event => {
            event.preventDefault()
            show({ ...current, offset: 0, query: search.current!.value })
          }}>
          <input key={history ? 'history' : 'materials'} ref={search} defaultValue={current.query} type="text"
            maxLength={120} aria-label={history ? '查找历史引用' : '查找本地材料'}
            className={field + ' min-w-0 flex-1'} placeholder={history ? '按当时的标题或来源查找' : '按材料标题或来源查找'} />
          {!history && <select className={field} aria-label="材料去向" value={current.filter ?? 'all'}
            onChange={event => show({ query: search.current!.value, offset: 0, filter: event.target.value as ReplayFilter })}>
            <option value="all">全部去向</option>
            <option value="added">新增</option>
            <option value="removed">移除</option>
            <option value="kept">保留</option>
            <option value="limited">任一侧超出上限</option>
            <option value="excluded">板块未选</option>
            <option value="previous">此前已引用</option>
            <option value="merged">合并</option>
          </select>}
          <button type="submit" className={field + ' hover:border-accent'}>查找</button>
          <button type="button" className={link} onClick={() => {
            search.current!.value = ''
            search.current!.focus()
            show({ ...empty })
          }}>清空</button>
        </form>}
    <div role="status" className="flex items-center gap-3 text-[11px] text-ink-2">
      {current.query && <span className="min-w-0 truncate">查找「{current.query}」</span>}
      {page && <span className="shrink-0">
        {page.rows.length > 0 && <>第 {page.offset + 1}–{page.offset + page.rows.length} 条 · </>}
        共 {page.total} 条
      </span>}
      {page && (page.offset > 0 || page.offset + page.rows.length < page.total) && <>
        <button type="button" disabled={!page.offset} className={link + ' ml-auto shrink-0'}
          onClick={() => show({ ...current, offset: Math.max(0, page.offset - 10) })}>上一页</button>
        <button type="button" disabled={page.offset + page.rows.length >= page.total} className={link + ' shrink-0'}
          onClick={() => show({ ...current, offset: page.offset + page.rows.length })}>下一页</button>
      </>}
      {page === undefined && <span>读取中…</span>}
    </div>
    <div ref={results} className="min-h-24 overflow-y-auto">
      {page === null ? <p className="text-alert" role="alert">无法读取记录，请 <button type="button" className={link}
          onClick={() => show({ ...current })}>重试</button> 或重新试算。</p>
        : page && ('editions' in page ? <History page={page} filtered={!!current.target || !!current.query.trim()} />
          : !summary.sourceCount ? <p>本主题没有关联来源。</p>
            : !summary.inputCount ? <p>此时间范围内没有本地材料。</p>
              : !page.rows.length ? <p>没有匹配的材料，请调整查找条件。</p>
                : page.rows.map(row => <Material key={row.inputIndex} row={row} summary={summary}
                  inspect={() => {
                    historyButton.current?.focus()
                    show({ ...empty, target: row }, true)
                  }} />))}
    </div>
  </div>
}
