import { useRef, useState } from 'react'
import type { TopicPayload } from '../lib/ipc-types'
import type { CreateTopicResult } from '../lib/useTopics'

interface Props {
  /** 全部主题，按创建顺序平铺；领域不再是一层可见的导航 */
  topics: TopicPayload[]
  activeTopic: string
  onPickTopic: (id: string) => void
  topicsAvailable: boolean
  onCreateTopic?: (input: { id: string; name: string }) => Promise<CreateTopicResult>
}

// Attach only to the selected button so count updates never reset a manual scroll.
function revealTopic(button: HTMLButtonElement | null): void {
  const options = { block: 'nearest', container: 'nearest' } as const
  button?.scrollIntoView?.(options)
}

export function Sidebar({
  topics,
  activeTopic,
  onPickTopic,
  topicsAvailable,
  onCreateTopic
}: Props): React.JSX.Element {
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const editor = useRef<HTMLInputElement>(null)
  const [submitting, setSubmitting] = useState(false)

  const closeEditor = (): void => {
    setCreating(false)
    setSubmitting(false)
    setDraft('')
    setError('')
  }

  const submit = async (): Promise<void> => {
    const input = editor.current
    const name = draft.trim()
    if (!input || !name || !onCreateTopic || submitting) return
    setSubmitting(true)
    const result = await onCreateTopic({ id: `t-${Date.now().toString(36)}`, name })
    if (editor.current !== input) return
    setSubmitting(false)
    if (!result.ok) return setError(result.error)
    closeEditor()
    onPickTopic(result.id)
  }

  const topicButton = (t: TopicPayload): React.JSX.Element => {
    const isActive = t.id === activeTopic
    return (
      <button
        key={t.id}
        ref={isActive ? revealTopic : undefined}
        onClick={() => onPickTopic(t.id)}
        aria-current={isActive ? 'true' : undefined}
        title={t.unreadCount > 0 ? `${t.name}（${t.unreadCount} 条未读）` : t.name}
        className={[
          'flex w-full shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] transition-colors',
          isActive
            ? 'bg-accent-soft text-accent'
            : 'text-ink-2 hover:bg-cream hover:text-ink'
        ].join(' ')}
      >
        <span className={isActive ? 'min-w-0 [overflow-wrap:anywhere]' : 'min-w-0 truncate'}>{t.name}</span>
        {t.unreadCount > 0 && (
          <span
            aria-label={`${t.unreadCount} 条未读`}
            className={['h-1.5 w-1.5 shrink-0 rounded-full', isActive ? 'bg-accent' : 'bg-ink/35'].join(' ')}
          />
        )}
        <span className="ml-auto shrink-0 text-[11px] tabular-nums">
          {t.hasBrief ? t.todayCount : '—'}
        </span>
      </button>
    )
  }

  // macOS 用 hiddenInset，红黄绿窗控压在内容上，必须留出顶部；Windows 用原生标题栏，不需要
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

  return (
    <aside
      className={[
        'flex w-[216px] shrink-0 flex-col border-r border-rule bg-white px-4 max-[900px]:w-[156px] max-[900px]:px-2 pb-5',
        isMac ? 'pt-10' : 'pt-3'
      ].join(' ')}
    >
      {/* 品牌区已移除：macOS 的顶部留白只为避开红黄绿窗控 */}
      <div className="mb-2 flex items-center px-2.5">
        <span className="text-[11px] font-medium tracking-[0.14em] text-ink-3">主题</span>
      </div>

      <div className="mt-0 flex max-h-[calc(100vh-120px)] flex-col gap-0.5 overflow-y-auto">
        {topics.length === 0 && topicsAvailable && (
          <div className="px-2.5 py-1 text-[12px] text-ink-3">还没有主题</div>
        )}

        {topics.map(topicButton)}

        {creating ? (
          <input
            ref={editor}
            autoFocus
            readOnly={submitting}
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setError('') }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit()
              if (e.key === 'Escape') closeEditor()
            }}
            onBlur={closeEditor}
            placeholder="主题名，回车创建"
            className="mt-1 w-full rounded-lg border border-accent/40 bg-white px-2 py-1 text-[12px] outline-none"
          />
        ) : (
          onCreateTopic && (
            <button
              onClick={() => setCreating(true)}
              className="mt-1 flex w-full items-center gap-1 rounded-lg px-2.5 py-[7px] text-left text-[13px] text-ink-3 transition-colors hover:bg-cream hover:text-ink"
            >
              ＋ 新建主题
            </button>
          )
        )}
        {error && <p role="alert" className="px-2 py-1 text-[11px] text-alert">创建失败，{error}</p>}
      </div>
    </aside>
  )
}
