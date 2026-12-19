import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { migrate } from '../src/adapters/store-sqlite/db'
import { MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { bootstrapEntities } from '../src/app/entities'
import { entityEvents, findEvent, restoreEventBindings, saveEventNote } from '../src/app/event-identity'
import { mergeEvents, mergeHistory, splitEvent, undoMerge } from '../src/app/event-merge'
import { storyTargets } from '../src/app/story-target'
import { watchTopics } from '../src/app/story-coverage'
import { configureWatch, refreshStories, setStoryStatus, startWatch } from '../src/app/story-tracking'
import type { Item } from '../src/core/domain/types'

const DAY = 86_400_000

function release(product: string, version: number, fetchedAt: number): Item {
  const id = product + version
  return {
    id, sourceId: 's', title: `Orbit 发布 ${product} v${version}`, summary: '',
    url: 'https://example.org/' + id, bucket: 'product', score: 10, formulaVersion: 1, alsoIn: [], fetchedAt
  }
}

function setup(gap = 1) {
  const store = createMemoryStore()
  const now = Date.now()
  store.sources.upsert({ id: 's', name: '官方公告', kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
  store.topics.setSources('ai', ['s'])
  store.entities.upsert({ id: 'orbit', name: 'Orbit', kind: 'company', aliases: ['Orbit'], createdAt: now, updatedAt: now })
  const index = (items: Item[]) => {
    store.items.upsertMany(items)
    store.entities.link('orbit', items.map((item) => item.id))
  }
  index([release('Atlas', 1, now - 1), release('Beacon', 1, now - 1 - gap)])
  const key = entityEvents(store, 'orbit')[0]!.key
  const event = findEvent(store, key, 'orbit')!
  const watch = startWatch(store, { itemId: 'Atlas1', topicId: 'ai', event, watch: { mode: 'progress' } })
  expect(watch.ok).toBe(true)
  const merge = () => {
    const clusters = entityEvents(store, 'orbit')
    return mergeEvents(store, 'orbit', clusters.map((c) => c.key), clusters)
  }
  const refresh = (version: number) => {
    const at = now + version * 60_000
    const items = ['Atlas', 'Beacon', 'Glint'].map((name) => release(name, version, at))
    index(items)
    return refreshStories(store, { topicId: 'ai', itemIds: items.map((item) => item.id), now: at })[0]!.updates
  }
  return { store, event, refresh, merge, index, storyId: watch.storyId! }
}

function twoTopics() {
  const initial = setup(4 * DAY)
  const { store, index } = initial
  store.sources.upsert({ ...store.sources.get('s')!, id: 'b', name: '开发日志' })
  store.topics.upsert({ ...store.topics.get('ai')!, id: 'dev', name: '开发工具' })
  store.topics.setSources('dev', ['b'])
  index([{ ...release('Beacon', 2, Date.now() + 1000), sourceId: 'b' }])
  const event = findEvent(store, initial.event.key, 'orbit')!
  const request = { event, topicId: 'dev', itemId: 'Beacon2' }
  const preview = () => watchTopics(store, request).topics
  expect(event.title).toBe('Orbit 发布 Beacon v2')
  expect(preview()).toContainEqual(expect.objectContaining({ id: 'dev', covered: 1, total: 2 }))
  const second = startWatch(store, { ...request, watch: { mode: 'progress' } })
  expect(second).toMatchObject({ ok: true, title: event.title })
  const targets = (id: string) => storyTargets(store, store.stories.get(id)!).map((t) => t.itemId).sort()
  return { ...initial, event, preview, targets, secondId: second.storyId! }
}

describe('事件跟踪按当前成员提醒', () => {
  it.each([
    ['ChatGPT', 'https://example.org/report'],
    ['Orbit', 'https://openai.com/index/report']
  ])('因产品或官网关联到公司后，仍按报道主体 %s 判断进展', (subject, url) => {
    const store = createMemoryStore()
    try {
      bootstrapEntities(store)
      store.sources.upsert({ id: 's', name: '公告', kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
      store.topics.setSources('ai', ['s'])
      const seed = { ...release('Atlas', 1, Date.now()), title: subject + ' 发布 Atlas v1', url }
      store.items.upsertMany([seed])
      const [cluster] = entityEvents(store, 'openai')
      expect(cluster?.items.map(row => row.id)).toEqual([seed.id])
      const event = findEvent(store, cluster!.key, 'openai')!
      const watch = startWatch(store, { itemId: seed.id, topicId: 'ai', event, watch: { mode: 'progress' } })
      expect(watch.ok).toBe(true)
      const now = Date.now() + 60_000
      const right = { ...release('Atlas', 2, now), title: subject + ' 发布 Atlas v2' }
      const wrong = { ...right, id: 'unrelated', title: 'OpenAI 发布 Atlas v3', url: 'https://example.org/unrelated' }
      store.items.upsertMany([right, wrong])
      const [result] = refreshStories(store, { topicId: 'ai', itemIds: [right.id, wrong.id], now })
      expect(result!.updates).toMatchObject([{ evidence: { itemId: right.id } }])
    } finally {
      store.close()
    }
  })

  it('迁移只采用原绑定成员，不能凭已拆出的旧锚点或普通历史材料扩大范围', () => {
    const db = new Database(':memory:')
    try {
      for (const step of MIGRATIONS.filter((m) => m.version <= 24)) db.exec(step.up)
      db.pragma('user_version = 24')
      db.exec(`
        INSERT INTO manual_events(id, entity_id, title, event, item_ids_json, created_at, updated_at, event_key)
          VALUES ('e','orbit','Orbit','product','["Atlas1"]',1,2,'e');
        INSERT INTO stories(id, title, query, aliases_json, topic_id, item_id, status, created_at, updated_at, event_key, watch_json)
          VALUES ('old','Orbit','Orbit','[]','ai','Beacon1','paused',1,2,'e','{"mode":"progress"}');
        INSERT INTO sources(id,name,kind,tier,bucket_hint,created_at,updated_at)
          VALUES ('s','公告','rss',1,'product',1,1);
        INSERT INTO items(id,title,summary,source_id,url,bucket,score,formula_version,fetched_at)
          VALUES ('Glint1','Orbit 发布 Glint','','s','https://example.org/g','product',1,1,1);
        INSERT INTO story_items(story_id,item_id,added_at) VALUES ('old','Glint1',3);
      `)
      migrate(db)
      expect(db.prepare('SELECT members_json, status FROM stories').get())
        .toEqual({ members_json: '[{"itemId":"Atlas1","sourceIds":[]}]', status: 'paused' })
      expect(db.prepare('SELECT item_id FROM story_items').pluck().all()).toEqual(['Glint1'])
    } finally {
      db.close()
    }
  })

  it('同一自动事件在新主题按当前预览跟踪，既有主题不被新报道扩张', () => {
    const { store, storyId, secondId, preview, targets } = twoTopics()
    try {
      expect(targets(storyId)).toEqual(['Atlas1'])
      expect(targets(secondId)).toEqual(['Atlas1', 'Beacon2'])
      expect(preview()).toContainEqual(expect.objectContaining({ id: 'ai', covered: 1, total: 1 }))
      const now = Date.now() + 60_000
      const next = { ...release('Beacon', 3, now), sourceId: 'b' }
      store.items.upsertMany([next])
      const batch = { now, itemIds: [next.id], sourceStats: [{ sourceId: 'b', name: '开发日志', ok: true }] }
      expect(refreshStories(store, { ...batch, topicId: 'dev' })[0]!.updates)
        .toMatchObject([{ evidence: { itemId: 'Beacon3' }, previous: 'Orbit 发布 Beacon v2' }])
      store.topics.setSources('ai', ['s', 'b'])
      expect(refreshStories(store, { ...batch, topicId: 'ai' })[0]!.added).toEqual([])
      refreshStories(store, { topicId: 'dev', now: now + 1, itemIds: [],
        sourceStats: [{ sourceId: 's', name: '官方公告', ok: true }] })
      expect(store.stories.get(secondId)?.coverageWarning).toContain('开发日志')
    } finally {
      store.close()
    }
  })

  it('手动合并后撤销恢复各订阅自己的范围，之后拆分仍同步所有订阅', () => {
    const { store, storyId, secondId, event, targets, merge } = twoTopics()
    try {
      expect(merge().ok).toBe(true)
      for (const id of [storyId, secondId]) expect(targets(id)).toEqual(['Atlas1', 'Beacon1', 'Beacon2'])
      expect(undoMerge(store, 'orbit', mergeHistory(store)[0]!.id).ok).toBe(true)
      expect(targets(storyId)).toEqual(['Atlas1'])
      expect(targets(secondId)).toEqual(['Atlas1', 'Beacon2'])
      expect(splitEvent(store, 'orbit', event, ['Atlas1']).ok).toBe(true)
      for (const id of [storyId, secondId]) expect(targets(id)).toEqual(['Beacon2'])
    } finally {
      store.close()
    }
  })

  it('结束期间只同步显式成员，继续时才为合并成员补齐基线，历史与原有证据不变', () => {
    const { store, storyId, merge, refresh } = setup(4 * DAY)
    try {
      const original = store.stories.evidence(storyId)
      setStoryStatus(store, storyId, 'archived')
      expect(merge().ok).toBe(true)
      expect(store.stories.evidence(storyId)).toEqual(original)
      expect(setStoryStatus(store, storyId, 'active')?.status).toBe('active')
      expect(store.stories.evidence(storyId)).toEqual(expect.arrayContaining(original))
      expect(store.stories.itemIds(storyId).sort()).toEqual(['Atlas1', 'Beacon1'])
      expect(refresh(2).map((u) => u.evidence.itemId).sort()).toEqual(['Atlas2', 'Beacon2'])
      const history = store.stories.updates(storyId)
      setStoryStatus(store, storyId, 'archived')
      expect(undoMerge(store, 'orbit', mergeHistory(store)[0]!.id).ok).toBe(true)
      setStoryStatus(store, storyId, 'active')
      expect(refresh(3)).toMatchObject([{ evidence: { itemId: 'Atlas3' } }])
      expect(store.stories.updates(storyId).slice(1)).toEqual(history)
    } finally {
      store.close()
    }
  })

  it('结束期间编辑自动事件判断不扩大目标，手动拆分后继续仅提醒保留的产品', () => {
    const { store, storyId, event, index, refresh } = setup()
    try {
      setStoryStatus(store, storyId, 'archived')
      index([release('Glint', 1, Date.now())])
      expect(saveEventNote(store, { eventKey: event.key, entityId: 'orbit', note: '再确认' }).ok).toBe(true)
      setStoryStatus(store, storyId, 'active')
      expect(store.stories.itemIds(storyId).sort()).toEqual(['Atlas1', 'Beacon1'])
      setStoryStatus(store, storyId, 'archived')
      expect(splitEvent(store, 'orbit', findEvent(store, event.key)!, ['Beacon1', 'Glint1']).ok).toBe(true)
      setStoryStatus(store, storyId, 'active')
      expect(refresh(2)).toMatchObject([{ evidence: { itemId: 'Atlas2' } }])
    } finally {
      store.close()
    }
  })

  it('恢复时若合并成员基线写入失败，订阅保留结束状态', () => {
    const { store, storyId, merge } = setup(4 * DAY)
    try {
      setStoryStatus(store, storyId, 'archived')
      expect(merge().ok).toBe(true)
      vi.spyOn(store.stories, 'addItems').mockImplementation(() => { throw new Error('写入失败') })
      expect(() => setStoryStatus(store, storyId, 'active')).toThrow('写入失败')
      expect(store.stories.get(storyId)?.status).toBe('archived')
      expect(store.stories.itemIds(storyId)).toEqual(['Atlas1'])
    } finally {
      store.close()
    }
  })

  it('手动编辑只为新增成员确认来源，撤销与拆分去掉该成员独有的来源', () => {
    const { store, storyId, event, merge } = setup(4 * DAY)
    try {
      store.sources.upsert({ ...store.sources.get('s')!, id: 'b', name: '开发日志' })
      store.items.upsertMany(['Atlas1', 'Beacon1'].map((id) => ({ ...store.items.get(id)!, sourceId: 'b' })))
      const preview = () => watchTopics(store, { event, topicId: 'ai', itemId: 'Atlas1' }).topics[0]
      let now = Date.now()
      const check = () => refreshStories(store, { topicId: 'ai', itemIds: [], now: ++now,
        sourceStats: [{ sourceId: 's', name: '官方公告', ok: true }] })[0]!.story.coverageWarning
      expect(merge().ok).toBe(true)
      expect(preview()).toMatchObject({ covered: 1, total: 2 })
      expect(check()).toContain('开发日志')
      expect(undoMerge(store, 'orbit', mergeHistory(store)[0]!.id).ok).toBe(true)
      expect(preview()).toMatchObject({ covered: 1, total: 1 })
      expect(check()).toBe('')
      setStoryStatus(store, storyId, 'archived')
      expect(merge().ok).toBe(true)
      setStoryStatus(store, storyId, 'active')
      expect(check()).toContain('开发日志')
      expect(splitEvent(store, 'orbit', findEvent(store, event.key)!, ['Beacon1']).ok).toBe(true)
      expect(preview()).toMatchObject({ covered: 1, total: 1 })
      expect(check()).toBe('')
    } finally {
      store.close()
    }
  })

  it('恢复已失去事件绑定的旧订阅时同步其可确认的基线', () => {
    const { store, storyId, event, refresh } = setup()
    try {
      const old = store.stories.get(storyId)!
      store.stories.remove(storyId)
      store.stories.create({ ...old, members: [] })
      store.manualEvents.remove(event.key)
      restoreEventBindings(store)
      expect(store.stories.itemIds(storyId).sort()).toEqual(['Atlas1', 'Beacon1'])
      expect(refresh(2).map((u) => u.evidence.itemId).sort()).toEqual(['Atlas2', 'Beacon2'])
    } finally {
      store.close()
    }
  })

  it('撤销合并只恢复目标范围，不能把跟踪时间回拨到最初绑定时', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 18))
    const { store, storyId, merge } = setup(4 * DAY)
    try {
      clock.mockReturnValue(Date.UTC(2026, 11, 19))
      expect(merge().ok).toBe(true)
      const mergedAt = store.stories.get(storyId)!.updatedAt
      clock.mockReturnValue(Date.UTC(2026, 11, 20))
      expect(undoMerge(store, 'orbit', mergeHistory(store)[0]!.id).ok).toBe(true)
      expect(store.stories.get(storyId)!.updatedAt).toBeGreaterThanOrEqual(mergedAt)
    } finally {
      clock.mockRestore()
      store.close()
    }
  })

  it('新条目跟踪不持久化抽取的搜索词，升级前的关键词也不能替代厂商身份', () => {
    const { store } = setup()
    try {
      const item = { ...release('Orbit', 1, 1), title: 'Orbit 计划上线，支持单点登录' }
      store.items.upsertMany([item])
      const result = startWatch(store, { topicId: 'ai', itemId: item.id, watch: { mode: 'progress' } })
      const story = store.stories.get(result.storyId!)!
      expect(story.aliases).toEqual([])
      const old = { ...story, aliases: ['支持单点登录'] }
      expect(storyTargets(store, old)[0]?.aliases).toEqual([])
      expect(storyTargets(store, { ...old, watch: undefined })[0]?.aliases).toEqual(old.aliases)
    } finally {
      store.close()
    }
  })

  it('拆出原首篇后只提醒保留的产品，自动聚类的新报道不能成为自己的匹配依据', () => {
    const { store, event, refresh } = setup()
    expect(splitEvent(store, 'orbit', event, ['Atlas1']).ok).toBe(true)
    expect(refresh(2)).toMatchObject([{ evidence: { itemId: 'Beacon2' }, previous: 'Orbit 发布 Beacon v1' }])
  })

  it('拆分后保存判断，新增的同厂商报道不能把拆出的产品带回跟踪', () => {
    const { store, event, refresh } = setup()
    expect(splitEvent(store, 'orbit', event, ['Atlas1']).ok).toBe(true)
    expect(refresh(2)).toMatchObject([{ evidence: { itemId: 'Beacon2' } }])
    expect(saveEventNote(store, { eventKey: event.key, entityId: 'orbit', note: '继续跟进 Beacon' }).ok).toBe(true)
    expect(refresh(3)).toMatchObject([{ evidence: { itemId: 'Beacon3' }, previous: 'Orbit 发布 Beacon v2' }])
  })

  it('多个事件成员都报道同一产品时，同批转载只产生一次变化', () => {
    const { store, event, index } = setup()
    const first = release('Atlas', 1, Date.now())
    index([{ ...first, title: 'Orbit 正式发布 Atlas v1', id: 'other', url: 'https://example.org/other' }])
    const current = findEvent(store, event.key, 'orbit')!
    expect(splitEvent(store, 'orbit', current, ['Beacon1']).ok).toBe(true)
    const now = Date.now() + 60_000
    const next = release('Atlas', 2, now)
    index([next, { ...next, id: 'copy', url: 'https://example.org/copy' }])
    const result = refreshStories(store, { topicId: 'ai', itemIds: [next.id, 'copy'], now })
    expect(result[0]!.updates).toMatchObject([{ evidence: { title: next.title } }])
  })

  it('成员在原址改为另一个产品，不能覆盖下一轮匹配依据', () => {
    const { store, event, refresh } = setup()
    expect(splitEvent(store, 'orbit', event, ['Atlas1']).ok).toBe(true)
    const now = Date.now() + 60_000
    const edited = { ...store.items.get('Beacon1')!, title: 'Orbit 发布 Atlas v2', fetchedAt: now }
    store.items.upsertMany([edited])
    expect(refreshStories(store, { topicId: 'ai', itemIds: [edited.id], now })[0]!.updates).toEqual([])
    expect(refresh(3)).toMatchObject([{ evidence: { itemId: 'Beacon3' }, previous: 'Orbit 发布 Beacon v1' }])
  })

  it('使用实体当前的别名，拆出的产品不能再作为主体的别名', () => {
    const { store, event, storyId } = setup()
    store.entities.upsert({ ...store.entities.get('orbit')!, aliases: ['Orbit', '轨道科技'] })
    expect(splitEvent(store, 'orbit', event, ['Atlas1']).ok).toBe(true)
    const targets = storyTargets(store, store.stories.get(storyId)!)
    expect(targets[0]!.aliases).toContain('轨道科技')
    expect(targets[0]!.aliases).not.toContain('Atlas')
    const now = Date.now() + 60_000
    store.items.upsertMany([
      { ...release('Atlas', 2, now), title: 'Atlas 发布 Beacon v2' },
      { ...release('Beacon', 2, now), title: '轨道科技 发布 Beacon v2' }
    ])
    const result = refreshStories(store, { topicId: 'ai', itemIds: ['Atlas2', 'Beacon2'], now })
    expect(result[0]!.updates).toMatchObject([{ evidence: { itemId: 'Beacon2' } }])
  })

  it('实体仅在摘要出现时，不能把标题里的同前缀公司当作别名', () => {
    const { store, index, merge } = setup()
    index([{ ...release('Glint', 1, Date.now()), title: 'OrbitX 发布 Glint v1', summary: '与 Orbit 的产品对比' }])
    expect(merge().ok).toBe(true)
    const now = Date.now() + 60_000
    const wrong = release('Glint', 2, now)
    const right = { ...wrong, id: 'right', url: 'https://example.org/right', title: 'OrbitX 发布 Glint v2' }
    store.items.upsertMany([wrong, right])
    const result = refreshStories(store, { topicId: 'ai', itemIds: [wrong.id, right.id], now })
    expect(result[0]!.updates).toMatchObject([{ evidence: { itemId: right.id } }])
  })

  it('合并后同时跟踪两个产品，撤销后恢复原范围并保留合并期间的历史提醒', () => {
    const { store, event, refresh, merge, storyId } = setup(4 * DAY)
    expect(merge()).toMatchObject({ ok: true, key: event.key })
    expect(refresh(2).map((u) => u.evidence.itemId).sort()).toEqual(['Atlas2', 'Beacon2'])
    const history = store.stories.updates(storyId)
    expect(undoMerge(store, 'orbit', mergeHistory(store)[0]!.id).ok).toBe(true)
    expect(refresh(3)).toMatchObject([{ evidence: { itemId: 'Atlas3' }, previous: 'Orbit 发布 Atlas v2' }])
    expect(store.stories.updates(storyId).slice(1)).toEqual(history)
    expect(saveEventNote(store, { eventKey: event.key, entityId: 'orbit', note: '只跟进 Atlas' }).ok).toBe(true)
    expect(refresh(4)).toMatchObject([{ evidence: { itemId: 'Atlas4' }, previous: 'Orbit 发布 Atlas v3' }])
  })

  it('合并时已存在的报道作为比较基线，转载不提醒', () => {
    const { store, merge, storyId } = setup(4 * DAY)
    const original = store.stories.evidence(storyId)
    expect(merge().ok).toBe(true)
    expect(store.stories.evidence(storyId)).toEqual(expect.arrayContaining(original))
    const now = Date.now() + 60_000
    const copy = { ...release('Beacon', 1, now), id: 'copy', url: 'https://example.org/copy' }
    store.items.upsertMany([copy])
    const result = refreshStories(store, { topicId: 'ai', itemIds: [copy.id], now })
    expect(result[0]!.added.map((item) => item.id)).toEqual(['copy'])
    expect(result[0]!.updates).toEqual([])
  })

  it('合并后首次采集即遇到原址更新，对照合并时的版本提醒', () => {
    const { store, merge, storyId } = setup(4 * DAY)
    expect(merge().ok).toBe(true)
    const now = Date.now() + 60_000
    const update = { ...store.items.get('Beacon1')!, title: 'Orbit 发布 Beacon v2', fetchedAt: now }
    store.items.upsertMany([update])
    expect(store.stories.evidence(storyId)).toContainEqual(expect.objectContaining({
      itemId: 'Beacon1', title: 'Orbit 发布 Beacon v1'
    }))
    const result = refreshStories(store, { topicId: 'ai', itemIds: [update.id], now })
    expect(result[0]!.updates).toMatchObject([{
      previous: 'Orbit 发布 Beacon v1', evidence: { title: 'Orbit 发布 Beacon v2' }
    }])
  })

  it('拆分保留新加入的成员时，同步建立它的基线', () => {
    const { store, event, index, refresh, storyId } = setup()
    index([release('Glint', 1, Date.now())])
    const current = findEvent(store, event.key, 'orbit')!
    expect(splitEvent(store, 'orbit', current, ['Atlas1', 'Beacon1']).ok).toBe(true)
    expect(store.stories.itemIds(storyId)).toContain('Glint1')
    expect(refresh(2)).toMatchObject([{ evidence: { itemId: 'Glint2' } }])
  })

  it('旧关键词跟踪升级时，以拆分后保留的成员为基线，不改写旧证据', () => {
    const { store, event, index, refresh, storyId } = setup()
    const story = store.stories.get(storyId)!
    store.stories.remove(storyId)
    store.stories.create({ ...story, watch: undefined })
    store.stories.addItems(storyId, ['Atlas1', 'Beacon1'], story.createdAt)
    const original = store.stories.evidence(storyId)
    index([release('Glint', 1, Date.now())])
    const current = findEvent(store, event.key, 'orbit')!
    expect(splitEvent(store, 'orbit', current, ['Atlas1', 'Beacon1']).ok).toBe(true)
    expect(store.stories.evidence(storyId)).toEqual(original)
    expect(configureWatch(store, storyId, { mode: 'progress' }).ok).toBe(true)
    expect(store.stories.evidence(storyId)).toEqual(expect.arrayContaining(original))
    expect(refresh(2)).toMatchObject([{ evidence: { itemId: 'Glint2' }, previous: 'Orbit 发布 Glint v1' }])
  })

  it('建立新基线失败时，合并和撤销记录一起回滚', () => {
    const { store, merge, storyId } = setup(4 * DAY)
    vi.spyOn(store.stories, 'addItems').mockImplementation(() => { throw new Error('写入失败') })
    expect(merge).toThrow('写入失败')
    expect(mergeHistory(store)).toEqual([])
    expect(entityEvents(store, 'orbit')).toHaveLength(2)
    expect(store.stories.itemIds(storyId)).toEqual(['Atlas1'])
  })
})
