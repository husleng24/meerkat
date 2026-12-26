import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StoryProvider, useStories } from '../../src/renderer/src/lib/useStories'
import { PendingUpdates } from '../../src/renderer/src/components/PendingProgress'
import { ProductHistory } from '../../src/renderer/src/components/ProductTracking'
import { ProductConditions, ProductRecheck } from '../../src/renderer/src/components/ProductRecheck'
import { PublicEvidence } from '../../src/renderer/src/components/PublicEvidence'
import { StoryUpdateView, storyTime } from '../../src/renderer/src/components/StoryUpdateView'
import type { TrialCard } from './cards'
import './trial.css'

const { mode, card, verifyReview }: { mode: 'B' | 'C'; card: TrialCard; verifyReview?: boolean } =
  JSON.parse(decodeURIComponent(location.hash.slice(1)))

function Tracking() {
  const { stories, loading, failed } = useStories()
  const story = stories[0]
  if (loading) return <p>正在读取…</p>
  if (failed || !story) return <p role="alert">材料读取失败，请关闭并重新开题。</p>
  return (
    <section className="mt-4 rounded-xl border border-rule bg-white px-5 py-4 text-xs leading-5 text-ink-2">
      <h2 className="text-sm font-medium text-ink">{story.title} · 正式发布与更正</h2>
      <PendingUpdates story={story}/>
      {!story.pendingCount && story.updates?.[0] && <StoryUpdateView update={story.updates[0]} />}
      <details className="mt-2">
        <summary className="cursor-pointer text-accent">发布历史</summary>
        <ProductHistory id={story.id}/>
      </details>
      {mode === 'C' && verifyReview ? <ProductRecheck story={story}/> : <>
        {mode === 'C' && <ProductConditions id={story.id}/>}
        <PublicEvidence id={story.id}/>
      </>}
    </section>
  )
}

function Trial() {
  const [selected, select] = useState<TrialCard['records'][number]>()
  const [copied, setCopied] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  // The timed task has a window-local clipboard. Deny native edit and drag operations too.
  useLayoutEffect(() => {
    const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async (text: string) => setCopied(text) }
    })
    const block = (event: Event) => event.preventDefault()
    const blocked = ['copy', 'cut', 'paste', 'drop', 'dragstart', 'contextmenu']
    for (const action of blocked) document.addEventListener(action, block, true)
    return () => {
      for (const action of blocked) document.removeEventListener(action, block, true)
      if (prior) Object.defineProperty(navigator, 'clipboard', prior)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  }, [])
  function open(url: string) {
    select(card.records.find(r => r.url === url))
    dialog.current?.showModal()
  }
  return (
    <main className="mx-auto max-w-3xl px-6 py-7 text-sm leading-6" onClick={event => {
      const link = (event.target as Element).closest('a')
      if (!link) return
      event.preventDefault()
      open(link.href)
    }}>
      <p className="text-xs font-medium text-accent">离线试用 · {mode === 'C' ? 'C 合并版本并填写个人条件' : 'B 仅合并版本'}</p>
      <h1 className="mt-2 text-lg font-semibold">{card.title}</h1>
      <p className="mt-3">{card.prompt}</p>
      <p className="text-ink-2">{card.instruction}</p>
      <Tracking/>
      <section aria-label="本题回答" className="mt-4 rounded-xl border border-rule bg-white px-5 py-4 text-xs leading-5 text-ink-2">
        <h2 className="text-sm font-medium text-ink">给同事的两句话</h2>
        <p className="mb-2">点击「复制选中依据」附上出处，仅写入本题。系统剪贴板已隔离。关窗后清空。</p>
        <textarea className="w-full rounded-lg border border-rule px-3 py-2 text-ink" aria-label="本题作答"
          placeholder="写下你的处理意见和还需核对的内容。" rows={3} maxLength={2000} />
        <div className="mt-2 flex items-center justify-between">
          <label htmlFor="copied">附上的公开依据</label>
          <button disabled={!copied} onClick={() => setCopied('')} className="text-accent disabled:opacity-50">移除附件</button>
        </div>
        <textarea className="mt-1 max-h-[32vh] w-full rounded-lg border border-rule bg-cream/40 px-3 py-2" id="copied"
          aria-label="本题已复制的依据" placeholder="尚未附上依据" value={copied} rows={copied ? Math.min(14, copied.split('\n').length + 2) : 1} readOnly />
      </section>
      <aside className="mt-5 text-xs text-ink-2">
        <h2>离线材料 · 点击版本或文中链接可查原文摘录与出处</h2>
        <div className="my-3 flex flex-wrap gap-2">
          {card.records.map(r => <button key={r.tag} onClick={() => open(r.url)}
            className="rounded-md border border-rule bg-white px-2 py-1.5 text-accent">{r.tag}</button>)}
        </div>
        <dialog ref={dialog} aria-label="离线材料" className="m-auto max-w-xl rounded-xl bg-white p-5 text-sm leading-6 backdrop:bg-ink/30">
          <button className="float-right ml-6 text-accent" onClick={() => dialog.current?.close()}>收起材料</button>
          {selected ? <>
            <strong>{selected.tag}</strong> · {storyTime.format(selected.publishedAt)} · {selected.phase === 'stable' ? '正式版' : '预发布'}
            <p className="my-3">{selected.summary || '本题仅提供发布记录'}</p>
            <p className="break-all select-text text-xs text-ink-2">{selected.url}</p>
          </> : '本题不提供该链接的材料。'}
        </dialog>
      </aside>
    </main>
  )
}

export const root = createRoot(document.getElementById('root')!)
root.render(<StoryProvider><Trial/></StoryProvider>)
