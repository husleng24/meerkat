import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { configureWatch, refreshStories, startWatch } from '../src/app/story-tracking'
import { weeklyReview } from '../src/app/weekly-review'
import type { Item, StoryWatch } from '../src/core/domain/types'

const start = Date.UTC(2026, 11, 18)
const seed = 'Orbit 计划支持自托管 SAML 登录'
const title = 'Orbit 自托管 SAML 登录公告'
const wait = { mode: 'condition', condition: '自托管正式版支持 SAML' } as const
const release = '3.8 自托管正式版已支持 SAML 登录'
const next = '3.9 自托管正式版已支持 SAML 登录'
const withdrawn = '官方撤回本公告'
let store: ReturnType<typeof createMemoryStore>

function report(summary: string, sourceId = 'a', id = 'post', headline = title): Item {
  return { id, sourceId, title: headline, url: 'https://example.org/' + id, summary, fetchedAt: start,
    bucket: 'product', score: 8, formulaVersion: 1, alsoIn: [] }
}

function begin(watch: StoryWatch, query = seed) {
  store.items.upsertMany([report('', 'a', 'seed', query)])
  store.chat.create({ id: 'thread', topicId: 'ai', scope: 'item', itemId: 'seed', title: query, model: 'demo',
    createdAt: start, updatedAt: start, archived: false })
  const result = startWatch(store, { topicId: 'ai', itemId: 'seed', watch })
  expect(result.ok).toBe(true)
  return result.storyId!
}

function collect(offset: number, ...reports: Item[]) {
  const now = start + offset
  const itemIds = store.items.recordCollection(reports.map(item => ({ ...item, fetchedAt: now })), [], now)
  const sourceStats = ['a', 'b'].map(sourceId => ({ sourceId, name: sourceId, ok: true }))
  return refreshStories(store, { topicId: 'ai', now, itemIds, sourceStats })[0]!
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(start)
  store = createMemoryStore()
  for (const id of ['a', 'b']) {
    store.sources.upsert({ id, name: id, tier: 1, enabled: true, kind: 'rss', bucketHint: 'product', failStreak: 0 })
  }
  store.topics.setSources('ai', ['a', 'b'])
})

afterEach(() => {
  store.close()
  vi.restoreAllMocks()
})

describe('当前条件和历史提醒', () => {
  it('修改规则后同址首次补入支持信息应命中，再改投递方式或改回条件不重报', () => {
    const id = begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const post = (text: string) => report(text, 'a', 'post', 'Orbit 3.8 正式发布')
    expect(collect(1, post('')).updates).toHaveLength(1)
    const goal = { mode: 'condition', condition: '支持 SAML' } as const
    expect(configureWatch(store, id, goal).ok).toBe(true)
    const changed = collect(2, post('已支持 SAML'))
    expect(changed.updates).toMatchObject([{ kind: 'condition', previous: 'Orbit 3.8 正式发布' }])
    expect(configureWatch(store, id, { mode: 'weekly' }).ok).toBe(true)
    expect(collect(3, post('现已支持 SAML')).updates).toEqual([])
    expect(configureWatch(store, id, goal).ok).toBe(true)
    expect(collect(4, post('已正式支持 SAML')).updates).toEqual([])
    expect(store.stories.updates(id)).toHaveLength(2)
  })

  it('反证改为核对新的判断，不会把此前同阶段的反证当成已满足', () => {
    const id = begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const save = (note: string) => store.decisions.upsert({ itemId: 'seed', note, createdAt: start, updatedAt: start })
    save('Orbit 还不支持 LDAP')
    expect(configureWatch(store, id, { mode: 'counter' }).ok).toBe(true)
    const post = (summary: string) => report(summary, 'a', 'post', 'Orbit 3.8 公告')
    expect(collect(1, post('已支持 LDAP')).updates).toMatchObject([{ kind: 'counter' }])
    save('Orbit 还不支持 SAML')
    expect(collect(2, post('已支持 SAML')).updates).toMatchObject([{ kind: 'counter' }])
    expect(collect(3, post('已经支持 SAML')).updates).toEqual([])
    save('Orbit 还不支持 LDAP')
    expect(collect(4, post('已经支持 LDAP')).updates).toEqual([])
  })

  it('更换部署条件保留旧提醒的撤回通道，不把旧范围的普通进展当成新命中', () => {
    const id = begin(wait)
    collect(1, report(release))
    expect(configureWatch(store, id, { mode: 'condition', condition: '云端正式版支持 SAML' }).ok).toBe(true)
    expect(collect(2, report(next, 'b', 'another')).updates).toEqual([])
    expect(collect(3, report(withdrawn)).updates).toMatchObject([{ kind: 'correction' }])
  })

  it('旧提醒不再符合新条件时仍可被原文更正', () => {
    const id = begin(wait)
    collect(1, report(release))
    expect(configureWatch(store, id, { mode: 'condition', condition: '正式支持 LDAP' }).ok).toBe(true)
    expect(collect(2, report('官方撤回 3.8 正式版支持 SAML 的公告')).updates).toMatchObject([{ kind: 'correction' }])
  })
})

