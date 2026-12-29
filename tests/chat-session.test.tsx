// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatWidget } from '../src/renderer/src/components/ChatWidget'
import type { ChatBridge, ChatMessagePayload, ChatThreadPayload } from '../src/renderer/src/lib/ipc-types'

let root: Root
let host: HTMLDivElement
const date = '2026-12-17'
const scrollTo = HTMLElement.prototype.scrollTo

function thread(id: string, scope: ChatThreadPayload['scope'] = 'event', topicId = 'ai'): ChatThreadPayload {
  return {
    id, title: id, topicId, scope, model: 'test', createdAt: 1, updatedAt: 1, archived: false, contextTokens: 0,
    ...(scope === 'event' ? { eventKey: id } : scope === 'item' ? { itemId: id } : { briefDate: date })
  }
}

function message(threadId: string, content = threadId + ' 的历史'): ChatMessagePayload {
  return { id: content, threadId, content, role: 'user', createdAt: 1 }
}

function bridge() {
  let update: ((id: string) => void) | undefined
  const chat = {
    models: async () => [{ id: 'test', label: '测试', provider: 'local', tier: 'fast', contextWindow: 100 }],
    ensure: vi.fn<ChatBridge['ensure']>(async ({ topicId }) => thread(topicId, 'brief', topicId)),
    ensureItem: vi.fn<ChatBridge['ensureItem']>(async ({ itemId, topicId }) => thread(itemId, 'item', topicId)),
    ensureEvent: vi.fn<ChatBridge['ensureEvent']>(async ({ eventKey, topicId }) => thread(eventKey, 'event', topicId)),
    messages: vi.fn<ChatBridge['messages']>(async (id) => [message(id)]),
    onUpdated: (listener: (id: string) => void) => {
      update = listener
      return () => { update = undefined }
    },
    emit: (id: string) => update?.(id),
    send: vi.fn<ChatBridge['send']>(async () => ({ ok: true })),
    reset: vi.fn<ChatBridge['reset']>(async () => ({ ok: true }))
  }
  vi.stubGlobal('meerkat', { chat })
  return chat
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  HTMLElement.prototype.scrollTo = vi.fn()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  HTMLElement.prototype.scrollTo = scrollTo
  vi.unstubAllGlobals()
})

const render = async (topicId = 'ai') =>
  act(async () => root.render(<ChatWidget topicId={topicId} briefDate={date} hasPrevious={false} />))

const comment = async (eventKey: string) => act(async () => {
  window.dispatchEvent(new CustomEvent('meerkat:comment-event', { detail: { eventKey, title: eventKey, itemId: '报道' } }))
})

const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!
const input = () => host.querySelector('textarea')!
const type = async (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), text)
  input().dispatchEvent(new Event('input', { bubbles: true }))
})

async function attemptSend() {
  await act(async () => {
    button('发送').click()
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
  })
}

