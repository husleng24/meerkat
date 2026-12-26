import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EvidencePage, EvidencePreview, EvidenceRef } from '../../../core/domain/product'
import { useStories } from '../lib/useStories'
import { EvidenceSource } from './StoryUpdateView'

type Props = { id: string }
type FocusRequest = { tag: string }
type Choice = { tag: string; ref: EvidenceRef }
type Row = EvidencePage['rows'][number]
const when = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
})
const link = 'font-medium text-accent hover:underline disabled:opacity-50'
const unavailable = '暂时无法校验依据，请重试。'

function Preview({ id, selected }: Props & { selected: Choice[] }) {
  const api = window.meerkat!.stories!
  const [preview, setPreview] = useState<EvidencePreview>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const live = useRef(false)
  const writing = useRef(false)

  // Each choice or story revision mounts a fresh preview. Retired requests cannot write.
  useLayoutEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])
  useEffect(() => {
    let current = true
    setPreview(undefined)
    void api.previewEvidence({ id, items: selected.map(s => s.ref) })
      .then(value => { if (current) setPreview(value) })
      .catch(() => { if (current) setPreview({ ok: false, error: unavailable }) })
    return () => { current = false }
  }, [api, id, selected, attempt])

  async function copy() {
    if (!preview?.ok || writing.current) return
    writing.current = true
    setBusy(true)
    setNotice('')
    try {
      const fresh = await api.previewEvidence({ id, items: selected.map(s => s.ref) })
      if (!live.current) return
      if (!fresh.ok || fresh.text !== preview.text) {
        setPreview(fresh)
        setNotice('依据已变化，请核对后再复制。')
        return
      }
      await navigator.clipboard.writeText(fresh.text)
      if (live.current) setNotice('已复制选中依据')
    } catch {
      if (live.current) setNotice('复制失败，请重试')
    } finally {
      writing.current = false
      if (live.current) setBusy(false)
    }
  }

  if (!preview) return <p role="status">正在核对原文…</p>
  if (!preview.ok) return <p role="alert" className="text-amber-900">{preview.error}
    <button className={link + ' ml-2'} onClick={() => setAttempt(attempt + 1)}>重新核对</button>
  </p>
  return <>
    <textarea readOnly rows={Math.min(14, preview.text.split('\n').length + 2)} aria-label="选中依据预览" value={preview.text}
      className="mt-2 block max-h-[32vh] w-full rounded-lg border border-rule bg-white px-3 py-2 text-ink" />
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {/* Keep Escape in this region while writing. Native disabled blurs a focused button. */}
      <button className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white aria-disabled:opacity-50"
        onClick={() => void copy()} aria-disabled={busy}>复制选中依据</button>
      <span role="status" className="text-ink-2">{notice}</span>
    </div>
  </>
}

function Context({ note, match }: Pick<Row, 'note' | 'match'>) {
  const hit = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const mark = hit.current
    const panel = mark?.parentElement
    if (mark && panel) panel.scrollTop = Math.max(0, mark.offsetTop - panel.clientHeight / 2)
  }, [note, match])
  return (
    <p className="relative mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words text-ink-2">
      {match ? <>
        {note.slice(0, match.index)}
        <mark ref={hit} className="rounded-sm bg-amber-100 text-amber-950">{note.slice(match.index, match.index + match.length)}</mark>
        {note.slice(match.index + match.length)}
      </> : note}
    </p>
  )
}

function SearchHit({ row, chosen, full, toggle }: {
  row: Row; chosen?: Choice; full: boolean; toggle: (choice: Choice) => void
}) {
  const { ref, tag, url, publishedAt, observedAt, stage } = row
  const checked = !!ref && ref.stamp === chosen?.ref.stamp
  return (
    <div className="py-2">
      <div className="flex flex-wrap items-center gap-x-2">
        {ref ? <label className="flex cursor-pointer items-center gap-2 font-medium text-ink">
          <input type="checkbox" aria-label={'选择 ' + tag} checked={checked} disabled={full && !chosen}
            onChange={() => toggle({ tag, ref })} />{tag}
          {chosen && !checked && <span className="text-accent">换用此段</span>}
        </label> : <strong>{tag}</strong>}
        <span className={stage === '正式版' ? 'text-ink-3' : 'font-medium text-amber-800'}>{stage}</span>
        <span className="text-ink-3">{publishedAt !== undefined ? '发布于 ' + when.format(publishedAt) : '发现于 ' + when.format(observedAt)}</span>
        <span className="ml-auto"><EvidenceSource sourceName={ref ? '官方原文' : '更正出处'} url={url} /></span>
      </div>
      <Context {...row} />
      {row.previous && <details open={!!row.previousMatch}>
        <summary className="cursor-pointer text-ink-3">此前记录 · 已失效</summary>
        <Context note={row.previous} match={row.previousMatch} />
      </details>}
    </div>
  )
}

