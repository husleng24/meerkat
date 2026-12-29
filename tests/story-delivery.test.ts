import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { runStoriesAfterCollect } from '../src/main/story-runner'

const ui = vi.hoisted(() => ({
  focused: vi.fn(), show: vi.fn(), send: vi.fn(), other: vi.fn(), supported: vi.fn(() => true)
}))
vi.mock('electron', () => ({
  BrowserWindow: {
    getFocusedWindow: ui.focused,
    getAllWindows: () => [
      { isDestroyed: () => false, webContents: { send: ui.send } },
      { isDestroyed: () => false, webContents: { send: ui.other } }
    ]
  },
  Notification: class {
    static isSupported = ui.supported
    on() {}
    show() { ui.show() }
  }
}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))

const window = { webContents: { send: ui.send } }
const now = Date.UTC(2026, 11, 18)
const observedAt = now + 250
const title = 'Orbit 3.8 自托管正式版已支持 SAML 登录'
const seed = 'Orbit 计划支持自托管 SAML 登录'

function seedStore() {
  const store = createMemoryStore()
  store.sources.upsert({ id: 's', name: '官方公告', kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
  store.topics.setSources('ai', ['s'])
  for (const [id, text] of [['base', seed], ['release', title]]) {
    store.items.upsertMany([{ id, title: text, sourceId: 's', summary: '', url: 'https://example.org/' + id,
      bucket: 'product', score: 10, formulaVersion: 1, alsoIn: [], fetchedAt: id === 'base' ? now - 1 : now }])
  }
  store.chat.create({ id: 'thread', title: seed, topicId: 'ai', scope: 'item', itemId: 'base',
    model: 'demo', createdAt: now, updatedAt: now, archived: false })
  for (const id of ['a', 'b', 'weekly']) {
    store.stories.create({ id, title: seed, query: seed, aliases: ['Orbit'], itemId: 'base', topicId: 'ai',
      threadId: id === 'a' ? 'thread' : undefined,
      status: 'active', missCount: 0, watch: { mode: id === 'weekly' ? 'weekly' : 'progress' },
      createdAt: now - 1, updatedAt: now - 1 })
    store.stories.addItems(id, ['base'], now - 1)
  }
  return store
}

function collect(completedAt = now) {
  const store = seedStore()
  runStoriesAfterCollect(store, { topicId: 'ai', now, observedAt: completedAt, itemIds: ['release'] })
  expect(store.stories.updates('weekly')).toHaveLength(1)
  expect(store.chat.messages('thread')[0].createdAt).toBe(completedAt)
  store.close()
}

beforeEach(() => { vi.resetAllMocks() })

it('单条评论写入异常只回滚关联跟踪，其他进展仍提交投递，原批重试只补失败的一条', () => {
  const store = seedStore()
  const batch = { topicId: 'ai', now, itemIds: ['release'] }
  ui.focused.mockReturnValue(window)
  vi.spyOn(store.chat, 'addMessage').mockImplementationOnce(() => { throw new Error('评论不可写') })
  expect(() => runStoriesAfterCollect(store, batch)).toThrow('评论不可写')
  expect(store.stories.updates('a')).toEqual([])
  expect(store.stories.itemIds('a')).toEqual(['base'])
  expect(store.stories.get('a')?.lastMatchAt).toBeUndefined()
  expect(store.stories.updates('b')).toHaveLength(1)
  expect(store.stories.updates('weekly')).toHaveLength(1)
  const notices = () => ui.send.mock.calls.filter(([ch]) => ch === 'stories:notice').flatMap(([, rows]) => rows.map((row: {storyId: string}) => row.storyId))
  expect(notices()).toEqual(['b'])
  expect(ui.send).not.toHaveBeenCalledWith('chat:updated', 'thread')
  runStoriesAfterCollect(store, batch)
  runStoriesAfterCollect(store, batch)
  expect(notices()).toEqual(['b', 'a'])
  expect(store.chat.messages('thread')).toHaveLength(1)
  expect(ui.send.mock.calls.filter(([ch]) => ch === 'chat:updated')).toEqual([['chat:updated', 'thread']])
  expect(store.stories.updates('b')).toHaveLength(1)
  store.close()
})

it('前台只向选中的窗口投递一批明确的进展，中途失焦不会同时发系统通知', () => {
  ui.focused.mockReturnValueOnce(window).mockReturnValue(null)
  collect(observedAt)
  expect(ui.focused).toHaveBeenCalledOnce()
  expect(ui.show).not.toHaveBeenCalled()
  const calls = ui.send.mock.calls.filter(([channel]) => channel === 'stories:notice')
  expect(calls).toHaveLength(1)
  expect(calls[0][1]).toHaveLength(2)
  expect(calls[0][1]).toEqual(expect.arrayContaining(['a', 'b'].map(storyId => ({
    storyId, batchId: now, at: observedAt, itemId: 'release', title
  }))))
  expect(ui.other.mock.calls).toEqual([['stories:updated'], ['chat:updated', 'thread']])
})

it('后台每项提醒只发一次，切回前台也不会再交给站内提示', () => {
  ui.focused.mockReturnValueOnce(null).mockReturnValue(window)
  collect()
  expect(ui.focused).toHaveBeenCalledOnce()
  expect(ui.show).toHaveBeenCalledTimes(2)
  expect(ui.send.mock.calls).toEqual([['stories:updated'], ['chat:updated', 'thread']])
})

it('两轮同一时刻完成时，评论按批次区分，重放不重复发送', () => {
  ui.focused.mockReturnValue(window)
  const store = seedStore()
  try {
    runStoriesAfterCollect(store, { topicId: 'ai', now, observedAt, itemIds: ['release'] })
    const next = { ...store.items.get('release')!, id: 'next', title: title.replace('3.8', '3.9'), fetchedAt: observedAt }
    store.items.upsertMany([next])
    const batch = { topicId: 'ai', now: now + 1, observedAt, itemIds: [next.id] }
    runStoriesAfterCollect(store, batch)
    runStoriesAfterCollect(store, batch)
    const messages = store.chat.messages('thread')
    expect(messages.map(m => m.createdAt)).toEqual([observedAt, observedAt])
    expect(messages.some(m => m.content.includes(next.title))).toBe(true)
    const calls = ui.send.mock.calls.filter(([channel]) => channel === 'stories:notice')
    expect(calls.map(([, notices]) => notices[0].itemId)).toEqual(['release', 'next'])
  } finally {
    store.close()
  }
})

it('前台窗口在投递前关闭时已提交的提醒仍能通过系统通知送达', () => {
  ui.focused.mockReturnValue({ webContents: { send: () => { throw new Error('窗口已退出') } } })
  collect()
  expect(ui.show).toHaveBeenCalledTimes(2)
})

it('原址更正与首发同一毫秒观测到，投递标识仍与各自已提交的批次对应', () => {
  ui.focused.mockReturnValue(window)
  const store = seedStore()
  try {
    const item = { ...store.items.get('release')!, title: 'Orbit 3.8 自托管 SAML 登录公告' }
    for (const [i, summary] of ['已正式上线', '更正公告，尚未上线'].entries()) {
      store.items.upsertMany([{ ...item, summary, fetchedAt: observedAt }])
      runStoriesAfterCollect(store, { topicId: 'ai', now: now + i, observedAt, itemIds: [item.id] })
    }
    const calls = ui.send.mock.calls.filter(([channel]) => channel === 'stories:notice')
    expect(calls.map(([, notices]) => notices)).toEqual([item.title, item.title + ' · 更正公告，尚未上线'].map((title, index) =>
      expect.arrayContaining([{ storyId: 'a', batchId: now + index, at: observedAt, itemId: item.id, title }])
    ))
    expect(store.stories.updates('a')).toMatchObject([
      { kind: 'correction', batchId: now + 1, at: observedAt }, { kind: 'progress', batchId: now, at: observedAt }
    ])
  } finally {
    store.close()
  }
})

it('系统通知不可用时由后台窗口保留一份待处理提示', () => {
  ui.focused.mockReturnValue(null)
  ui.supported.mockReturnValue(false)
  collect()
  expect(ui.show).not.toHaveBeenCalled()
  expect(ui.send).toHaveBeenCalledWith('stories:notice', expect.any(Array))
  expect(ui.other.mock.calls).toEqual([['stories:updated'], ['chat:updated', 'thread']])
})
