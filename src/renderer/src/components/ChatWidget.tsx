import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { actionPrompt, visibleActions, type ChatActionId } from '../../../core/chat/actions'
import { classifyIntent, hasAgentMention } from '../../../app/agent-intent'
import { ChatMarkdown } from './ChatMarkdown'
import { TimelineCard } from './TimelineCard'
import { TopicName } from '../lib/useTopics'
import type { EventTimeline } from '../../../app/event-timeline'
import type { ChatModelPayload } from '../lib/ipc-types'
import { useWatchCoverage } from '../lib/useWatchCoverage'
import { matchesChatTarget, useChatSession, type ChatTarget } from '../lib/useChatSession'

export interface ChatContext {
  topicId: string
  /** Do not open a default thread while the edition is still loading. */
  briefDate: string | null
  revision?: string
  /** 有没有上一期：没有就藏起「和昨天比」 */
  hasPrevious: boolean
}

const MODEL_KEY = 'meerkat.chat.model'

/** A comment belongs to its current topic, even if another topic covers more sources. */
function CommentCoverage({ target }: { target: Exclude<ChatTarget, { scope: 'brief' }> }) {
  const { topicId } = target
  const { scope } = useWatchCoverage(target.scope === 'item' ? { topicId, itemId: target.itemId } : { topicId, key: target.eventKey })
  const topic = scope?.topics.find(t => t.id === topicId)

  return (
    <p role="status" className="text-[11px] leading-relaxed text-ink-2">
      {topic ? `「${topic.name}」覆盖 ${topic.covered}/${topic.total} 个原始来源`
        : scope === undefined ? '正在检查当前主题的来源…' : '暂时无法确认主题覆盖'}
      {topic?.covered === 0 && '，请在「设置提醒」中选择其他主题。'}
    </p>
  )
}

