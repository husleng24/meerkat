/**
 * 对话编排：取上下文 → 组消息 → 调模型 → 落库。
 *
 * 这一层是唯一持有 AbortController 的地方（chatLatch，与采集的闩分开）。
 * 与 runDaily 的区别：那边是"定时跑一整条流水线"，这边是"按需回一句话"，
 * 所以不复用 DailyOutcome 那套结构。
 */
import { randomUUID } from 'node:crypto'
import { briefRevision } from '../app/brief-revision'
import { actionPrompt, CHAT_SYSTEM_PROMPT, type ChatActionId } from '../core/chat/actions'
import { PROVIDERS, providerMeta, type ProviderId } from '../core/chat/providers'
import {
  createProviderInstance,
  modelCatalog,
  readModelOverrides,
  resolveModel,
  type ProviderKeys
} from './providers'
import { buildChatContext, estimateTokens, type ChatContextSource } from '../core/chat/context'
import { sameStoryTarget } from '../core/domain/story'
import { chatLatch } from './run-control'
import { composeItemTimeline, type TimelineOutcome } from './item-timeline'
import { collectRelatedItems } from '../app/event-timeline'
import { bindEvent, findEvent } from '../app/event-identity'
import { classifyIntent, hasAgentMention, stripMention, type AgentIntent } from '../app/agent-intent'
import { watchTopicIssue } from '../app/story-coverage'
import { currentStory, setStoryStatus, startWatch } from '../app/story-tracking'
import { expandAliases } from './alias-expander'
import { log } from './log'
import type { Store } from '../core/ports/store'
import type { ChatModelInfo, ChatMessage } from '../core/ports/chat'
import type { ChatStoredMessage, ChatThread, Item } from '../core/domain/types'

export interface ChatDeps {
  /** 已配置 key 的供应商；聊天只在这些里面选模型 */
  keys: ProviderKeys
  /** 用户覆盖的模型 id（设置里改） */
  overrides?: Partial<Record<ProviderId, string>>
}

function overridesOf(deps: ChatDeps, store?: Store): Partial<Record<ProviderId, string>> {
  return deps.overrides ?? (store ? readModelOverrides(store) : {})
}

export interface SendInput {
  threadId: string
  text: string
  actionId?: ChatActionId
  model?: string
  /** 是否把上一期简报也带进上下文 */
  includePrevious?: boolean
}

export interface SendResult {
  ok: boolean
  user?: ChatStoredMessage
  assistant?: ChatStoredMessage
  error?: string
  /** 本次上下文估算的 token 数，界面用来显示成本 */
  estimatedTokens?: number
  model?: string
}

/** 默认模型：取第一个有 key 的供应商的第一个（可能被覆盖的）模型 */
export function defaultChatModel(deps: ChatDeps): string {
  const first = modelCatalog(deps.keys, deps.overrides ?? {})[0]
  if (first) return first.model.id
  for (const p of PROVIDERS) {
    if (deps.keys[p.id]) return p.models[0]!.id
  }
  return 'deepseek-flash'
}

const HISTORY_LIMIT = 8

/** Old versions persisted questions before the provider replied. A watch notification
 * can appear between two messages without answering the earlier question. */
function modelHistory(messages: ChatStoredMessage[]): ChatMessage[] {
  const history: ChatMessage[] = []
  let answered = false
  for (let i = messages.length - 1; i >= 0 && history.length < HISTORY_LIMIT; i--) {
    const { role, content, contextJson } = messages[i]!
    // Legacy SQLite rows do not constrain the role. System prompts belong to this request.
    if (role !== 'user' && role !== 'assistant') continue
    if (role === 'user') {
      if (!answered) continue
      answered = false
    } else if (isReply(contextJson)) {
      answered = true
    }
    history.push({ role, content })
  }
  return history.reverse()
}

function isReply(contextJson?: string): boolean {
  if (!contextJson) return true
  try {
    const context = JSON.parse(contextJson)
    return !context?.storyUpdate && !context?.storyReview
  } catch {
    return false
  }
}