describe('评论面板的会话归属', () => {
  it('从导航打开面板时聚焦输入框，按 Escape 后回到入口', async () => {
    bridge()
    await render()
    const launcher = host.querySelector<HTMLButtonElement>('[aria-label="打开 AI 对话"]')!
    launcher.focus()
    await act(async () => launcher.click())
    expect(document.activeElement).toBe(input())
    await act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.activeElement).toBe(launcher)
  })

  it('按事件页明确选择的主题开评论，即使当前简报仍属于另一个主题', async () => {
    const chat = bridge()
    await render('ai')
    await act(async () => {
      window.dispatchEvent(new CustomEvent('meerkat:comment-event', {
        detail: { topicId: 'dev', eventKey: '甲', title: '甲', itemId: '报道' }
      }))
    })
    expect(chat.ensureEvent).toHaveBeenCalledWith(expect.objectContaining({ topicId: 'dev', eventKey: '甲' }))
    expect(chat.ensure).not.toHaveBeenCalled()
    await render('dev')
    expect(chat.ensureEvent).toHaveBeenCalledOnce()
    expect(host.textContent).toContain('甲 的历史')
    await render('other')
    expect(host.textContent).toContain('other 的历史')
    expect(host.textContent).not.toContain('甲 的历史')
  })

  it('仅跟踪命令预览当前评论主题的覆盖，不暗换为推荐主题', async () => {
    const chat = bridge()
    const coverage = vi.fn(async () => ({
      topicId: 'other',
      topics: [
        { id: 'ai', name: 'AI 综合', sourceCount: 1, covered: 0, total: 2 },
        { id: 'other', name: '其他领域', sourceCount: 3, covered: 2, total: 2 }
      ]
    }))
    vi.stubGlobal('meerkat', { chat, stories: { coverage } })
    await render()
    await comment('甲')
    await type('@agent “有实质进展再告诉我”是什么意思？')
    await type('@agent 请取消“有实质进展再告诉我”')
    await type('@agent 有实质进展再告诉我能不能用')
    await type('@agent 持续关注乙')
    expect(coverage).not.toHaveBeenCalled()
    await type('@agent 持续关注甲')
    expect(coverage).toHaveBeenCalledOnce()
    await type('@agent 有实质进展再告诉我')
    expect(coverage).toHaveBeenCalledWith({ topicId: 'ai', key: '甲' })
    expect(host.textContent).toContain('AI 综合')
    expect(host.textContent).toContain('0/2')
    expect(host.textContent).toContain('设置提醒')
    expect(host.textContent).not.toContain('其他领域')
    await type('@agent 有实质进展再告诉我！')
    expect(coverage).toHaveBeenCalledOnce()
    await act(async () => button('发送').click())
    expect(chat.send).toHaveBeenCalledWith(expect.objectContaining({ threadId: '甲' }))
  })

  it('刷新进展不会隐藏刚发生的命令失败', async () => {
    const chat = bridge()
    await render()
    await comment('甲')
    chat.send.mockResolvedValueOnce({ ok: false, error: '主题未覆盖当前来源' })
    await type('一条命令')
    await act(async () => button('发送').click())
    await act(async () => chat.emit('甲'))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('主题未覆盖当前来源')
  })

  it('失败后保留原输入，成功后清除已发送的草稿，保留等待期间的新输入', async () => {
    const chat = bridge()
    await render()
    await act(async () => host.querySelector('button')!.click())
    await type('我的问题')
    chat.send.mockResolvedValueOnce({ ok: false, error: '模型未配置' })
    await act(async () => button('发送').click())
    expect(input().value).toBe('我的问题')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('模型未配置')
    await act(async () => button('发送').click())
    expect(input().value).toBe('')

    const reply = Promise.withResolvers<{ ok: boolean }>()
    chat.send.mockReturnValueOnce(reply.promise)
    await type('下一轮')
    await act(async () => button('发送').click())
    await type('新草稿')
    await act(async () => reply.resolve({ ok: true }))
    expect(input().value).toBe('新草稿')
  })

  it('仅当前评论串收到新进展时刷新，保留草稿并忽略切换后迟到的刷新', async () => {
    const chat = bridge()
    await render()
    await comment('甲')
    await type('我的草稿')
    await act(async () => chat.emit('乙'))
    expect(chat.messages).toHaveBeenCalledTimes(1)
    chat.messages.mockResolvedValueOnce([message('甲'), message('甲', '正式发布')])
    await act(async () => chat.emit('甲'))
    expect(host.textContent).toContain('正式发布')
    expect(input().value).toBe('我的草稿')
    expect(chat.ensureEvent).toHaveBeenCalledOnce()
    const pending = Promise.withResolvers<ChatMessagePayload[]>()
    chat.messages.mockReturnValueOnce(pending.promise)
    await act(async () => chat.emit('甲'))
    await comment('乙')
    await act(async () => pending.resolve([message('甲', '甲的旧进展')]))
    expect(host.textContent).toContain('乙 的历史')
    expect(host.textContent).not.toContain('甲的旧进展')
  })

  it('首次加载消息期间收到进展，不漏读，也不让旧响应覆盖新消息', async () => {
    const chat = bridge()
    const older = Promise.withResolvers<ChatMessagePayload[]>()
    chat.messages.mockReturnValueOnce(older.promise)
    await render()
    await comment('甲')
    chat.messages.mockResolvedValueOnce([message('甲'), message('甲', '最新进展')])
    await act(async () => chat.emit('甲'))
    await act(async () => older.resolve([message('甲')]))
    expect(host.textContent).toContain('最新进展')
    expect(button('发送').disabled).toBe(true)
    await type('可回复')
    expect(button('发送').disabled).toBe(false)
  })

  it('发送期间收到的新进展，不会被迟到的历史或发送结果覆盖', async () => {
    const chat = bridge()
    await render()
    await comment('甲')
    const history = Promise.withResolvers<ChatMessagePayload[]>()
    const response = Promise.withResolvers<Awaited<ReturnType<ChatBridge['send']>>>()
    chat.messages.mockReturnValueOnce(history.promise)
    chat.send.mockReturnValueOnce(response.promise)
    await type('这是真的吗')
    await act(async () => button('发送').click())
    await act(async () => chat.emit('甲'))
    const user = message('甲', '这是真的吗')
    await act(async () => response.resolve({
      ok: true, user, assistant: { ...message('甲', '已确认'), role: 'assistant' }
    }))
    await act(async () => history.resolve([message('甲'), user, message('甲', '进展更新')]))
    expect(host.textContent).toContain('进展更新')
    expect(host.textContent).toContain('已确认')
    expect(host.textContent?.match(/这是真的吗/g)).toHaveLength(1)
  })

  it.each(['事件不存在', '获取会话失败', '加载历史失败', '会话归属不符'])('%s时不能沿用上个事件的消息或会话', async (failure) => {
    const chat = bridge()
    await render()
    await comment('甲')
    expect(host.textContent).toContain('甲 的历史')
    await act(async () => button('收起 Ctrl+J').click())
    if (failure === '事件不存在') chat.ensureEvent.mockResolvedValueOnce(null)
    if (failure === '获取会话失败') chat.ensureEvent.mockRejectedValueOnce(new Error('中断'))
    if (failure === '加载历史失败') chat.messages.mockRejectedValueOnce(new Error('中断'))
    if (failure === '会话归属不符') chat.ensureEvent.mockResolvedValueOnce(thread('甲'))
    await comment('乙')
    await type('给乙的评论')
    await attemptSend()
    expect(chat.send).not.toHaveBeenCalled()
    expect(button('发送').disabled).toBe(true)
    expect(host.textContent).not.toContain('甲 的历史')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('会话')
    await act(async () => button('重试').click())
    expect(host.textContent).toContain('乙 的历史')
    expect(input().value).toBe('给乙的评论')
    await act(async () => button('发送').click())
    expect(chat.send).toHaveBeenCalledWith(expect.objectContaining({ threadId: '乙', text: '给乙的评论' }))
  })

  it('在新会话及其历史都就绪前禁发，忽略切换后才到达的历史', async () => {
    const chat = bridge()
    await render()
    await comment('甲')
    await type('仅给甲')
    const next = Promise.withResolvers<ChatThreadPayload>()
    const history = Promise.withResolvers<ChatMessagePayload[]>()
    chat.ensureEvent.mockReturnValueOnce(next.promise)
    chat.messages.mockReturnValueOnce(history.promise)
    await comment('乙')
    expect(input().value).toBe('')
    expect(host.textContent).not.toContain('甲 的历史')
    await type('仅给乙')
    await attemptSend()
    await act(async () => next.resolve(thread('乙')))
    await attemptSend()
    expect(chat.send).not.toHaveBeenCalled()
    await comment('丙')
    await act(async () => history.resolve([message('乙')]))
    expect(host.textContent).toContain('丙 的历史')
    expect(host.textContent).not.toContain('乙 的历史')
  })

  it.each([true, false])('发送中切换事件，旧请求结束后不展示它的回复或失败消息（成功 %s）', async (ok) => {
    const chat = bridge()
    const pending = Promise.withResolvers<Awaited<ReturnType<ChatBridge['send']>>>()
    chat.send.mockReturnValueOnce(pending.promise)
    await render()
    await comment('甲')
    await type('仅给甲')
    await act(async () => button('发送').click())
    await comment('乙')
    expect(host.textContent).toContain('其他会话正在回复')
    const user = message('甲', '仅给甲')
    await act(async () => pending.resolve(ok
      ? { ok, user, assistant: { ...message('甲', '给甲的回复'), role: 'assistant' } }
      : { ok, user, error: '甲发送失败' }
    ))
    expect(host.textContent).not.toMatch(/仅给甲|给甲的回复|甲发送失败/)
    expect(host.textContent).toContain('乙 的历史')
    await type('仅给乙')
    await act(async () => button('发送').click())
    expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ threadId: '乙', text: '仅给乙' }))
  })

  it('收起再点同一事件的评论会保留草稿', async () => {
    bridge()
    await render()
    await comment('甲')
    await type('仅给甲')
    await act(async () => button('收起 Ctrl+J').click())
    await comment('甲')
    expect(input().value).toBe('仅给甲')
  })

  it('发送中重开同一会话只追加未加载的回复', async () => {
    const chat = bridge()
    const pending = Promise.withResolvers<Awaited<ReturnType<ChatBridge['send']>>>()
    chat.send.mockReturnValueOnce(pending.promise)
    await render()
    await comment('甲')
    await type('仅给甲')
    await act(async () => button('发送').click())
    await act(async () => button('收起 Ctrl+J').click())
    const user = message('甲', '仅给甲')
    chat.messages.mockResolvedValueOnce([user])
    await comment('甲')
    await act(async () => pending.resolve({
      ok: true, user, assistant: { ...message('甲', '给甲的回复'), role: 'assistant' }
    }))
    expect(host.textContent).toContain('给甲的回复')
    expect(host.textContent?.match(/仅给甲/g)).toHaveLength(1)
  })

  it('重新开始简报期间切换到事件，旧简报不能覆盖事件会话', async () => {
    const chat = bridge()
    const reset = Promise.withResolvers<{ ok: boolean }>()
    chat.reset.mockReturnValueOnce(reset.promise)
    chat.ensure.mockResolvedValueOnce({ ...thread('ai', 'brief'), briefStale: true })
    await render()
    await act(async () => host.querySelector('button')!.click())
    await act(async () => button('重新开始').click())
    await comment('乙')
    await act(async () => reset.resolve({ ok: true }))
    await type('评论乙')
    await act(async () => button('发送').click())
    expect(chat.send).toHaveBeenCalledWith(expect.objectContaining({ threadId: '乙' }))
  })

  it('未传主题的条目评论仅属于打开它的主题，切主题时回到简报', async () => {
    const chat = bridge()
    await render()
    await act(async () => {
      window.dispatchEvent(new CustomEvent('meerkat:ask-agent', { detail: { itemId: '文章', text: '这条怎么样' } }))
    })
    expect(input().value).toBe('这条怎么样')
    expect(host.textContent).toContain('文章 的历史')
    await render('dev')
    expect(chat.ensureItem).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('dev 的历史')
    expect(input().value).toBe('')
  })
})