/** 面板选择当前对话对象，加载、重试与发送交由会话模块处理。 */
export function ChatWidget({ topicId, briefDate, revision, hasPrevious, open, setOpen, launcher }: ChatContext & {
  open: boolean
  setOpen: (open: boolean) => void
  launcher?: React.ReactElement | null
}): React.JSX.Element {
  const [comment, setComment] = useState<Exclude<ChatTarget, { scope: 'brief' }> | null>(null)
  const [models, setModels] = useState<ChatModelPayload[]>([])
  const [model, setModel] = useState(() => readString(MODEL_KEY) || 'deepseek-flash')
  const [includePrevious, setIncludePrevious] = useState(false)
  const [input, setInput] = useState<{ target: ChatTarget; text: string } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const launcherRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const modifier = /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl+'
  const api = window.meerkat?.chat

  const actions = useMemo(() => visibleActions(hasPrevious), [hasPrevious])
  const brief = useMemo<ChatTarget>(() => ({ scope: 'brief', topicId, briefDate: briefDate ?? '' }), [topicId, briefDate])
  const target = comment ?? brief
  const { thread, messages, error, sending, canSend, send, retry, restart } = useChatSession(
    open && (comment || briefDate !== null) ? target : null, model, comment ? undefined : revision
  )
  const eventContext = target.scope === 'event' ? target : null
  const itemContext = target.scope === 'item' ? target : null
  const draft = input && matchesChatTarget(target, input.target) ? input.text : ''
  const setDraft = (text: string) => setInput({ target, text })

  useLayoutEffect(() => {
    // The event page can select a topic without changing the active brief.
    // Only a later navigation to an unrelated topic should dismiss the comment.
    setComment((current) => current?.topicId === topicId ? current : null)
  }, [topicId])

  const showPanel = useCallback(() => {
    if (composerRef.current) {
      composerRef.current.focus()
      return
    }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setOpen(true)
  }, [setOpen])

  useLayoutEffect(() => {
    if (!returnFocus.current) return
    if (open) composerRef.current?.focus()
    else {
      if (document.activeElement === document.body) {
        const previous = returnFocus.current
        const target = previous.isConnected && previous !== document.body ? previous : launcherRef.current
        target?.focus()
      }
      returnFocus.current = null
    }
  }, [open])

  useEffect(() => {
    const show = (next: typeof comment, text?: string) => {
      setComment(next)
      if (text) setInput({ target: next ?? brief, text })
      showPanel()
    }
    const onComment = (e: Event) => {
      const detail = (e as CustomEvent<{ itemId: string; title?: string; topicId?: string }>).detail
      if (detail?.itemId) show({
        scope: 'item', topicId: detail.topicId ?? topicId, itemId: detail.itemId, title: detail.title ?? '这条新闻'
      })
    }
    const onCommentEvent = (e: Event) => {
      const detail = (e as CustomEvent<{
        eventKey: string; title?: string; itemId?: string; note?: string; topicId?: string
      }>).detail
      if (detail?.eventKey) show({
        scope: 'event', topicId: detail.topicId ?? topicId, eventKey: detail.eventKey,
        title: detail.title ?? '这件事', itemId: detail.itemId, note: detail.note
      })
    }
    const onAsk = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string; mode?: 'ask' | 'track'; itemId?: string; topicId?: string; title?: string }>).detail
      if (!detail?.text) return
      show(
        detail.itemId ? { scope: 'item', topicId: detail.topicId ?? topicId, itemId: detail.itemId, title: detail.title ?? '这条新闻' } : null,
        detail.mode === 'track' ? `@agent 帮我盯着这件事：${detail.text}` : detail.text
      )
    }
    window.addEventListener('meerkat:comment-item', onComment)
    window.addEventListener('meerkat:comment-event', onCommentEvent)
    window.addEventListener('meerkat:ask-agent', onAsk)
    return () => {
      window.removeEventListener('meerkat:comment-item', onComment)
      window.removeEventListener('meerkat:comment-event', onCommentEvent)
      window.removeEventListener('meerkat:ask-agent', onAsk)
    }
  }, [topicId, brief, showPanel])

  // 模型目录：只列已配置 key 的供应商；当前选中的模型不在其中时自动落到第一个
  useEffect(() => {
    if (!api) return
    void api
      .models()
      .then((list) => {
        setModels(list)
        if (list.length > 0 && !list.some((m) => m.id === model)) {
          setModel(list[0]!.id)
          writeString(MODEL_KEY, list[0]!.id)
        }
      })
      .catch(() => undefined)
  }, [api, model, open])

  // 新消息滚到底
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages, sending])

  // 输入框随内容长高，最高 160px；再长就在框内滚动，避免把整块面板撑破
  useLayoutEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = '0px'
    const max = 160
    const next = Math.min(el.scrollHeight, max)
    el.style.height = `${Math.max(next, 44)}px`
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden'
  }, [draft, open, target])

  const toggle = useCallback(() => {
    if (!open) return showPanel()
    setOpen(false)
  }, [open, showPanel, setOpen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])

  const submit = async (actionId?: ChatActionId) => {
    const text = actionId ? actionPrompt(actionId) : draft.trim()
    if (!canSend || !text) return
    const sent = await send({
      text, actionId, model,
      includePrevious: target.scope === 'brief' && (includePrevious || actionId === 'compare')
    })
    if (sent && !actionId) setInput(current => current === input ? null : current)
  }

  const onComposerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void submit()
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      toggle()
    }
  }

  if (!api) return <>{launcher}</>

  return (
    <>
      {open && (
        <section
          className="absolute bottom-4 left-full z-40 ml-3 flex h-[min(82vh,640px)] w-[420px] flex-col overflow-hidden rounded-2xl border border-rule bg-white"
          style={{ boxShadow: '0 30px 80px -40px rgba(11,18,32,.45), 0 2px 8px rgba(11,18,32,.05)' }}
          role="dialog"
          aria-label="AI 对话"
        >
          <header className="flex items-center gap-2 border-b border-rule px-4 py-3">
            <span className="min-w-0 truncate text-[13px] font-bold text-ink">
              {eventContext ? `事件 · ${eventContext.title}` : itemContext ? `评论 · ${itemContext.title}` : 'AI 对话'}
            </span>
            {(itemContext || eventContext) && (
              <button
                onClick={() => setComment(null)}
                className="shrink-0 text-[10.5px] text-accent hover:underline"
              >
                返回简报
              </button>
            )}
            <button
              onClick={toggle}
              className="ml-auto shrink-0 text-[11px] text-ink-3 transition-colors hover:text-ink"
            >
              收起 {modifier}J
            </button>
          </header>

          <div className="flex flex-wrap items-center gap-1.5 border-b border-rule px-4 py-2.5">
            <span className="max-w-[220px] truncate rounded-full border border-rule bg-cream px-2.5 py-1 text-[10.5px] text-ink-2">
              {eventContext
                ? `事件 · ${eventContext.title}`
                : itemContext
                  ? `新闻 · ${itemContext.title}`
                  : `简报 · ${briefDate || '—'}`}
            </span>
            {target.scope !== 'brief' && (
              <span className="break-all text-[11px] font-medium text-accent">主题 · <TopicName id={target.topicId} /></span>
            )}
            {target.scope === 'brief' && hasPrevious && (
              <button
                onClick={() => setIncludePrevious((v) => !v)}
                className={[
                  'rounded-full border px-2.5 py-1 text-[10.5px] transition-colors',
                  includePrevious
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-rule text-ink-3 hover:border-accent hover:text-ink'
                ].join(' ')}
              >
                昨天{includePrevious ? ' ✓' : ' ＋'}
              </button>
            )}
            {thread && target.scope === 'brief' && (
              <span className="ml-auto text-[10px] tabular-nums text-ink-3">上下文 ≈{fmtK(thread.contextTokens)}</span>
            )}
          </div>

          {thread?.briefStale && target.scope === 'brief' && (
            <div className="flex items-center gap-2 border-b border-rule bg-accent-soft/60 px-4 py-2 text-[11px] text-ink-2">
              <span className="flex-1">简报在这次对话之后更新过，历史回答可能对不上当前内容。</span>
              <button disabled={!canSend} onClick={() => void restart()} className="shrink-0 font-medium text-accent hover:underline">
                重新开始
              </button>
            </div>
          )}

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {eventContext?.note && (
              <div className="rounded-xl border border-accent/25 bg-accent-soft/50 px-3 py-2">
                <p className="text-[10px] font-medium text-accent">这件事的判断</p>
                <p className="mt-1 whitespace-pre-wrap text-[11.5px] leading-5 text-ink-2">{eventContext.note}</p>
              </div>
            )}
            {models.length === 0 && (
              <p className="rounded-lg bg-cream/70 px-3 py-2 text-[11.5px] leading-relaxed text-ink-2">
                还没有可用的模型。去「设置 → 模型与密钥」配置任意一家供应商（DeepSeek / OpenAI / Anthropic）。
              </p>
            )}
            {thread && messages.length === 0 && !sending && models.length > 0 && (
              <p className="text-[12px] leading-relaxed text-ink-3">
                {eventContext
                  ? '评论这个事件；输入 @agent 可以让 Meerkat 把同一件事的多篇报道整理成时间线。事件判断会作为上下文。'
                  : itemContext
                    ? '评论这条新闻；输入 @agent 可以让 Meerkat 把同一件事的多篇报道整理成时间线。'
                    : '就这期简报提问，或者用下面的动作。回答只依据简报内容，不会编外部信息。'}
              </p>
            )}
            {messages.map((m) => (
              <div
                key={m.id}
                className={[
                  'text-[12.5px] leading-[1.75]',
                  m.role === 'user' ? 'rounded-xl bg-cream px-3 py-2 text-ink' : 'text-ink'
                ].join(' ')}
              >
                {m.role === 'assistant' && (
                  <div className="mb-1 text-[10px] text-ink-3">AI{m.model ? ` · ${m.model}` : ''}</div>
                )}
                {m.role === 'assistant' ? (
                  <AssistantContent text={m.content} contextJson={m.contextJson} />
                ) : (
                  <div className="whitespace-pre-wrap">{m.content}</div>
                )}
              </div>
            ))}
            {sending && (
              <div className="flex items-center gap-2 text-[11.5px] text-ink-3">
                <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                正在读简报…
                <button onClick={() => void api.cancel()} className="ml-auto text-accent hover:underline">
                  停止
                </button>
              </div>
            )}
            {!thread && !error && <p role="status" className="text-[12px] text-ink-3">正在加载会话…</p>}
            {thread && !canSend && !sending && (
              <p role="status" className="text-[12px] text-ink-3">其他会话正在回复，完成后即可发送。</p>
            )}
            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-lg bg-alert/10 px-3 py-2 text-[11.5px] text-alert">
                <span>{error}</span>
                {!thread && (
                  <button onClick={() => void retry()} className="ml-auto shrink-0 text-accent hover:underline">
                    重试
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 px-4 pb-2">
            {target.scope !== 'brief' && hasAgentMention(draft) && classifyIntent(draft, () => target.title) === 'track' && (
              <CommentCoverage target={target} />
            )}
            {target.scope === 'brief' && actions.map((a) => (
              <button
                key={a.id}
                title={a.hint}
                disabled={!canSend}
                onClick={() => void submit(a.id)}
                className="rounded-full bg-accent-soft px-2.5 py-1 text-[10.5px] text-accent transition-opacity hover:opacity-80 disabled:opacity-40"
              >
                {a.label}
              </button>
            ))}
          </div>

          <div className="mx-3 mb-3 rounded-xl border border-rule px-3 py-2">
            <textarea
              id="chat-input"
              ref={composerRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onComposerKey}
              rows={1}
              placeholder={
                eventContext
                  ? `评论这个事件… 输入 @agent 整理时间线，${modifier}↵ 发送`
                  : itemContext
                    ? `评论… 输入 @agent 整理时间线，${modifier}↵ 发送`
                    : `问点什么，${modifier}↵ 发送…`
              }
              className="min-h-[44px] max-h-[160px] w-full resize-none bg-transparent text-[12.5px] leading-6 text-ink outline-none placeholder:text-ink-3/70"
            />
            <div className="mt-1 flex items-center gap-2">
              {sending ? (
                <button
                  onClick={() => void api.cancel()}
                  className="rounded-lg border border-rule px-2.5 py-1 text-[10.5px] text-ink-2 hover:border-alert hover:text-alert"
                >
                  停止
                </button>
              ) : (
                <button
                  onClick={() => void submit()}
                  disabled={!canSend || !draft.trim()}
                  className="rounded-lg bg-ink px-3 py-1 text-[10.5px] font-medium text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  发送
                </button>
              )}
              <select
                value={model}
                onChange={(e) => {
                  setModel(e.target.value)
                  writeString(MODEL_KEY, e.target.value)
                }}
                className="ml-auto rounded-full border border-rule bg-white px-2 py-0.5 text-[10.5px] text-ink-2 outline-none focus:border-accent"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>
      )}

      <button
        ref={launcherRef}
        onClick={toggle}
        title={`问一问（${modifier}J）`}
        aria-expanded={open}
        aria-label={open ? '收起 AI 对话' : '打开 AI 对话'}
        className={launcher ? 'grid size-9 place-items-center rounded-lg hover:bg-cream aria-expanded:bg-accent-soft'
          : 'grid h-9 w-9 place-items-center rounded-full text-white transition-transform hover:scale-105'}
        style={launcher ? undefined : {
          background: 'linear-gradient(135deg,#4f46e5,#06b6d4)',
          boxShadow: '0 12px 30px -10px rgba(79,70,229,.55)'
        }}
      >
        {launcher ?? <span className="text-[18px] leading-none">{open ? '×' : '✦'}</span>}
      </button>
    </>
  )
}

function fmtK(n: number): string {
  if (!n) return '—'
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

function AssistantContent({ text, contextJson }: { text: string; contextJson?: string }) {
  if (contextJson) {
    try {
      const { timeline, storyId } = JSON.parse(contextJson) as { timeline?: EventTimeline; storyId?: string }
      if (timeline) return <TimelineCard timeline={timeline} storyId={storyId} />
    } catch {
      // Preserve the original reply when a legacy attachment cannot be decoded.
    }
  }
  return <ChatMarkdown text={text} />
}

function readString(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function writeString(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* 忽略 */
  }
}
