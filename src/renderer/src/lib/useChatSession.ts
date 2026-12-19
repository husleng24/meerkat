import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ChatBridge, ChatMessagePayload, ChatThreadPayload } from './ipc-types'

export type ChatTarget =
  | { scope: 'brief'; topicId: string; briefDate: string }
  | { scope: 'item'; topicId: string; itemId: string; title: string }
  | { scope: 'event'; topicId: string; eventKey: string; title: string; itemId?: string; note?: string }

interface Session {
  thread?: ChatThreadPayload
  messages: ChatMessagePayload[]
  error?: string
  refreshError?: string
}

const EMPTY: Session = { messages: [] }

/** History is append-only for a thread. A send can complete after a snapshot was read. */
function mergeMessages(base: ChatMessagePayload[], extra: ChatMessagePayload[]) {
  const known = new Set(base.map((m) => m.id))
  return [...base, ...extra.filter((m) => !known.has(m.id))]
}

async function openThread(api: ChatBridge, target: ChatTarget, model: string) {
  const { topicId } = target
  switch (target.scope) {
    case 'event': {
      const { eventKey, title, itemId } = target
      return api.ensureEvent({ topicId, eventKey, title, itemId, model })
    }
    case 'item':
      return api.ensureItem({ topicId, itemId: target.itemId, model })
    case 'brief':
      return api.ensure({ topicId, briefDate: target.briefDate || undefined, model })
  }
}

/** An event keeps its key when its anchor changes. An undated brief opens the latest edition. */
export function matchesChatTarget(target: ChatTarget, source: ChatThreadPayload | ChatTarget): boolean {
  if (source.topicId !== target.topicId) return false
  switch (target.scope) {
    case 'event': return source.scope === 'event' && source.eventKey === target.eventKey
    case 'item': return source.scope === 'item' && source.itemId === target.itemId
    case 'brief': return source.scope === 'brief' &&
      (source.briefDate === target.briefDate || (!target.briefDate && 'id' in source))
  }
}

/** Sending requires a verified thread and its history. Only that thread can receive updates. */
export function useChatSession(target: ChatTarget | null, model: string, revision?: string) {
  const api = window.meerkat?.chat
  const [session, setSession] = useState<Session>(EMPTY)
  const [sendingTo, setSendingTo] = useState('')
  const generation = useRef(0)
  const selected = useRef<ChatThreadPayload | null>(null)

  const readMessages = useCallback(async (thread: ChatThreadPayload) => {
    if (!api) return
    const request = ++generation.current
    try {
      const messages = await api.messages(thread.id)
      if (request !== generation.current) return
      setSession(current => ({
        thread, messages: mergeMessages(messages, current.messages), error: current.thread && current.error
      }))
    } catch {
      if (request !== generation.current) return
      setSession(current => current.thread
        ? { ...current, refreshError: '新消息刷新失败，请重新打开会话。' }
        : { ...EMPTY, error: '会话加载失败，请重试。' })
    }
  }, [api])

  async function load(resetId?: string) {
    const request = ++generation.current
    selected.current = null
    setSession(EMPTY)
    if (!api || !target || !target.topicId) return
    try {
      if (resetId) {
        const result = await api.reset(resetId)
        if (request !== generation.current) return
        if (!result.ok) return setSession({ ...EMPTY, error: '会话重置失败，请重新加载。' })
      }
      const thread = await openThread(api, target, model)
      if (request !== generation.current) return
      if (!thread || !matchesChatTarget(target, thread)) {
        return setSession({ ...EMPTY, error: '会话已失效，请重新打开对应内容或重试。' })
      }
      selected.current = thread
      await readMessages(thread)
    } catch {
      if (request === generation.current) setSession({ ...EMPTY, error: '会话加载失败，请重试。' })
    }
  }

  useLayoutEffect(() => {
    void load()
    const off = target && target.scope !== 'brief' && api?.onUpdated?.((id) => {
      if (selected.current?.id === id) void readMessages(selected.current)
    })
    return () => {
      generation.current++
      if (off) off()
    }
    // A rewrite keeps the thread but can make its history stale. Model changes only affect new threads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, api, readMessages, revision])

  async function send(input: Omit<Parameters<ChatBridge['send']>[0], 'threadId'>) {
    if (!api || !session.thread || sendingTo) return false
    const threadId = session.thread.id
    setSendingTo(threadId)
    setSession({ ...session, error: undefined })
    try {
      const { ok, user, assistant, error } = await api.send({ ...input, threadId })
      setSession(current => {
        if (current.thread?.id !== threadId) return current
        if (!ok) return { ...current, error: error ?? '对话失败' }
        return { ...current, messages: mergeMessages(current.messages, [user, assistant].filter(m => m !== undefined)) }
      })
      return ok
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      setSession(current => current.thread?.id === threadId ? { ...current, error } : current)
      return false
    } finally {
      setSendingTo('')
    }
  }

  return {
    thread: session.thread,
    messages: session.messages,
    error: session.error ?? session.refreshError,
    sending: sendingTo === session.thread?.id,
    canSend: !!session.thread && !sendingTo,
    send,
    retry: () => load(),
    restart: () => load(session.thread?.id)
  }
}