describe('明确指向原公告的撤回', () => {
  it('按唯一的原文提醒补足缺失的版本，保留原文，阻止迟到的转载并允许明确恢复', () => {
    const id = begin(wait)
    collect(1, report(release))
    collect(2, report(next, 'b', 'new'))
    const changes = collect(3, report(withdrawn)).updates
    expect(changes).toMatchObject([{ kind: 'correction', previous: expect.stringContaining('3.8'), evidence: { summary: withdrawn } }])
    expect(collect(4, report(release, 'b', 'copy')).updates).toEqual([])
    expect(collect(5, report('3.8 自托管正式版恢复支持 SAML 登录')).updates).toHaveLength(1)
    expect(collect(6, report(withdrawn)).updates).toMatchObject([{ kind: 'correction' }])
    expect(store.stories.updates(id)).toHaveLength(5)
  })

  it('不猜测其他文章、冲突版本或同一篇文章中多个版本的撤回对象', () => {
    begin(wait)
    collect(1, report(release))
    expect(collect(2, report(withdrawn, 'a', 'another')).updates).toEqual([])
    expect(collect(3, report('官方撤回本公告中的 3.7 发布说明')).updates).toEqual([])
    expect(collect(4, report(next)).updates).toHaveLength(1)
    expect(collect(5, report(withdrawn)).updates).toEqual([])
  })
})

describe('同一篇报道中的多项变化', () => {
  it('同一版本的通用发布与新增功能不会互相覆盖，重抓两份报道均不重复', () => {
    begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const a = report('已正式发布', 'a', 'post', 'Orbit 3.8 公告')
    const b = report('已支持 SAML', 'b', 'post', a.title)
    expect(collect(1, a, b).updates.map(u => u.evidence.summary).sort()).toEqual([b.summary, a.summary].sort())
    expect(collect(2, b, a).updates).toEqual([])
    expect(collect(3, report(withdrawn, 'a', 'post', a.title)).updates).toEqual([])
  })

  it('只撤回功能支持不能同时撤回该版本的通用发布', () => {
    begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const post = (text: string) => report(text, 'a', 'post', 'Orbit 3.8 公告')
    expect(collect(1, post('已正式发布')).updates).toHaveLength(1)
    expect(collect(2, post('已支持 SAML')).updates).toHaveLength(1)
    expect(collect(3, post('官方撤回本公告中的 SAML 支持')).updates)
      .toMatchObject([{ kind: 'correction', previous: expect.stringContaining('SAML') }])
    expect(collect(4, post('已重新正式发布')).updates).toEqual([])
    expect(collect(5, post('已恢复支持 SAML')).updates).toHaveLength(1)
  })

  it('同一公告同一版本里不同的明确支持对象独立比较', () => {
    begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const a = report('已支持 SAML', 'a', 'post', 'Orbit 3.8 公告')
    const b = report('已支持 LDAP', 'b', 'post', a.title)
    expect(collect(1, a, b).updates).toHaveLength(2)
    expect(collect(2, b, a).updates).toEqual([])
    expect(collect(3, report(withdrawn, 'a', 'post', a.title)).updates).toEqual([])
  })

  it('跨版本原文明确指向单个版本时才关联，其他版本的状态不受影响', () => {
    begin(wait)
    collect(1, report(release), report(next, 'b'))
    expect(collect(2, report(withdrawn)).updates).toEqual([])
    expect(collect(3, report('官方撤回本公告中的 3.8 正式版支持 SAML 登录的说明')).updates)
      .toMatchObject([{ kind: 'correction', previous: expect.stringContaining('3.8') }])
    expect(collect(4, report(next, 'b', 'other')).updates).toEqual([])
  })

  it('条件首次命中后改成每周汇总，过去符合条件的同义转载仍然保持安静', () => {
    const id = begin(wait)
    collect(1, report(release))
    expect(configureWatch(store, id, { mode: 'weekly', condition: wait.condition }).ok).toBe(true)
    expect(collect(2, report(release, 'b', 'other')).updates).toEqual([])
  })

  it('两个来源各自的版本首轮都入库，评论与提醒只送一次，原样重抓不补发', () => {
    const id = begin(wait)
    const a = report(release)
    const b = report(next, 'b')
    const first = collect(1, b, a)
    expect(first.updates.map(u => u.evidence.summary).sort()).toEqual([release, next])
    expect(first.reminder?.notice).toBeDefined()
    expect(store.stories.updates(id).map(u => u.evidence.sourceId).sort()).toEqual(['a', 'b'])
    expect(store.stories.earlierUpdates(id)).toHaveLength(1)
    expect(collect(2, a, b).updates).toEqual([])
    expect(collect(3, a).updates).toEqual([])
    const messages = store.chat.messages('thread')
    expect(messages).toHaveLength(1)
    expect(messages[0]?.content).toContain('3.8')
    expect(messages[0]?.content).toContain('3.9')
    expect(JSON.parse(messages[0]!.contextJson!).storyUpdate).toMatchObject({ count: 2, itemIds: ['post'] })
    expect(collect(4, report('官方撤回 3.8 自托管正式版支持 SAML 登录的公告')).updates)
      .toMatchObject([{ kind: 'correction', previous: expect.stringContaining('3.8') }])
  })

  it('同一版本的不同部署范围可分别进入周回顾', () => {
    begin({ mode: 'weekly' }, 'Orbit 计划支持 SAML 登录')
    const a = report(release, 'a', 'post', 'Orbit SAML 登录公告')
    const b = report('3.8 云端正式版已支持 SAML 登录', 'b', 'post', a.title)
    const first = collect(1, a, b)
    expect(first.reminder).toBeUndefined()
    expect(weeklyReview(store, start + 1).storyUpdates).toHaveLength(2)
    expect(collect(2, b, a).updates).toEqual([])
  })

  it('同批同一条目对同一事实的更正优先，不生成互相矛盾的两条提醒', () => {
    const id = begin(wait)
    const correction = report('官方撤回 3.8 自托管正式版支持 SAML 登录的公告', 'b')
    const rows = collect(1, report(release), correction)
    expect(rows.updates).toMatchObject([{ kind: 'correction', evidence: { summary: correction.summary } }])
    expect(store.stories.updates(id)).toHaveLength(1)
    expect(collect(2, correction, report(release)).updates).toEqual([])
  })
})
