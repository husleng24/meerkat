import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { entityEvents, findEvent, storedEvent } from '../src/app/event-identity'
import { splitEvent } from '../src/app/event-merge'
import { setStoryStatus, startWatch } from '../src/app/story-tracking'
import { ensureEventThread, ensureItemThread, sendChatMessage } from '../src/main/chat'
import { chatLatch } from '../src/main/run-control'
import { runStoriesAfterCollect } from '../src/main/story-runner'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: broadcast } }], getFocusedWindow: () => null },
  Notification: { isSupported: () => false }
}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))

const broadcast = vi.fn()
afterEach(() => { vi.restoreAllMocks(); broadcast.mockClear() })

const now = Date.UTC(2026, 11, 18)
const topicId = 'ai'
const itemId = 'seed'
const title = 'Orbit 计划推出 Atlas'

function setup(scope: 'item' | 'event') {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const store = createMemoryStore()
  store.sources.upsert({ id: 's', name: '产品公告', kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
  store.topics.setSources(topicId, ['s'])
  store.items.upsertMany([{ id: itemId, title, sourceId: 's', summary: '', url: 'https://example.org/seed',
    bucket: 'product', score: 10, formulaVersion: 1, alsoIn: [], fetchedAt: now }])
  store.entities.upsert({ id: 'orbit', name: 'Orbit', kind: 'company', aliases: ['Orbit'], createdAt: now, updatedAt: now })
  store.entities.link('orbit', [itemId])
  const key = entityEvents(store, 'orbit')[0]!.key
  const event = scope === 'event' ? findEvent(store, key, 'orbit')! : undefined
  const open = () => event
    ? ensureEventThread(store, { topicId, eventKey: key, title, itemId })!
    : ensureItemThread(store, { topicId, itemId })!
  const start = () => {
    const result = startWatch(store, { itemId, topicId, event, watch: { mode: 'progress' } })
    expect(result.ok).toBe(true)
    return result.storyId!
  }
  const send = (text: string) => sendChatMessage(store, { keys: {} }, { threadId: open().id, text: '@agent ' + text })
  return { store, open, start, send }
}

it('评论时间线的关键词引用不自动成为个人跟踪材料', async () => {
  const { store, send } = setup('item')
  try {
    store.items.upsertMany([{ ...store.items.get(itemId)!, id: 'other', title: 'Orbit 发布新能源电池',
      url: 'https://example.org/other' }])
    const result = await send('有实质进展再告诉我')
    expect(result.ok).toBe(true)
    expect(result.assistant?.contextJson).toContain('other')
    const [story] = store.stories.list()
    expect(story?.title).toBe(title)
    expect(store.stories.itemIds(story!.id)).toEqual([itemId])
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('评论命令切换实际跟踪，问题与引用不改变状态 · %s', async (scope) => {
  const { store, send } = setup(scope)
  try {
    await send('“有实质进展再告诉我”是什么意思？')
    await send('不用再有实质进展再告诉我')
    expect(store.stories.list()).toEqual([])
    expect((await send('有实质进展再告诉我')).ok).toBe(true)
    const [story] = store.stories.list()
    expect(story?.status).toBe('active')
    await send('如何取消“有实质进展再告诉我”？')
    expect(store.stories.get(story!.id)?.status).toBe('active')
    expect((await send('请取消“有实质进展再告诉我”')).ok).toBe(true)
    expect(store.stories.list()).toMatchObject([{ id: story!.id, status: 'archived' }])
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('评论主题缺少来源时提示具体失败，不创建跟踪或半条会话 · %s', async (scope) => {
  const { store, send, open } = setup(scope)
  try {
    store.topics.setSources(topicId, [])
    expect(await send('有实质进展再告诉我')).toMatchObject({ ok: false, error: expect.stringContaining('设置提醒') })
    expect(store.stories.list()).toEqual([])
    expect(store.chat.messages(open().id)).toEqual([])
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('提问、名词和矛盾请求既不创建也不结束实际订阅 · %s', async (scope) => {
  const { store, send, start } = setup(scope)
  try {
    await send('关注度增加的原因')
    await send('有实质进展再告诉我能不能用')
    await send('跟踪这件事，算了，别跟踪了')
    expect(store.stories.list()).toEqual([])
    const id = start()
    await send('取消跟踪能否撤销')
    expect(store.stories.get(id)?.status).toBe('active')
    setStoryStatus(store, id, 'paused')
    await send('取消跟踪会删除记录么')
    expect(store.stories.list()).toMatchObject([{ id, status: 'paused' }])
  } finally {
    store.close()
  }
})

it('带名称的明确关注命令须指向评论原文，标题不受会话名称截断影响', async () => {
  const { store, send, open } = setup('item')
  try {
    const original = store.items.get(itemId)!
    store.items.upsertMany([{ ...original, title: 'Orbit 发布了面向本地开发者的最新离线部署工具 Atlas' }])
    expect(open().title).not.toContain('Atlas')
    await send('持续关注度增加的原因')
    await send('持续关注Nova')
    expect(store.stories.list()).toEqual([])
    expect((await send('持续关注Atlas')).ok).toBe(true)
    expect(store.stories.list()).toMatchObject([{ itemId, status: 'active' }])
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('等待期间从另一入口创建并结束的跟踪，不会被迟到的开启请求恢复 · %s', async (scope) => {
  const { store, open, send, start } = setup(scope)
  try {
    const thread = open()
    const pending = send('有实质进展再告诉我')
    const id = start()
    setStoryStatus(store, id, 'archived')
    expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining('跟踪') })
    expect(store.stories.list()).toMatchObject([{ id, status: 'archived' }])
    expect(store.chat.messages(thread.id)).toEqual([])
    expect((await send('有实质进展再告诉我')).ok).toBe(true)
    expect(store.stories.list('active')).toHaveLength(1)
  } finally {
    store.close()
  }
})

it('同一毫秒内恢复再结束旧订阅，也会使先前的开启请求失效', async () => {
  const { store, open, send, start } = setup('item')
  try {
    const thread = open()
    const id = start()
    setStoryStatus(store, id, 'archived')
    const pending = send('有实质进展再告诉我')
    expect(setStoryStatus(store, id, 'active')?.status).toBe('active')
    setStoryStatus(store, id, 'archived')
    expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining('跟踪') })
    expect(store.stories.list()).toMatchObject([{ id, status: 'archived' }])
    expect(store.chat.messages(thread.id)).toEqual([])
  } finally {
    store.close()
  }
})

it('等待期间用户拆出的事件成员不会被旧评论写回，重试只跟踪保留的内容', async () => {
  const { store, send, open } = setup('event')
  try {
    store.items.upsertMany([{ ...store.items.get(itemId)!, id: 'nova', title: 'Orbit 计划推出 Nova',
      url: 'https://example.org/nova', fetchedAt: now - 10_000 }])
    store.entities.link('orbit', ['nova'])
    const thread = open()
    const event = findEvent(store, thread.eventKey!)!
    expect(event.items.map(i => i.id)).toContain('nova')
    const pending = send('有实质进展再告诉我')
    const split = splitEvent(store, 'orbit', event, ['nova'])
    expect(split.ok).toBe(true)
    if (!('key' in split)) throw new Error(split.error)
    expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining('事件') })
    expect(storedEvent(store, event.key)?.itemIds).toEqual([itemId])
    expect(storedEvent(store, split.key)?.itemIds).toEqual(['nova'])
    expect(store.stories.list()).toEqual([])
    expect(store.chat.messages(thread.id)).toEqual([])
    expect((await send('有实质进展再告诉我')).ok).toBe(true)
    const [story] = store.stories.list()
    expect(store.stories.itemIds(story!.id)).toEqual([itemId])
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('重置后迟到的命令不能引用已删除的评论串 · %s', async (scope) => {
  const { store, open, send } = setup(scope)
  try {
    const first = open()
    const pending = send('有实质进展再告诉我')
    store.chat.remove(first.id)
    const next = open()
    expect((await pending).ok).toBe(false)
    expect(store.stories.list()).toEqual([])
    expect(store.chat.messages(next.id)).toEqual([])
  } finally {
    store.close()
  }
})

it('同一毫秒的多条命令按提交顺序显示，并保留处理中切换的暂停状态', async () => {
  const { store, open, send, start } = setup('item')
  try {
    const first = open()
    const storyId = start()
    const pending = send('有实质进展再告诉我')
    store.stories.update(storyId, { status: 'paused' })
    const answer = await pending
    expect(answer.ok).toBe(true)
    expect(answer.assistant?.content).not.toContain('已在跟踪')
    expect(store.stories.get(storyId)?.status).toBe('paused')
    expect((await send('取消跟踪')).ok).toBe(true)
    expect(store.chat.messages(first.id).map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  } finally {
    store.close()
  }
})

it('处理中的命令被取消后，不会新增订阅', async () => {
  const { store, open, send } = setup('item')
  try {
    const pending = send('有实质进展再告诉我')
    expect(chatLatch.cancel()).toBe(true)
    expect(await pending).toMatchObject({ ok: false, error: '已取消' })
    expect(store.stories.list()).toEqual([])
    expect(store.chat.messages(open().id)).toEqual([])
  } finally {
    store.close()
  }
})

it.each(['有实质进展再告诉我', '取消跟踪'])('写入回复失败时订阅与消息一起回滚 · %s', async (command) => {
  const { store, start, send, open } = setup('item')
  try {
    const first = open()
    if (command === '取消跟踪') start()
    const before = store.stories.list()
    const add = store.chat.addMessage.bind(store.chat)
    vi.spyOn(store.chat, 'addMessage').mockImplementation((message) => {
      if (message.role === 'assistant') throw new Error('写入失败')
      add(message)
    })
    expect(await send(command)).toMatchObject({ ok: false, error: '写入失败' })
    expect(store.stories.list()).toEqual(before)
    expect(store.chat.messages(first.id)).toEqual([])
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('先开启跟踪再评论，重置后进展仍追加到正确的新串 · %s', (scope) => {
  const { store, start, open } = setup(scope)
  try {
    const storyId = start()
    const first = open()
    expect(store.stories.get(storyId)?.threadId).toBe(first.id)
    expect(store.stories.byThread(first.id)?.id).toBe(storyId)
    store.chat.remove(first.id)
    expect(store.stories.get(storyId)?.threadId).toBeUndefined()
    expect(store.stories.byThread(first.id)).toBeUndefined()
    const next = open()
    expect(next.id).not.toBe(first.id)
    expect(store.stories.byThread(next.id)?.id).toBe(storyId)
    const news = { ...store.items.get(itemId)!, id: 'next', title: 'Orbit 正式发布 Atlas', fetchedAt: now + 10000 }
    store.items.upsertMany([news])
    runStoriesAfterCollect(store, { topicId, now: news.fetchedAt, itemIds: [news.id] })
    expect(store.chat.messages(next.id)).toMatchObject([{ content: expect.stringContaining(news.title) }])
    expect(broadcast).toHaveBeenCalledWith('chat:updated', next.id)
    expect(broadcast).not.toHaveBeenCalledWith('chat:updated', first.id)
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('结束后打开评论，继续时只关联当前主题、当前对象的有效会话 · %s', (scope) => {
  const { store, start, open } = setup(scope)
  try {
    const id = start()
    setStoryStatus(store, id, 'archived')
    const thread = open()
    expect(store.stories.byThread(thread.id)).toBeUndefined()
    store.topics.upsert({ ...store.topics.get(topicId)!, id: 'dev' })
    const other = scope === 'item' ? ensureItemThread(store, { topicId: 'dev', itemId })!
      : ensureEventThread(store, { topicId: 'dev', eventKey: thread.eventKey!, title, itemId })!
    const item = ensureItemThread(store, { topicId, itemId })!
    expect(setStoryStatus(store, id, 'active')?.threadId).toBe(thread.id)
    const news = { ...store.items.get(itemId)!, id: 'next', title: 'Orbit 正式发布 Atlas', fetchedAt: now + 10_000 }
    store.items.upsertMany([news])
    runStoriesAfterCollect(store, { topicId, now: news.fetchedAt, itemIds: [news.id] })
    expect(store.chat.messages(thread.id)).toMatchObject([{ content: expect.stringContaining(news.title) }])
    expect(store.chat.messages(other.id)).toEqual([])
    if (scope === 'event') expect(store.chat.messages(item.id)).toEqual([])
  } finally {
    store.close()
  }
})

it.each(['item', 'event'] as const)('先开评论再跟踪，复用和修复暂停订阅的关联时不重启跟踪 · %s', (scope) => {
  const { store, start, open } = setup(scope)
  try {
    const first = open()
    const storyId = start()
    expect(store.stories.byThread(first.id)?.id).toBe(storyId)
    store.stories.update(storyId, { status: 'paused', threadId: 'missing' })
    expect(open().id).toBe(first.id)
    expect(store.stories.byThread(first.id)).toMatchObject({ id: storyId, status: 'paused' })
    store.topics.upsert({ ...store.topics.get(topicId)!, id: 'other' })
    const other = ensureItemThread(store, { topicId: 'other', itemId })!
    expect(store.stories.byThread(other.id)).toBeUndefined()
    if (scope === 'event') {
      const item = ensureItemThread(store, { topicId, itemId })!
      expect(store.stories.byThread(item.id)).toBeUndefined()
    }
    expect(store.stories.get(storyId)?.threadId).toBe(first.id)
  } finally {
    store.close()
  }
})

it('继续时清除已经无效的跨主题旧会话，避免向无关会话投递', () => {
  const { store, start } = setup('item')
  try {
    const id = start()
    store.topics.upsert({ ...store.topics.get(topicId)!, id: 'dev' })
    const other = ensureItemThread(store, { topicId: 'dev', itemId })!
    store.stories.update(id, { status: 'archived', threadId: other.id })
    expect(setStoryStatus(store, id, 'active')?.threadId).toBeUndefined()
    const news = { ...store.items.get(itemId)!, id: 'next', title: 'Orbit 正式发布 Atlas', fetchedAt: now + 10_000 }
    store.items.upsertMany([news])
    runStoriesAfterCollect(store, { topicId, now: news.fetchedAt, itemIds: [news.id] })
    expect(store.stories.updates(id)).toHaveLength(1)
    expect(store.chat.messages(other.id)).toEqual([])
  } finally {
    store.close()
  }
})
