import { describe, expect, it } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import type { Store } from '../src/core/ports/store'
import { weeklyReview } from '../src/app/weekly-review'

// 1 月 2 日凌晨，北京时间跨年。窗口是 12 月 27 日至 1 月 2 日。
const now = Date.parse('2027-01-01T16:00:01Z')
const start = Date.parse('2026-12-26T16:00:00Z')
const end = Date.parse('2027-01-02T16:00:00Z')

function brief(store: Store, topicId: string, date: string, model: string, createdAt: number) {
  store.briefs.save({
    id: [topicId, date, createdAt].join('-'), topicId, date, model,
    tokensIn: 0, tokensOut: 0, markdown: '# 一份简报', createdAt
  })
}

function event(store: Store, eventKey: string, updatedAt: number) {
  store.eventNotes.upsert({ eventKey, note: '事件判断', updatedAt, createdAt: updatedAt })
}

function decide(store: Store, id: string, updatedAt: number) {
  store.items.upsertMany([{
    id, sourceId: 'feed', title: '新闻' + id, url: 'https://example.org/' + id,
    summary: '摘要', bucket: 'business', score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: updatedAt
  }])
  store.decisions.upsert({ itemId: id, note: '内容判断', updatedAt, createdAt: updatedAt })
}

describe('周回顾', () => {
  it('有稿件类型时不拿模型名称判断是否无变化，旧稿仍读取旧标记', () => {
    const store = createMemoryStore()
    const data = { topicId: 'ai', tokensIn: 0, tokensOut: 0, markdown: '# 简报', createdAt: now }
    store.briefs.save({ ...data, id: 'new', date: '2027-01-02', model: 'no-change',
      irJson: JSON.stringify({ version: 1, cited: [], kind: 'model' }) })
    store.briefs.save({ ...data, id: 'old', date: '2027-01-01', model: 'old',
      irJson: JSON.stringify({ version: 1, cited: [], noChange: true }) })
    expect(weeklyReview(store, now)).toMatchObject({ briefCount: 2, noChangeCount: 1 })
    store.close()
  })

  it('同日不同主题分别计数，同主题同日重写只取最新版本', () => {
    const store = createMemoryStore()
    brief(store, 'ai', '2027-01-02', 'no-change', now - 2)
    brief(store, 'ai', '2027-01-02', 'test', now - 1)
    brief(store, 'youtube', '2027-01-02', 'no-change', now)
    event(store, '仅有事件判断', now)
    expect(weeklyReview(store, now)).toMatchObject({
      briefCount: 2, noChangeCount: 1, activeDays: 1, decisions: [], eventNotes: [{ eventKey: '仅有事件判断' }]
    })
    store.close()
  })

  it('使用北京时间连续七个自然日，含首日零点与今天，排除第八日及次日零点', () => {
    const store = createMemoryStore()
    store.sources.upsert({ id: 'feed', name: '来源', kind: 'rss', tier: 2, bucketHint: 'business', enabled: true, failStreak: 0 })
    brief(store, 'ai', '2026-12-26', 'test', start - 1)
    brief(store, 'ai', '2026-12-27', 'short', start)
    brief(store, 'ai', '2027-01-02', 'incomplete', now)
    brief(store, 'ai', '2027-01-03', 'no-change', end)
    event(store, '前一天', start - 1)
    event(store, '第一天', start)
    event(store, '当天', now)
    event(store, '次日', end)
    decide(store, '太早', start - 1)
    decide(store, '同日', now)
    decide(store, '新的一天', start + 86400000)
    decide(store, '太晚', end)
    const review = weeklyReview(store, now)
    expect(review).toMatchObject({
      from: '2026-12-27', through: '2027-01-02', briefCount: 2, noChangeCount: 0, activeDays: 3
    })
    expect(review.eventNotes.map(n => n.eventKey)).toEqual(['当天', '第一天'])
    expect(review.decisions.map(n => n.itemId)).toEqual(['同日', '新的一天'])
    expect(review.decisions[0]).toMatchObject({ title: '新闻同日', sourceName: '来源', url: 'https://example.org/同日' })
    store.close()
  })

  it('日期范围内的主题期数、事件、条目判断分别超过旧上限仍能完整统计', () => {
    const store = createMemoryStore()
    store.sources.upsert({ id: 'feed', name: '来源', kind: 'rss', tier: 2, bucketHint: 'business', enabled: true, failStreak: 0 })
    for (let i = 0; i < 201; i++) {
      if (i <= 60) brief(store, 'topic-' + i, '2027-01-02', 'test', now)
      if (i <= 100) event(store, 'event-' + i, now)
      decide(store, String(i), now)
    }
    const review = weeklyReview(store, now)
    expect(review.briefCount).toBe(61)
    expect(review.eventNotes).toHaveLength(101)
    expect(review.decisions).toHaveLength(201)
    expect(review.activeDays).toBe(1)
    store.close()
  })
})
