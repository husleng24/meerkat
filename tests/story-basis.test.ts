import { afterEach, beforeEach, expect, it } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { configureWatch, refreshStories } from '../src/app/story-tracking'
import { weeklyReview } from '../src/app/weekly-review'
import type { StoryWatch } from '../src/core/domain/types'
import type { Store } from '../src/core/ports/store'

const at = Date.UTC(2026, 11, 18)
const original = 'Orbit 自托管版尚未支持 SAML'
const changed = 'Orbit 自托管版已支持 SAML'
const id = 'review'
let store: Store

beforeEach(() => {
  store = createMemoryStore()
  store.sources.upsert({ id: 'source', name: '官方', kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
  store.topics.setSources('ai', ['source'])
  const article = { sourceId: 'source', summary: '', bucket: 'product' as const, score: 1, formulaVersion: 1, alsoIn: [] }
  store.items.upsertMany([
    { ...article, id: 'start', title: 'Orbit 计划支持自托管 SAML', url: 'https://example.org/start', fetchedAt: at - 1 },
    { ...article, id: 'news', title: 'Orbit 3.8 自托管正式版已支持 SAML', url: 'https://example.org/news', fetchedAt: at + 1 }
  ])
})

afterEach(() => store.close())

function track(watch: StoryWatch) {
  const title = store.items.get('start')!.title
  store.stories.create({ id, title, query: title, aliases: ['Orbit'], status: 'active', missCount: 0, topicId: 'ai',
    itemId: 'start', watch, createdAt: at, updatedAt: at })
  store.stories.addItems(id, ['start'], at)
  refreshStories(store, { topicId: 'ai', now: at + 2, itemIds: ['news'] })
  const [update] = store.stories.updates(id)
  expect(update?.basis).toBeDefined()
  expect(JSON.stringify(update)).not.toContain(original)
}

it('同一毫秒修改、删除、按原文重建判断均能辨别，不留存已删除的判断正文', () => {
  const save = (note: string) => store.decisions.upsert({ itemId: 'start', note, createdAt: at, updatedAt: at })
  save(original)
  track({ mode: 'counter' })
  const status = () => store.stories.summaries()[0]!.updates[0]!.basisStatus
  expect(status()).toBeUndefined()
  save(original)
  expect(status()).toBeUndefined()
  save(changed)
  expect(status()).toBe('changed')
  store.decisions.remove('start')
  expect(status()).toBe('deleted')
  expect(store.stories.updatesSince(at)[0]?.basisStatus).toBe('deleted')
  expect(weeklyReview(store, at + 3).storyUpdates).toEqual([])
  expect(JSON.stringify(store.stories.updates(id))).not.toContain(original)
  save(original)
  expect(status()).toBe('changed')
})

it('事件判断与首篇条目的判断各有修订标识，同一事件删除后重建能辨别', () => {
  const eventKey = 'orbit:event'
  const save = (note: string) => store.eventNotes.upsert({ eventKey, note, createdAt: at, updatedAt: at })
  save(original)
  store.stories.create({ id, title: 'Orbit', query: 'Orbit', aliases: ['Orbit'], status: 'active', missCount: 0,
    topicId: 'ai', itemId: 'start', eventKey, watch: { mode: 'counter' }, createdAt: at, updatedAt: at })
  const basis = store.stories.basis(id)
  const gap = '官方采集异常，可能遗漏进展'
  store.stories.update(id, {
    check: { basis, at, covered: 0, total: 1, outcome: 'unsupported' },
    coverageWarning: gap + '。无法核对跟踪对象或提醒条件，请检查目标和设置'
  })
  const evidence = { itemId: 'news', title: '正式发布', summary: '', sourceName: '来源', url: 'https://example.org' }
  store.stories.addUpdate({ storyId: id, batchId: at, at, basis, kind: 'counter', previous: '跟踪', reason: '核对', evidence })
  const status = () => store.stories.summaries()[0]!.updates[0]!.basisStatus
  store.decisions.upsert({ itemId: 'start', note: changed, createdAt: at, updatedAt: at })
  expect(status()).toBeUndefined()
  expect(store.stories.get(id)?.check?.outcome).toBe('unsupported')
  save(changed)
  expect(status()).toBe('changed')
  expect(store.stories.get(id)?.check).toBeUndefined()
  expect(store.stories.summaries()[0]?.coverageWarning).toBe(gap)
  store.eventNotes.remove(eventKey)
  expect(status()).toBe('deleted')
  expect(store.stories.summaries()[0]?.judgment).toBeUndefined()
  save(original)
  expect(status()).toBe('changed')
})

it('周回顾和跟踪使用同一版本比较，编辑无关判断不影响周汇总，改回原条件仍是新版本', () => {
  const watch = { mode: 'weekly', condition: '正式发布' } as const
  track(watch)
  const status = () => weeklyReview(store, at + 3).storyUpdates[0]!.basisStatus
  store.decisions.upsert({ itemId: 'start', note: changed, createdAt: at, updatedAt: at })
  configureWatch(store, id, { condition: watch.condition, mode: watch.mode })
  expect(status()).toBeUndefined()
  configureWatch(store, id, { ...watch, condition: '撤回' })
  expect(status()).toBe('changed')
  expect(store.stories.summaries()[0]!.updates[0]!.basisStatus).toBe('changed')
  configureWatch(store, id, watch)
  expect(status()).toBe('changed')
})