/** 只返回已配置 key 的供应商的模型：界面上不该出现"选了也发不出去"的选项 */
export function chatModels(deps: ChatDeps): ChatModelInfo[] {
  return modelCatalog(deps.keys, deps.overrides ?? {}).map((c) => c.model)
}

/** An explicitly dated conversation must never borrow a different edition. */
function resolveBrief(store: Store, thread: ChatThread) {
  return thread.briefDate ? store.briefs.byDate(thread.briefDate, thread.topicId) : store.briefs.latest(thread.topicId)
}

export function threadContextSources(store: Store, thread: ChatThread, includePrevious: boolean): ChatContextSource[] {
  if (thread.scope !== 'brief') {
    const event = thread.eventKey ? findEvent(store, thread.eventKey) : undefined
    const itemId = event?.items[0]?.id ?? thread.itemId
    if (!itemId || (thread.scope === 'event' && !event)) return []
    const { items } = collectRelatedItems(store, {
      itemId, topicId: thread.topicId, memberIds: event?.items.map(item => item.id), limit: 12
    })
    const sources: ChatContextSource[] = items.map((it) => {
      const source = store.sources.get(it.sourceId)?.name ?? it.sourceId
      return {
        kind: 'items',
        label: `${source} · ${it.title}`,
        text: `标题：${it.title}\n来源：${source}\n摘要：${it.summary}\n链接：${it.url}`
      }
    })
    const note = event && store.eventNotes.get(event.key)
    if (note?.note) {
      sources.unshift({
        kind: 'items',
        label: `事件判断 · ${thread.title}`,
        text: `事件：${thread.title}\n我的判断：${note.note}`
      })
    }
    return sources
  }
  const brief = resolveBrief(store, thread)
  if (!brief) return []
  const sources: ChatContextSource[] = [
    { kind: 'brief', label: `简报 · ${brief.date}`, text: brief.markdown, structured: true }
  ]
  if (includePrevious) {
    const prev = store.briefs.list(60, thread.topicId).find((b) => b.date < brief.date)
    if (prev) {
      sources.push({ kind: 'previous', label: `上一期简报 · ${prev.date}`, text: prev.markdown, structured: true })
    }
  }
  return sources
}

/** Looking for an active watch alone misses a start followed by a stop during model work. */
function watchEndGuard(store: Store, thread: ChatThread) {
  const ended = () => store.stories.list('archived').filter(s => sameStoryTarget(s, thread))
  const previous = new Map(ended().map(s => [s.id, s.updatedAt]))
  return () => ended().some(s => previous.get(s.id) !== s.updatedAt)
}

/** A re-fetch with the same text and attribution is harmless while the model runs. */
function sameReports(before: Map<string, Item>, after: Map<string, Item>): boolean {
  if (before.size !== after.size) return false
  for (const [id, item] of before) {
    const next = after.get(id)
    if (!next || next.sourceId !== item.sourceId || next.title !== item.title || next.summary !== item.summary ||
      next.url !== item.url || next.publishedAt !== item.publishedAt) return false
  }
  return true
}