function Picker({ id, target, close }: Props & { target: FocusRequest; close: () => void }) {
  const { revision } = useStories()
  const api = window.meerkat!.stories!
  const [query, setQuery] = useState(target.tag)
  const exactTag = !!target.tag && query === target.tag
  const [offsets, setOffsets] = useState([0])
  const offset = offsets.at(-1)!
  const [page, setPage] = useState<EvidencePage | null>()
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<Choice[]>([])
  const results = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    setQuery(target.tag)
    setOffsets([0])
    input.current?.focus()
    if (target.tag) input.current?.scrollIntoView?.({ block: 'center' })
  }, [target])

  useEffect(() => {
    let current = true
    setPage(undefined)
    if (results.current) results.current.scrollTop = 0
    const load = async () => {
      try {
        const value = await api.searchEvidence({ id, query, offset, ...(exactTag && { exactTag: true }) })
        if (current) setPage(value)
      } catch { if (current) setPage(null) }
    }
    const timer = query ? setTimeout(load, 140) : undefined
    if (!query) void load()
    return () => { current = false; clearTimeout(timer) }
  }, [api, id, query, exactTag, offset, revision, attempt])

  function toggle(choice: Choice) {
    const prior = selected.find(c => c.ref.releaseId === choice.ref.releaseId)
    if (!prior) setSelected([...selected, choice])
    else if (prior.ref.stamp === choice.ref.stamp) setSelected(selected.filter(c => c !== prior))
    else setSelected(selected.map(c => c === prior ? choice : c))
  }

  return (
    <section aria-label="公开依据" className="mt-2 rounded-lg border border-rule bg-cream/40 px-3 py-2.5"
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}>
      <label className="block font-medium text-ink">查找版本或原文
        <input ref={input} type="search" maxLength={120} value={query} placeholder="输入版本号或关键词，查找本地发布历史"
          className="mt-1 w-full rounded-md border border-rule bg-white px-2.5 py-1.5 font-normal"
          onChange={e => { setQuery(e.target.value); setOffsets([0]) }} />
      </label>
      {exactTag && <p className="mt-1 text-ink-2">当前仅查该版本的最新记录，修改搜索词可查其他版本。</p>}
      <p className="mt-1 text-ink-3">最多选两条，可跨版本对照。只复制所选公开材料，不保存决定或标为已看。</p>
      {page?.gap && <p className="mt-1 font-medium text-amber-800">检查有缺口 · {page.verifiedAt
        ? '最近完整检查 ' + when.format(page.verifiedAt) : '尚无完整检查'}，只显示已知记录。</p>}
      <div ref={results} className="max-h-64 divide-y divide-rule overflow-auto overscroll-contain">
        {page === undefined ? <p role="status">正在查找…</p>
          : page === null ? <p role="alert">无法读取发布记录。<button className={link}
            onClick={() => setAttempt(attempt + 1)}>重试查找</button></p>
          : !page.rows.length ? <p role="status" className="py-3">{exactTag
            ? '本地缺少该版本的可用记录，请回到检查记录核对官方出处。' : '本地未找到对应记录，无法据此判断是否支持。'}</p>
          : page.rows.map(row => <SearchHit key={row.tag} row={row} full={selected.length >= 2}
            chosen={selected.find(s => s.ref.releaseId === row.ref?.releaseId)} toggle={toggle} />)}
      </div>
      {(offset > 0 || page?.hasMore) && <div className="flex justify-between gap-3 border-t border-rule py-1">
        <button disabled={!offset} className={link} onClick={() => setOffsets(offsets.slice(0, -1))}>上一页</button>
        <button disabled={!page?.hasMore} className={link} onClick={() => page && setOffsets([...offsets, offset + page.rows.length])}>下一页</button>
      </div>}
      {selected.length > 0 && <div className="border-t border-rule pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong>已选 {selected.length} 条</strong>
          {selected.map(s => <button key={s.ref.releaseId} aria-label={'移除 ' + s.tag} onClick={() => toggle(s)}
            className="rounded-md border border-rule bg-white px-2 py-0.5">{s.tag} ×</button>)}
          <button className={link + ' ml-auto'} onClick={() => setSelected([])}>清空选择</button>
        </div>
        <Preview key={[revision, ...selected.map(s => s.ref.stamp)].join('/')} id={id} selected={selected} />
      </div>}
    </section>
  )
}

function Disclosure({ id, focusRequest }: Props & { focusRequest?: FocusRequest }) {
  const [target, setTarget] = useState(focusRequest)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (focusRequest) setTarget(focusRequest) }, [focusRequest])
  return (
    <div className="my-2 text-xs leading-5">
      <button ref={trigger} aria-expanded={!!target} className={link + ' rounded-lg border border-accent/30 bg-white px-3 py-1'}
        onClick={() => setTarget(target ? undefined : { tag: '' })}>{target ? '收起查找' : '查找与复制依据'}</button>
      {target && <Picker id={id} target={target} close={() => { setTarget(undefined); trigger.current?.focus() }} />}
    </div>
  )
}

/** An independent read-only path, also used by both trial groups. */
export function PublicEvidence(props: Props & { focusRequest?: FocusRequest }) {
  return <Disclosure key={props.id} {...props} />
}
