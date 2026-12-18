import { describe, it, expect } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import {
  STALE_AFTER_MISSES,
  createStoryFromItem,
  markStoryPrompted,
  refreshStories,
  setStoryStatus,
  storiesToReview
} from '../src/app/story-tracking'
import type { Item } from '../src/core/domain/types'

const NOW = new Date('2026-11-14T10:00:00+08:00').getTime()
const DAY = 86_400_000

function seedItem(id: string, title: string, publishedAt: number): Item {
  return {
    id,
    sourceId: 's1',
    title,
    url: `https://example.com/${id}`,
    summary: '摘要',
    bucket: 'product',
    score: 10,
    formulaVersion: 1,
    alsoIn: [],
    publishedAt,
    fetchedAt: publishedAt
  }
}

function seed() {
  const store = createMemoryStore()
  store.sources.upsertMany([
    { id: 's1', name: '量子位', kind: 'rss', tier: 2, bucketHint: 'product', enabled: true, failStreak: 0 }
  ])
  store.items.upsertMany([seedItem('i1', '黄仁勋辞职，英伟达换帅', NOW - DAY)])
  return store
}

function makeStory(store: ReturnType<typeof seed>) {
  const story = createStoryFromItem(store, {
    itemId: 'i1',
    threadId: 'ct-1',
    topicId: 'ai',
    text: '@agent 帮我盯着',
    now: NOW - 2 * DAY
  })!
  store.stories.create(story)
  store.stories.addItems(story.id, ['i1'], NOW - 2 * DAY)
  return story
}

describe('跟踪匹配', () => {
  it('从条目创建 story，别名来自标题', () => {
    const store = seed()
    const story = makeStory(store)
    expect(story.aliases.some((a) => a.includes('黄仁勋'))).toBe(true)
    expect(store.stories.get(story.id)?.status).toBe('active')
    expect(store.stories.latestItem(story.id)?.title).toContain('黄仁勋')
  })

  it('按主题批次匹配迟到报道，重放和无关主题都不重复计数', () => {
    const store = seed()
    const story = makeStory(store)
    store.stories.update(story.id, { lastMatchAt: NOW - DAY })
    const late = { ...seedItem('i2', '黄仁勋回应辞职传闻', NOW - 3 * DAY), fetchedAt: NOW }
    store.items.upsertMany([late])
    const batch = { topicId: 'ai', now: NOW, itemIds: ['i2'] }
    expect(refreshStories(store, { ...batch, topicId: 'other' })).toEqual([])
    expect(refreshStories(store, batch)[0]?.added.map((i) => i.id)).toEqual(['i2'])
    expect(refreshStories(store, batch)).toEqual([])
    expect(refreshStories(store, { ...batch, now: NOW + 1 })[0]?.missCount).toBe(1)
    expect(refreshStories(store, batch)).toEqual([])
    expect(store.stories.itemIds(story.id).sort()).toEqual(['i1', 'i2'])
  })

  it('共享来源先在其他主题入库，本主题空跑后首次看到该版本仍能命中一次', () => {
    const store = seed()
    const story = makeStory(store)
    const shared = { ...seedItem('shared', '黄仁勋回应传闻', NOW - 3 * DAY), fetchedAt: NOW }
    store.items.upsertMany([shared])
    expect(refreshStories(store, { topicId: 'other', now: NOW, itemIds: [shared.id] })).toEqual([])
    expect(refreshStories(store, { topicId: 'ai', now: NOW + 1, itemIds: [] })[0]?.missCount).toBe(1)

    const batch = { topicId: 'ai', now: NOW + 2, itemIds: [shared.id] }
    store.items.upsertMany([{ ...shared, fetchedAt: batch.now }])
    expect(refreshStories(store, batch)[0]).toMatchObject({ added: [{ id: shared.id }], missCount: 0 })
    expect(refreshStories(store, batch)).toEqual([])
    expect(refreshStories(store, { ...batch, now: NOW + 3 })[0]?.added).toEqual([])
    expect(store.stories.itemIds(story.id).sort()).toEqual(['i1', shared.id])
  })

  it('反复抓到的旧内容不算新，摘要补入关键词后可命中，不受全文搜索 30 条上限影响', () => {
    const store = seed()
    const old = seedItem('past', '黄仁勋此前发言', NOW - 6 * DAY)
    const edited = seedItem('edit', '发布会实录', NOW - DAY)
    store.items.upsertMany([old, edited])
    const story = makeStory(store)
    store.items.upsertMany([{ ...old, fetchedAt: NOW }, { ...edited, summary: '黄仁勋发言', fetchedAt: NOW }])
    const many = Array.from({ length: 34 }, (_, i) => seedItem('i-' + i, '黄仁勋演讲 ' + i, NOW))
    store.items.upsertMany(many)
    const itemIds = ['past', 'edit', ...many.map(i => i.id)]
    const result = refreshStories(store, { topicId: 'ai', now: NOW, itemIds })
    expect(result[0]?.added).toHaveLength(35)
    expect(store.stories.itemIds(story.id)).not.toContain('past')
    expect(store.stories.itemIds(story.id)).toContain('edit')
  })

  it('有新进展时清零 missCount，连续空跑累加', () => {
    const store = seed()
    const story = makeStory(store)
    store.stories.update(story.id, { lastMatchAt: NOW - 2 * DAY })
    store.items.upsertMany([seedItem('i2', '黄仁勋回应辞职传闻', NOW - DAY)])
    const first = refreshStories(store, { topicId: 'ai', now: NOW - DAY, itemIds: ['i2'] })
    expect(first[0]!.added.length).toBe(1)
    expect(first[0]!.missCount).toBe(0)
    const second = refreshStories(store, { topicId: 'ai', now: NOW, itemIds: [] })
    expect(second[0]!.missCount).toBe(1)
    const third = refreshStories(store, { topicId: 'ai', now: NOW + DAY, itemIds: [] })
    expect(third[0]!.missCount).toBe(2)
    expect(store.stories.get(story.id)?.missCount).toBe(2)
  })
})

describe('连续无进展的询问', () => {
  it('达到阈值后进入待询问，弹过就冷却', () => {
    const store = seed()
    const story = makeStory(store)
    store.stories.update(story.id, { missCount: STALE_AFTER_MISSES })
    expect(storiesToReview(store, NOW).map((s) => s.id)).toEqual([story.id])
    markStoryPrompted(store, story.id, NOW)
    expect(storiesToReview(store, NOW)).toEqual([])
    expect(storiesToReview(store, NOW + 8 * DAY).map((s) => s.id)).toEqual([story.id])
  })

  it('继续跟踪会清零，放弃会归档', () => {
    const store = seed()
    const story = makeStory(store)
    store.stories.update(story.id, { missCount: STALE_AFTER_MISSES, lastPromptAt: NOW })
    setStoryStatus(store, story.id, 'active')
    expect(store.stories.get(story.id)?.missCount).toBe(0)
    setStoryStatus(store, story.id, 'archived')
    expect(store.stories.get(story.id)?.status).toBe('archived')
    expect(storiesToReview(store, NOW + 30 * DAY)).toEqual([])
  })
})