/** Commit a comment command and its visible reply together, after all model work. */
async function sendCommentCommand(
  store: Store, deps: ChatDeps, thread: ChatThread, intent: Exclude<AgentIntent, 'ask'>,
  text: string, model: string, signal: AbortSignal
): Promise<SendResult> {
  const event = thread.eventKey ? findEvent(store, thread.eventKey) : undefined
  const itemId = event?.items[0]?.id ?? thread.itemId
  if (!itemId || (thread.eventKey && !event && intent !== 'untrack')) {
    return { ok: false, error: '事件已变化，请重新打开事件页' }
  }
  const existing = currentStory(store, thread)
  const reply = (content: string, storyId?: string, outcome?: TimelineOutcome): SendResult => {
    const now = Date.now()
    const user: ChatStoredMessage = {
      id: `cm-${randomUUID()}`, threadId: thread.id, role: 'user', content: text, createdAt: now,
      contextJson: JSON.stringify({ itemId, intent })
    }
    const assistant: ChatStoredMessage = {
      id: `cm-${randomUUID()}`, threadId: thread.id, role: 'assistant', content, createdAt: now,
      contextJson: JSON.stringify({ storyId, timeline: outcome?.timeline }), model: outcome?.model
    }
    store.chat.addMessage(user)
    store.chat.addMessage(assistant)
    const title = outcome?.timeline.title
    store.chat.update(thread.id, { ...(title ? { title: title.slice(0, 20) } : {}), updatedAt: now })
    return { ok: true, user, assistant, estimatedTokens: 0, model: outcome?.model }
  }

  if (intent === 'untrack') {
    return store.transaction(() => {
      if (!existing) return reply('这个评论串目前没有在跟踪的事件。')
      setStoryStatus(store, existing.id, 'archived')
      return reply(`已停止跟踪「${existing.title}」。之后不会再检查新进展。`, existing.id)
    })
  }

  const target = { itemId, topicId: thread.topicId }
  const starting = intent === 'track' && !existing
  const endedSinceRequest = starting ? watchEndGuard(store, thread) : undefined
  const memberIds = event?.items.map((item) => item.id)
  const selected = () => store.items.representatives(memberIds ?? [itemId], thread.topicId)
  const initial = starting ? selected() : undefined
  let aliases: string[] | undefined
  if (initial) {
    const issue = watchTopicIssue(store, { ...target, event })
    if (issue) return { ok: false, error: issue.error }
    const item = initial.get(itemId)
    if (item) aliases = await expandAliases(deps, item, { model, signal })
    if (signal.aborted) return { ok: false, error: '已取消' }
  }
  const outcome = await composeItemTimeline(store, deps, { ...target, memberIds, text, aliases, model, signal })
  if (signal.aborted) return { ok: false, error: '已取消' }
  if (!outcome) return { ok: false, error: '找不到这条新闻，无法整理时间线' }

  return store.transaction(() => {
    if (!store.chat.get(thread.id)) return { ok: false, error: '会话已重置，请重新打开评论' }
    const currentEvent = event && findEvent(store, event.key, event.entityId)
    if (memberIds) {
      const currentIds = new Set(currentEvent?.items.map((item) => item.id))
      if (currentIds.size !== memberIds.length || memberIds.some(id => !currentIds.has(id))) {
        return { ok: false, error: '事件成员已变化，请重新打开事件页' }
      }
    }
    if (endedSinceRequest?.()) return { ok: false, error: '处理期间跟踪已结束，如需重新开启请重试' }
    // A pause or stop while the model was working must survive the late reply.
    let story = existing && store.stories.get(existing.id)
    const { timeline } = outcome
    if (initial) {
      if (!sameReports(initial, selected())) return { ok: false, error: '报道内容或来源已变化，请重新整理时间线' }
      const result = startWatch(store, { ...target, event: currentEvent, threadId: thread.id, watch: { mode: 'progress' } })
      if (!result.ok || !result.storyId) return { ok: false, error: result.error ?? '未能启动跟踪' }
      story = store.stories.get(result.storyId)
    }
    let content = timeline.summary ?? `已整理「${timeline.title}」的时间线，共 ${timeline.phases.length} 个节点。`
    if (intent === 'track' && story?.status === 'active') {
      content += story.watch?.mode === 'weekly'
        ? ' 已在跟踪，进展会汇入周回顾。'
        : ' 已在跟踪，符合条件的进展会追加到这个评论串。'
    }
    return reply(content, story?.id, outcome)
  })
}

