import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { ensureThread, sendChatMessage, threadBriefStale, threadContextSources } from '../src/main/chat'
import { chatLatch } from '../src/main/run-control'
import type { ChatMessage } from '../src/core/ports/chat'

vi.mock('../src/main/log', () => ({ log: vi.fn() }))

afterEach(() => vi.restoreAllMocks())

const topicId = 'ai'
const deps = { keys: { openai: 'test' } }
const reply = () => Response.json({ choices: [{ message: { content: '回答' } }] })

function setup() {
  const store = createMemoryStore()
  store.briefs.save({
    id: 'brief', topicId, date: '2026-11-01', markdown: '简报', model: 'none',
    tokensIn: 0, tokensOut: 0, createdAt: 1
  })
  const thread = ensureThread(store, { topicId, model: 'gpt-4o' })!
  const send = (text: string) => sendChatMessage(store, deps, { threadId: thread.id, text })
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => reply())
  const sent = (): string[] => {
    const body = JSON.parse(String(fetch.mock.lastCall![1]!.body)) as { messages: ChatMessage[] }
    return body.messages.filter(m => m.role !== 'system').map(m => m.content)
  }
  return { store, thread, send, fetch, sent }
}

it('成稿任务比对话更早开始、晚于对话写入，按实际版本提示过期', () => {
  const { store, thread } = setup()
  try {
    expect(threadBriefStale(store, thread)).toBe(false)
    const original = store.briefs.latest(topicId)!
    store.briefs.save({ ...original, createdAt: thread.createdAt - 1, markdown: '改稿' })
    const reopened = ensureThread(store, { topicId })!
    expect(reopened.id).toBe(thread.id)
    expect(threadBriefStale(store, reopened)).toBe(true)
  } finally {
    store.close()
  }
})

it('指定日期没有简报时不能借用最新一期作为会话上下文', () => {
  const { store } = setup()
  try {
    const thread = ensureThread(store, { topicId, briefDate: '2026-10-01' })!
    expect(threadContextSources(store, thread, false)).toEqual([])
  } finally {
    store.close()
  }
})

it('缺少模型和模型调用失败都不保存输入，下一轮只发送已完成的问答', async () => {
  const { store, thread, send, fetch, sent } = setup()
  try {
    const missing = await sendChatMessage(store, { keys: {} }, { text: '未配置时的问题', threadId: thread.id })
    expect(missing.ok).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(store.chat.messages(thread.id)).toEqual([])
    expect(store.chat.get(thread.id)).toEqual(thread)
    fetch.mockResolvedValueOnce(Response.json(null))
    expect((await send('未回答的问题')).ok).toBe(false)
    expect(store.chat.messages(thread.id)).toEqual([])
    expect(store.chat.get(thread.id)).toEqual(thread)

    const result = await send('新问题')
    expect(result.ok).toBe(true)
    expect(sent()).toEqual(['新问题'])
    expect(store.chat.messages(thread.id)).toMatchObject([result.user, result.assistant])
    expect(store.chat.get(thread.id)?.title).toBe('新问题')
    await send('接着问')
    expect(sent()).toEqual(['新问题', '回答', '接着问'])
  } finally {
    store.close()
  }
})

it('旧库中未回答的输入不进入后续请求，独立提醒和成功的问答仍可见', async () => {
  const { store, thread, send, sent } = setup()
  try {
    const rows = [
      { role: 'user', content: '旧的失败问题' },
      { role: 'assistant', content: '进展', contextJson: '{"storyUpdate":{}}' },
      { role: 'user', content: '另一次失败' },
      { role: 'user', content: '旧问题' },
      { role: 'assistant', content: '回顾', contextJson: '{"storyReview":{}}' },
      { role: 'assistant', content: '旧回答' },
      { role: 'user', content: '失败的末条问题' },
      { role: 'assistant', content: '新提醒', contextJson: '{"storyReview":{}}' }
    ] as const
    rows.forEach((row, i) => store.chat.addMessage({ ...row, id: String(i), threadId: thread.id, createdAt: i }))
    expect((await send('继续')).ok).toBe(true)
    expect(sent()).toEqual(['进展', '旧问题', '回顾', '旧回答', '新提醒', '继续'])
    expect(store.chat.messages(thread.id)).toHaveLength(rows.length + 2)
  } finally {
    store.close()
  }
})

it.each(['取消', '重置会话'])('%s后不保存迟到的成功响应', async action => {
  const { store, thread, send, fetch } = setup()
  const response = Promise.withResolvers<Response>()
  fetch.mockReturnValueOnce(response.promise)
  try {
    const pending = send('等待模型')
    expect(fetch).toHaveBeenCalledOnce()
    const before = store.chat.messages(thread.id)
    if (action === '取消') expect(chatLatch.cancel()).toBe(true)
    else store.chat.remove(thread.id)
    response.resolve(reply())
    const result = await pending
    expect(result.ok).toBe(false)
    expect(result.error).toContain(action === '取消' ? '已取消' : '会话已重置')
    expect(before).toEqual([])
    expect(store.chat.get(thread.id)).toEqual(action === '取消' ? thread : undefined)
    expect(store.chat.messages(thread.id)).toEqual([])
  } finally {
    store.close()
  }
})

it('回答写入失败时问题和会话元数据一并回滚', async () => {
  const { store, thread, send } = setup()
  try {
    const add = store.chat.addMessage.bind(store.chat)
    vi.spyOn(store.chat, 'addMessage').mockImplementation(message => {
      if (message.role === 'assistant') throw new Error('回答写入失败')
      add(message)
    })
    await expect(send('问题')).resolves.toMatchObject({ ok: false, error: '回答写入失败' })
    expect(store.chat.messages(thread.id)).toEqual([])
    expect(store.chat.get(thread.id)).toEqual(thread)
  } finally {
    store.close()
  }
})
