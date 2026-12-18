import { expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { entityEvents } from '../src/app/event-identity'
import { collectRelatedItems } from '../src/app/event-timeline'
import { startWatch } from '../src/app/story-tracking'
import type { Item } from '../src/core/domain/types'
import { ensureEventThread, ensureItemThread, sendChatMessage, threadContextSources } from '../src/main/chat'

vi.mock('electron', () => ({}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))

function article(id: string, sourceId: string, title: string, summary: string, fetchedAt: number): Item {
  return {
    id, sourceId, title, summary, fetchedAt, url: 'https://example.org/' + id,
    bucket: 'product', score: 10, formulaVersion: 1, alsoIn: []
  }
}

const first = article('seed', 'a', 'Orbit 发布 SAML 预览版', '开放测试', 100)
const second = article('seed', 'b', 'Orbit 发布 SAML 正式版', '3.8 已正式上线', 200)

function setup() {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  for (const id of ['a', 'b', 'c']) {
    store.sources.upsert({ id, name: id.toUpperCase(), kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    store.topics.upsert({ ...store.topics.get('ai')!, id, name: id, enabled: id === 'a' })
    store.topics.setSources(id, [id])
  }
  store.items.recordCollection([first], [first], first.fetchedAt)
  store.items.recordCollection([second], [second], second.fetchedAt)
  return store
}

it.each(['item', 'event'] as const)('评论与同一主题的时间线、跟踪基线引用同一篇正文 · %s', async (scope) => {
  const store = setup()
  const input = { topicId: 'b', itemId: 'seed' }
  store.entities.upsert({ id: 'orbit', name: 'Orbit', kind: 'company', aliases: ['Orbit'], createdAt: 1, updatedAt: 1 })
  store.entities.link('orbit', ['seed'])
  const event = entityEvents(store, 'orbit')[0]!
  const thread = scope === 'event'
    ? ensureEventThread(store, { ...input, title: event.title, eventKey: event.key })!
    : ensureItemThread(store, input)!
  if (scope === 'item') expect(thread.title).toBe(second.title)
  const [source] = threadContextSources(store, thread, false)
  expect(source!.text).toContain(second.summary)
  expect(source!.text).toContain('来源：B')
  const reply = await sendChatMessage(store, { keys: {} }, { threadId: thread.id, text: '@agent 有实质进展再告诉我' })
  expect(reply.ok).toBe(true)
  const expected = { title: second.title, summary: second.summary, sourceName: 'B', url: second.url }
  expect(JSON.parse(reply.assistant!.contextJson!).timeline).toMatchObject({ title: second.title, items: [expected] })
  const story = store.stories.byThread(thread.id)!
  if (scope === 'item') expect(story.query).toBe(second.title)
  expect(store.stories.evidence(story.id)).toMatchObject([expected])
})

it('同一条目在两个主题独立开启，从选中主题的评论取消只结束对应跟踪', async () => {
  const store = setup()
  const open = (topicId: string) => {
    const target = { topicId, itemId: 'seed' }
    const result = startWatch(store, { ...target, watch: { mode: 'progress' } })
    expect(result.ok).toBe(true)
    const thread = ensureItemThread(store, target)!
    expect(store.stories.byThread(thread.id)?.id).toBe(result.storyId)
    return { thread, id: result.storyId! }
  }
  const a = open('a')
  const b = open('b')
  expect(threadContextSources(store, a.thread, false)[0]?.text).toContain(first.summary)
  expect(threadContextSources(store, b.thread, false)[0]?.text).toContain(second.summary)
  const cancelled = await sendChatMessage(store, { keys: {} }, { threadId: b.thread.id, text: '@agent 取消跟踪' })
  expect(cancelled.ok).toBe(true)
  expect(store.stories.get(b.id)?.status).toBe('archived')
  expect(store.stories.get(a.id)?.status).toBe('active')
  expect(store.chat.messages(a.thread.id)).toEqual([])
})

it('同一条目按主题选用正文，变更订阅不改写历史基线', () => {
  const store = setup()
  const input = { topicId: 'ai', itemId: 'seed' }
  store.topics.setSources('ai', ['a', 'b'])
  const result = startWatch(store, { ...input, watch: { mode: 'progress' } })
  const thread = ensureItemThread(store, input)!
  const source = () => threadContextSources(store, thread, false)[0]!.text
  expect(source()).toContain(second.summary)
  store.sources.upsert({ ...store.sources.get('b')!, enabled: false })
  expect(source()).toContain(first.summary)
  expect(store.stories.evidence(result.storyId!)).toMatchObject([{ summary: second.summary, sourceName: 'B' }])
  const archived = ensureItemThread(store, { ...input, topicId: 'c' })!
  expect(threadContextSources(store, archived, false)[0]!.text).toContain(second.summary)
})

it('补充检索只使用主题内的实际副本，当前条目不被较新的检索结果挤掉', () => {
  const store = setup()
  store.items.upsertMany([
    article('hidden', 'a', 'Orbit 安全公告', '其他主题', 500),
    article('visible', 'a', '最新消息', '未点名产品', 300),
    article('visible', 'b', 'Orbit 发布说明', '本主题', 400),
    article('stale', 'a', 'Orbit 传闻', '已失效', 300),
    article('stale', 'b', 'Nova 动态', '更正了产品名', 400)
  ])
  const input = { itemId: 'seed', topicId: 'b' }
  const related = collectRelatedItems(store, input)
  expect(related.items.map((item) => item.id)).toEqual(['seed', 'visible'])
  expect(related.items[1]).toMatchObject({ sourceId: 'b', summary: '本主题' })
  expect(collectRelatedItems(store, { ...input, limit: 1 }).items).toMatchObject([{ id: 'seed', sourceId: 'b' }])
  expect(collectRelatedItems(store, { ...input, memberIds: ['seed'] }).items).toHaveLength(1)
})

it('来源初次采集顺序不影响并列时的正文和出处', () => {
  const store = setup()
  store.topics.setSources('ai', ['b', 'a'])
  store.items.upsertMany([{ ...second, id: 'other' }, { ...first, id: 'other', fetchedAt: second.fetchedAt }])
  const input = { itemId: 'other', topicId: 'ai' }
  const watch = startWatch(store, { ...input, watch: { mode: 'progress' } })
  expect(store.stories.evidence(watch.storyId!)).toMatchObject([{ summary: first.summary, sourceName: 'A' }])
  const thread = ensureItemThread(store, input)!
  expect(threadContextSources(store, thread, false)[0]!.text).toContain(first.summary)
})

it('时间线整理期间切换来源不能将旧回复和新基线一起写入', async () => {
  const store = setup()
  store.topics.setSources('ai', ['b'])
  const thread = ensureItemThread(store, { itemId: 'seed', topicId: 'ai' })!
  const send = () => sendChatMessage(store, { keys: {} }, { threadId: thread.id, text: '@agent 有实质进展再告诉我' })
  const pending = send()
  await Promise.resolve()
  store.topics.setSources('ai', ['a'])
  expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining('来源') })
  expect(store.stories.list()).toEqual([])
  expect(store.chat.messages(thread.id)).toEqual([])
  expect((await send()).ok).toBe(true)
  expect(store.stories.evidence(store.stories.byThread(thread.id)!.id)).toMatchObject([{ summary: first.summary }])
})