export async function sendChatMessage(store: Store, deps: ChatDeps, input: SendInput): Promise<SendResult> {
  const thread = store.chat.get(input.threadId)
  if (!thread) return { ok: false, error: '会话不存在' }

  const handle = chatLatch.begin()
  if (!handle) return { ok: false, error: '上一条还在回复中' }

  try {
    let text = input.text.trim() || (input.actionId ? actionPrompt(input.actionId) : '')
    if (!text) return { ok: false, error: '消息是空的' }

    if (thread.scope !== 'brief' && thread.itemId && hasAgentMention(text)) {
      const intent = classifyIntent(text, () => thread.eventKey
        ? findEvent(store, thread.eventKey)?.title
        : store.items.get(thread.itemId!, thread.topicId)?.title)
      if (intent !== 'ask') {
        return await sendCommentCommand(store, deps, thread, intent, text, input.model ?? thread.model, handle.controller.signal)
      }
      text = stripMention(text)
      if (!text) return { ok: false, error: '想问什么？' }
    }

    const brief = resolveBrief(store, thread)
    const sources = threadContextSources(store, thread, input.includePrevious === true)
    if (sources.length === 0) {
      return { ok: false, error: thread.scope === 'brief' ? '还没有简报可以作为上下文' : '这条内容还没有可用于问答的素材' }
    }

    const model = input.model ?? thread.model ?? defaultChatModel(deps)
    const resolved = resolveModel(model, deps.keys, overridesOf(deps, store))
    if (!resolved) {
      const meta = providerMeta(model.split('-')[0] ?? '')
      return {
        ok: false,
        error: meta ? `${meta.label} 还没有配置 API Key` : `未知模型：${model}`
      }
    }
    const provider = createProviderInstance(resolved.provider, resolved.key)
    if (!provider) return { ok: false, error: `${resolved.provider} 适配器不可用` }

    const context = buildChatContext(sources)
    const history = modelHistory(store.chat.messages(thread.id))
    const messages: ChatMessage[] = [
      { role: 'system', content: CHAT_SYSTEM_PROMPT },
      { role: 'system', content: `以下是用户正在阅读的简报内容：\n\n${context.text}` },
      ...history,
      { role: 'user', content: text }
    ]

    const result = await provider.chat(
      {
        model,
        messages,
        // 重排要吐出整篇简报，给足输出；问答不需要那么长
        maxTokens: input.actionId === 'reorder' ? 8_000 : 2_000,
        temperature: input.actionId === 'reorder' ? 0.3 : 0.5
      },
      handle.controller.signal
    )

    if (handle.controller.signal.aborted) return { ok: false, error: '已取消' }
    if (!result.ok) {
      log('warn', `对话失败：${result.reason} ${result.detail}`)
      return {
        ok: false,
        error: result.reason === 'aborted' ? '已取消' : result.detail,
        estimatedTokens: context.estimatedTokens
      }
    }

    return store.transaction(() => {
      if (!store.chat.get(thread.id)) return { ok: false, error: '会话已重置，请重新打开对话' }
      const now = Date.now()
      const user: ChatStoredMessage = {
        id: `cm-${randomUUID()}`, threadId: thread.id, role: 'user', content: text, createdAt: now,
        contextJson: JSON.stringify({ brief: brief?.date, sources: context.sources.map(s => s.label) })
      }
      const assistant: ChatStoredMessage = {
        id: `cm-${randomUUID()}`, threadId: thread.id, role: 'assistant', content: result.text, createdAt: now,
        model: result.model, tokensIn: result.usage.input, tokensOut: result.usage.output
      }
      store.chat.addMessage(user)
      store.chat.addMessage(assistant)
      store.chat.update(thread.id, {
        ...(history.length === 0 ? { title: text.slice(0, 16) } : {}), model: result.model, updatedAt: now
      })
      return { ok: true, user, assistant, estimatedTokens: context.estimatedTokens, model: result.model }
    })
  } catch (e) {
    // 取消可能在 fetch 之外的地方冒出来（例如读 body 时被 abort）
    if (handle.controller.signal.aborted || (e instanceof Error && e.name === 'AbortError')) {
      return { ok: false, error: '已取消' }
    }
    const detail = e instanceof Error ? e.message : String(e)
    log('error', `对话异常：${detail}`)
    return { ok: false, error: detail }
  } finally {
    chatLatch.end(handle)
  }
}

