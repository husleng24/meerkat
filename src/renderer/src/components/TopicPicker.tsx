import { useEffect, useId, useRef, useState } from 'react'
import type { TopicPayload } from '../lib/ipc-types'
import type { CreateTopicResult } from '../lib/useTopics'

interface Props {
  topics: TopicPayload[]
  activeTopic: string
  onPickTopic: (id: string) => void
  topicsAvailable: boolean
  onCreateTopic?: (input: { id: string; name: string }) => Promise<CreateTopicResult>
}

export function TopicPicker(props: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const id = useId()
  const name = props.topics.find(t => t.id === props.activeTopic)?.name ?? '选择主题'

  useEffect(() => {
    if (!open) return
    const dismiss = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div ref={root} className="topic-picker relative min-w-0 max-w-full" onKeyDown={event => {
      if (!open || event.metaKey || event.ctrlKey) return
      // Keep reading shortcuts out of the open picker without blocking topic shortcuts.
      event.stopPropagation()
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        close()
      }
    }}>
      <button ref={trigger} type="button" className="topic-trigger brief-disclosure max-w-full"
        title={name} aria-label="切换主题" aria-describedby={id + '-name'}
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span id={id + '-name'} className="truncate">{name}</span>
      </button>
      {open && (
        <aside id={id} aria-label="主题列表"
          className="absolute top-full left-0 z-30 mt-1 w-60 max-w-[65vw] rounded-lg border border-rule bg-[#fffdf8] p-2 text-ink shadow-sm">
          <TopicList {...props} onPickTopic={topic => {
            close()
            props.onPickTopic(topic)
          }} />
        </aside>
      )}
    </div>
  )
}

// Attach only to the selected button so count updates never reset a manual scroll.
function revealTopic(button: HTMLButtonElement | null): void {
  const options = { block: 'nearest', container: 'nearest' } as const
  button?.scrollIntoView?.(options)
}

function TopicList({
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

  return (
    <div className="flex max-h-[50vh] flex-col gap-0.5 overflow-y-auto">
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
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit()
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
  )
}
