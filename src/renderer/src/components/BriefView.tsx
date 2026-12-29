import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { BriefItem } from '../lib/parseBrief'
import type { BriefData } from '../lib/useBriefData'
import type { FlagsApi } from '../lib/useFlags'
import type { useDecisions } from '../lib/useDecisions'
import { ItemCard } from './ItemCard'
import { BriefHeader, type EditionProps } from './BriefHeader'
import { evidenceByUrl, resolveHighlights, readingEvidence } from '../../../app/brief-cards'
import { auditTrust, type TrustItem } from '../../../app/trust'

interface Props extends EditionProps {
  flags: FlagsApi
  urlToIds: BriefData['urlToIds']
  decisions: ReturnType<typeof useDecisions>
  onOpenStory?: (id: string) => void
  topicId?: string
}

/** Key by edition revision so panels, sharing and reading state stay with their own brief. */
export function BriefView({ flags, urlToIds, decisions, onOpenStory, topicId, ...edition }: Props): React.JSX.Element {
  const { brief, trace } = edition
  const listRef = useRef<HTMLDivElement>(null)
  const allItems = useMemo(() => brief.sections.flatMap((s) => s.items), [brief])
  const highlights = useMemo(() => resolveHighlights(brief.highlights, allItems), [brief.highlights, allItems])
  const { idOf } = flags
  const evidence = useMemo(() => evidenceByUrl(trace), [trace])
  const [cursor, setCursor] = useState<number>()
  const [expanded, setExpanded] = useState<Map<string, boolean>>(() => new Map())
  function toggleCard(key: string) {
    setExpanded(current => new Map(current).set(key, !current.get(key)))
  }
  const cards = useMemo(() => new Map(allItems.map((item, index) => [item.key, {
    index, item, evidence: readingEvidence(item, evidence, urlToIds, idOf(item.key))
  }])), [allItems, evidence, urlToIds, idOf])
  const audit = useMemo(() => {
    const items: TrustItem[] = Array.from(cards.values(), ({ item, evidence }) => ({
      title: item.title,
      body: item.body,
      sourceNames: evidence.sourceNames,
      hasTrace: !!evidence.primary,
      missingLinks: evidence.missing
    }))
    return auditTrust(items, !!trace)
  }, [cards, trace])

  const jumpTo = useCallback((index: number) => {
    const item = allItems[index]
    if (!item) return
    setCursor(index)
    const card = listRef.current?.querySelector<HTMLElement>(`#card-${item.key}`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [allItems])

  function jumpToCard(key: string) {
    const index = cards.get(key)?.index
    if (index === undefined) return
    // The scroll target must have its expanded height before centering.
    if (!flags.of(idOf(key)).isHidden && !expanded.get(key)) {
      flushSync(() => toggleCard(key))
    }
    jumpTo(index)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target instanceof Element ? e.target : document.activeElement
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, dialog, [role="dialog"]'))) return

      // Navigation can start anywhere. Only the current card accepts actions.
      switch (e.key) {
        case 'j':
          e.preventDefault()
          return jumpTo(cursor === undefined ? 0 : Math.min(cursor + 1, allItems.length - 1))
        case 'k':
          e.preventDefault()
          return jumpTo(cursor === undefined ? 0 : Math.max(cursor - 1, 0))
        case 'g':
          return jumpTo(0)
        case 'G':
          return jumpTo(allItems.length - 1)
      }

      const current = cursor === undefined ? undefined : allItems[cursor]
      if (!current || !(target instanceof Element)) return
      if (target !== document.body && !target.closest(`#card-${current.key}`)) return
      switch (e.key) {
        case 's':
          flags.toggle(flags.idOf(current.key), 'isSaved')
          break
        case 'o': {
          const url = current.links[0]?.url
          if (!url) return
          window.open(url, '_blank', 'noopener,noreferrer')
          flags.markRead(flags.idOf(current.key))
          break
        }
        case 'h':
          flags.toggle(flags.idOf(current.key), 'isHidden')
          break
        case 'm':
          flags.toggle(flags.idOf(current.key), 'isRead')
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [allItems, cursor, jumpTo, flags])

  return (
    <>
      <BriefHeader {...edition} audit={audit} allItems={allItems} onJump={jumpToCard} />
      <div ref={listRef} className="order-3 mt-2 min-w-0 basis-full pb-16 text-ink @container">
        {flags.error && (
          <p role="alert" className="my-3 rounded-lg bg-alert/10 px-4 py-3 text-[12px] text-alert">{flags.error}</p>
        )}
        {highlights.length > 0 && (
          <section aria-label="三句话速览">
            {highlights.map((row, i) => (
              <HighlightRow key={i} {...row} number={i + 1} onJump={jumpToCard} />
            ))}
          </section>
        )}

        {brief.sections.map((section) => {
          const visible = section.items.filter((i) => !flags.of(flags.idOf(i.key)).isHidden).length
          return (
            <section key={section.items[0]?.key ?? section.heading} className="mt-5">
              <h2 className="mb-2.5 flex items-center gap-2 pl-0.5 text-[13px] font-bold text-ink">
                {section.heading.replace(/^[\u2460-\u2473]\s*/, '')}
                <span className="text-[11px] font-medium tabular-nums text-ink-3">{visible}</span>
              </h2>
              <div className="overflow-hidden rounded-xl border border-rule bg-white/85 divide-y divide-rule">
                {section.items.map((item) => {
                  const { index: globalIndex, evidence: cardEvidence } = cards.get(item.key)!
                  const id = flags.idOf(item.key)
                  const f = flags.of(id)
                  return (
                    <div
                      key={id ? `${id}:${item.key}` : item.key}
                      id={`card-${item.key}`}
                      tabIndex={-1}
                      className="scroll-mt-4 focus-visible:outline-offset-[-2px]"
                      onKeyDown={e => {
                        if (e.target === e.currentTarget && e.key === 'Enter' && !f.isHidden) toggleCard(item.key)
                      }}
                    >
                      <ItemCard
                        item={item}
                        evidence={cardEvidence}
                        topicId={topicId}
                        expanded={expanded.get(item.key)}
                        onToggle={() => toggleCard(item.key)}
                        onOpenStory={onOpenStory}
                        selected={globalIndex === cursor}
                        saved={f.isSaved}
                        hidden={f.isHidden}
                        read={f.isRead}
                        onSelect={() => setCursor(globalIndex)}
                        {...(id
                          ? {
                              decisions,
                              onToggleSave: () => flags.toggle(id, 'isSaved'),
                              onToggleHide: () => flags.toggle(id, 'isHidden'),
                              onRead: () => flags.markRead(id),
                              onComment: (itemId: string, title: string, selectedTopicId: string) =>
                                window.dispatchEvent(
                                  new CustomEvent('meerkat:comment-item', {
                                    detail: { itemId, title, topicId: selectedTopicId }
                                  })
                                )
                            }
                          : {})}
                      />
                    </div>
                  )
                })}
              </div>
            </section>
          )
        })}

        {brief.punchline && (
          <section className="relative mt-6 overflow-hidden rounded-2xl bg-[linear-gradient(135deg,#111827,#1f2937)] px-6 py-5">
            <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-[radial-gradient(circle,rgba(99,102,241,0.5),transparent_70%)]" />
            <div className="relative">
              <div className="mb-2 text-[12px] font-semibold tracking-[0.18em] text-[#9ca3af]">今日一句</div>
              <p className="max-w-[58ch] text-[15.5px] font-semibold leading-[1.75] tracking-[-0.01em] text-[#f3f4f6]">
                {brief.punchline}
              </p>
            </div>
          </section>
        )}

        <div className="mt-5 flex items-center gap-2 text-[11px] text-ink-3">
          <Kbd>?</Kbd>
          <span>查看全部快捷键</span>
          {flags.counts.total > 0 && (
            <span className="ml-auto tabular-nums">
              已读 {flags.counts.read} / {flags.counts.total} · 收藏 {flags.counts.saved}
            </span>
          )}
        </div>
      </div>
    </>
  )
}

function HighlightRow({ text, targets, number, onJump }: {
  text: string
  targets: BriefItem[]
  number: number
  onJump: (key: string) => void
}): React.JSX.Element {
  const content = (
    <>
      <span className="w-3 shrink-0 text-[12px] leading-6 tabular-nums text-ink-3">
        {number}
      </span>
      <span className="min-w-0 text-pretty text-[14px] leading-6 [overflow-wrap:anywhere]">{text}</span>
    </>
  )
  const row = 'flex w-full gap-2.5 py-2 text-left text-ink'
  const [target] = targets
  if (!target) return <div className={row}>{content}</div>
  const action = `${row} group cursor-pointer hover:text-accent focus-visible:outline-accent`
  const hint = 'ml-auto shrink-0 self-center text-[12px] text-ink-3 group-hover:text-accent group-focus-visible:text-accent'
  if (targets.length === 1) {
    return (
      <button type="button" className={action} title={`跳转到「${target.title}」`} onClick={() => onJump(target.key)}>
        {content}
        <svg className={hint} aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M8 2v11m-5-5 5 5 5-5" />
        </svg>
      </button>
    )
  }
  return (
    <details>
      <summary className={action}>
        {content}
        <span className={hint}>{targets.length} 张卡片</span>
      </summary>
      <div className="flex flex-col gap-1 pb-3 pl-[26px]">
        {targets.map(item => (
          <button
            key={item.key}
            type="button"
            className="rounded-lg py-1 text-left text-[13px] text-accent hover:underline"
            onClick={() => onJump(item.key)}
          >
            {item.title}
          </button>
        ))}
      </div>
    </details>
  )
}

function Kbd({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <kbd className="mr-0.5 rounded border border-rule bg-white px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
      {children}
    </kbd>
  )
}