/** 打开面板时用：确保这个主题今天就一段会话 */
export function ensureThread(
  store: Store,
  input: { topicId: string; briefDate?: string; model?: string }
): ChatThread | null {
  const topic = store.topics.get(input.topicId)
  if (!topic) return null
  const brief = input.briefDate ? store.briefs.byDate(input.briefDate, topic.id) : store.briefs.latest(topic.id)
  const date = brief?.date ?? input.briefDate ?? ''
  const existing = date ? store.chat.findByDate(topic.id, date) : undefined
  if (existing) return existing

  const now = Date.now()
  const thread: ChatThread = {
    // 同一毫秒内建两段会话时 id 不能撞：加一小段随机后缀
    id: `ct-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title: '新对话',
    topicId: topic.id,
    scope: 'brief',
    ...(date ? { briefDate: date } : {}),
    ...(brief ? { briefRevision: briefRevision(brief) } : {}),
    model: input.model ?? defaultChatModel({ keys: {} }),
    createdAt: now,
    updatedAt: now,
    archived: false
  }
  store.chat.create(thread)
  return thread
}

/** A comment can be opened before or after a watch, including after a reset. */
function linkComment(store: Store, thread: ChatThread): ChatThread {
  const story = currentStory(store, thread)
  if (story && story.threadId !== thread.id) store.stories.update(story.id, { threadId: thread.id })
  return thread
}

export function ensureItemThread(
  store: Store,
  input: { topicId: string; itemId: string; model?: string }
): ChatThread | null {
  const topic = store.topics.get(input.topicId)
  const item = store.items.get(input.itemId, input.topicId)
  if (!topic || !item) return null

  const existing = store.chat.findByItem(topic.id, item.id)
  if (existing) return linkComment(store, existing)

  const now = Date.now()
  const thread: ChatThread = {
    id: `ct-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title: item.title.slice(0, 20),
    topicId: topic.id,
    scope: 'item',
    itemId: item.id,
    model: input.model ?? defaultChatModel({ keys: {} }),
    createdAt: now,
    updatedAt: now,
    archived: false
  }
  return store.transaction(() => {
    store.chat.create(thread)
    return linkComment(store, thread)
  })
}

/** The event key identifies this thread even when its anchor changes. */
export function ensureEventThread(
  store: Store,
  input: { topicId: string; eventKey: string; title: string; itemId?: string; model?: string }
): ChatThread | null {
  const topic = store.topics.get(input.topicId)
  if (!topic) return null
  const existing = store.chat.findByEvent(topic.id, input.eventKey)
  if (existing) return linkComment(store, existing)
  const event = findEvent(store, input.eventKey)
  if (!event || (input.itemId && !event.items.some((i) => i.id === input.itemId))) return null
  const now = Date.now()
  const thread: ChatThread = {
    id: `ct-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title: input.title.slice(0, 60) || '事件评论',
    topicId: topic.id,
    scope: 'event',
    eventKey: input.eventKey,
    itemId: input.itemId ?? event.items[0]!.id,
    model: input.model ?? defaultChatModel({ keys: {} }),
    createdAt: now,
    updatedAt: now,
    archived: false
  }
  return store.transaction(() => {
    bindEvent(store, event.entityId, event)
    store.chat.create(thread)
    return linkComment(store, thread)
  })
}

/**
 * 会话是否基于旧版简报。
 *
 * 简报可以在对话之后被"立即采集 / 重新成稿"覆盖，而历史消息里的结论是针对旧内容的。
 * 静默不管会让用户拿着过期的回答当依据——所以界面要能看见这个事实。
 */
export function threadBriefStale(store: Store, thread: ChatThread): boolean {
  const brief = resolveBrief(store, thread)
  if (!brief) return false
  // Older databases only recorded the time when the thread was opened.
  return thread.briefRevision ? briefRevision(brief) !== thread.briefRevision : brief.createdAt > thread.createdAt
}

/** 界面显示"上下文 6.2k tokens"用 */
export function previewContextTokens(store: Store, threadId: string, includePrevious: boolean): number {
  const thread = store.chat.get(threadId)
  if (!thread) return 0
  const sources = threadContextSources(store, thread, includePrevious)
  if (sources.length === 0) return 0
  return estimateTokens(buildChatContext(sources).text)
}
