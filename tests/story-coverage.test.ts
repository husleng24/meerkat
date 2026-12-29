import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished } from 'vitest'
import { createStore } from '../src/adapters/store-sqlite/store'
import { MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { migrate } from '../src/adapters/store-sqlite/db'
import { reportVersionKey } from '../src/core/pipeline/change'
import { watchTopics } from '../src/app/story-coverage'
import { createStoryFromItem, startWatch, refreshStories } from '../src/app/story-tracking'
import { runCollect, COLLECT_DEFAULTS } from '../src/app/run-collect'
import type { Item, StoryWatch } from '../src/core/domain/types'

const start = Date.UTC(2026, 11, 1)
const title = 'Orbit 3.8 自托管 SAML 登录公告'
const watch: StoryWatch = { mode: 'progress' }
let store: ReturnType<typeof createStore>
function report(sourceId: string, summary: string, time = start): Item {
  return { sourceId, summary, id: 'same', title, url: 'https://example.org/a', fetchedAt: time,
    bucket: 'product', score: 1, formulaVersion: 1, alsoIn: [] }
}
function setup(file = ':memory:') {
  store = createStore(file)
  for (const id of ['a', 'b']) {
    store.sources.upsert({ id, name: '同名公告', enabled: true, tier: 1, bucketHint: 'product', kind: 'rss', failStreak: 0 })
    store.topics.upsert({ ...store.topics.get('ai')!, id, name: '主题' + id })
    store.topics.setSources(id, [id])
  }
  store.items.upsertMany([report('a', '开放测试')])
}
beforeEach(() => setup())
afterEach(() => store.close())

it('一键跟踪在写入时重新核对全部原始来源，覆盖减少则只返回确认范围', () => {
  store.items.upsertMany([report('b', '另一份报道')])
  const input = { topicId: 'a', itemId: 'same', watch: 'quick' } as const
  store.topics.setSources('a', ['a', 'b'])
  expect(watchTopics(store, input).topics.find(t => t.id === 'a')).toMatchObject({ covered: 2, total: 2 })
  store.topics.setSources('a', ['a'])
  expect(startWatch(store, input)).toMatchObject({
    ok: false, coverage: { topicId: 'a', topics: expect.arrayContaining([
      expect.objectContaining({ id: 'a', covered: 1, total: 2 })
    ]) }
  })
  expect(store.stories.list()).toHaveLength(0)
  expect(startWatch(store, { ...input, watch })).toMatchObject({ ok: true })
})

it('快捷开启只针对指定主题，无来源、无原始报道或唯一覆盖主题在别处时均不创建', () => {
  const input = { topicId: 'b', itemId: 'same', watch: 'quick' } as const
  expect(watchTopics(store, input).topicId).toBe('a')
  expect(startWatch(store, input)).toMatchObject({ ok: false, coverage: { topicId: 'b' } })
  expect(startWatch(store, { ...input, topicId: 'ai' })).toMatchObject({ ok: false })
  expect(startWatch(store, { ...input, topicId: 'missing' })).toMatchObject({ ok: false })
  expect(startWatch(store, { ...input, itemId: 'missing' })).toMatchObject({ ok: false })
  expect(store.stories.list()).toHaveLength(0)
})

it('全覆盖才一键创建默认进展跟踪，重复操作不恢复暂停、不重写规则或创建新记录', () => {
  const input = { topicId: 'a', itemId: 'same', watch: 'quick' } as const
  const { storyId } = startWatch(store, input)
  expect(store.stories.get(storyId!)).toMatchObject({ itemId: 'same', topicId: 'a', watch, status: 'active' })
  for (const rule of [{ mode: 'weekly' }, { mode: 'condition', condition: '正式上线' }] as const) {
    store.stories.update(storyId!, { status: 'paused', watch: rule })
    expect(startWatch(store, input)).toMatchObject({ ok: true, storyId, existing: true })
    expect(store.stories.get(storyId!)).toMatchObject({ status: 'paused', watch: rule })
  }
  expect(store.stories.list()).toHaveLength(1)
})

it('一键开启不隐式升级旧关键词提醒', () => {
  const target = { topicId: 'a', itemId: 'same' }
  const legacy = createStoryFromItem(store, target)!
  store.stories.create(legacy)
  const previous = store.stories.get(legacy.id)
  expect(startWatch(store, { ...target, watch: 'quick' })).toMatchObject({ ok: true, existing: true, storyId: legacy.id })
  expect(store.stories.get(legacy.id)).toEqual(previous)
})

it('旧库保留已删除的原来源，补齐开启时已有的同址来源，排除后来的转载', () => {
  const db = new Database(':memory:')
  try {
    db.function('report_version', { deterministic: true }, reportVersionKey)
    for (const step of MIGRATIONS.filter((m) => m.version <= 29)) db.exec(step.up)
    db.pragma('user_version = 29')
    db.exec(`
      INSERT INTO sources(id,name,kind,tier,bucket_hint,created_at,updated_at)
        VALUES ('a','官方','rss',1,'product',1,1), ('b','公告','rss',1,'product',1,1), ('c','转载','rss',1,'product',1,1);
      INSERT INTO items(id,title,summary,source_id,url,bucket,score,formula_version,fetched_at,content_updated_at)
        VALUES ('same','Orbit 开放测试','','a','x','product',1,1,20,1);
      INSERT INTO item_source_copies(item_id,source_id,reports_json)
        VALUES ('same','b','[{"fetchedAt":20,"changedAt":4}]'), ('same','c','[{"fetchedAt":20,"changedAt":18}]');
      INSERT INTO stories(id,title,query,aliases_json,topic_id,item_id,status,created_at,updated_at,watch_json)
        VALUES ('old','Orbit','Orbit','[]','ai','same','active',10,20,'{"mode":"progress"}');
      INSERT INTO story_items(story_id,item_id,added_at,origin_source_id,source_id)
        VALUES ('old','same',20,'removed','c');
      INSERT INTO manual_events(id,entity_id,title,event,item_ids_json,created_at,updated_at,event_key)
        VALUES ('merged','orbit','Orbit','product','["same"]',15,15,'key');
      INSERT INTO stories(id,title,query,aliases_json,topic_id,item_id,status,created_at,updated_at,watch_json,event_key,event_item_ids_json)
        VALUES ('ended','Orbit','Orbit','[]','ai','former','archived',2,3,'{"mode":"progress"}','key','["former"]');
    `)
    migrate(db)
    const members = (id: string) => JSON.parse(db.prepare('SELECT members_json FROM stories WHERE id=?').pluck().get(id) as string)
    expect(members('old')).toEqual([{ itemId: 'same', sourceIds: ['a', 'b', 'removed'] }])
    expect(members('ended')).toEqual([{ itemId: 'same', sourceIds: ['a', 'b'] }])
  } finally {
    db.close()
  }
})

it('重启后仍检查同一条目的全部原始来源，移除任一同名来源都提示，恢复后清除', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-coverage-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'story.db')
  store.close()
  setup(file)
  store.items.upsertMany([report('b', '已正式上线', start + 1)])
  store.topics.setSources('ai', ['a', 'b'])
  const request = { topicId: 'ai', itemId: 'same', watch }
  const preview = () => watchTopics(store, request).topics.find((t) => t.id === 'ai')
  expect(preview()).toMatchObject({ covered: 2, total: 2 })
  const { storyId } = startWatch(store, request)
  expect(store.stories.evidence(storyId!)).toMatchObject([{ sourceId: 'b' }])
  store.close()
  store = createStore(file)
  let now = Date.now()
  const check = (...ids: string[]) => {
    store.topics.setSources('ai', ids)
    const sourceStats = ids.map((sourceId) => ({ sourceId, name: store.sources.get(sourceId)!.name, ok: true }))
    refreshStories(store, { topicId: 'ai', itemIds: [], now: ++now, sourceStats })
    return store.stories.get(storyId!)!.coverageWarning
  }
  expect(check('b')).toContain('同名公告')
  expect(preview()).toMatchObject({ covered: 1, total: 2 })
  expect(check('a')).toContain('同名公告')
  store.sources.upsert({ ...store.sources.get('a')!, name: '更名公告' })
  expect(check('b')).toContain('更名公告')
  expect(check('a', 'b')).toBeUndefined()
  const verifiedAt = now
  expect(check('b')).toContain('更名公告')
  store.close()
  store = createStore(file)
  expect(store.stories.summaries()[0]).toMatchObject({
    coverageWarning: expect.stringContaining('更名公告'),
    check: { at: now, verifiedAt, covered: 1, total: 2, outcome: 'unverified' }
  })
})

it('开启后自动发现其他来源不扩大已确认的覆盖范围，其他主题仍按当前预览', () => {
  const request = { topicId: 'a', itemId: 'same', watch }
  const { storyId } = startWatch(store, request)
  store.items.upsertMany([report('b', '另一份稿件', start + 1)])
  const { topics } = watchTopics(store, request)
  expect(topics.find((t) => t.id === 'a')).toMatchObject({ covered: 1, total: 1 })
  expect(topics.find((t) => t.id === 'b')).toMatchObject({ covered: 1, total: 2 })
  refreshStories(store, { topicId: 'a', now: Date.now() + 1, itemIds: [],
    sourceStats: [{ sourceId: 'a', name: '同名公告', ok: true }] })
  expect(store.stories.get(storyId!)!.coverageWarning).toBeUndefined()
})

it('不同主题保留同一条目各自的来源和摘要，B 可直接开启并以自己的摘要为基线', () => {
  store.items.upsertMany([report('b', '已正式上线', start + 1)])
  expect(store.items.forTopicSince('a', 0)).toMatchObject([{ sourceId: 'a', summary: '开放测试' }])
  expect(store.items.forTopicSince('b', 0)).toMatchObject([{ sourceId: 'b', summary: '已正式上线' }])
  const result = startWatch(store, { itemId: 'same', topicId: 'b', watch })
  expect(result.ok).toBe(true)
  expect(store.stories.evidence(result.storyId!)).toMatchObject([{ sourceId: 'b', summary: '已正式上线' }])
  expect(store.sources.removalImpact('b')).toMatchObject({ action: 'archive', linkedItems: 1 })
})

it('同名来源不会掩盖原始来源缺失，原址改稿归本轮来源', () => {
  const { storyId } = startWatch(store, { itemId: 'same', topicId: 'a', watch })
  const now = Date.now() + 1000
  store.topics.setSources('a', ['b'])
  store.items.upsertMany([report('b', '已正式上线', now)])
  const input = { topicId: 'a', now, itemIds: ['same'], sourceStats: [{ sourceId: 'b', name: '同名公告', ok: true }] }
  const entry = refreshStories(store, input)[0]!
  expect(entry.updates).toMatchObject([{ evidence: { sourceId: 'b', summary: '已正式上线' } }])
  expect(entry.story.coverageWarning).toContain('未参与')
  refreshStories(store, { ...input, now: now + 1 })
  expect(store.stories.get(storyId!)?.coverageWarning).toContain('未参与')
})

it('相同内容仍保留所有来源归属，本轮成功但未采到文章的来源不贡献旧快照', () => {
  const a = report('a', '开放测试')
  const b = report('b', '开放测试')
  store.items.recordCollection([a, b], [a], start)
  expect(store.items.forTopicSince('b', 0)).toHaveLength(1)
  const next = report('b', '正式上线', start + 50)
  store.items.recordCollection([next], [next], start + 50)
  expect(store.items.trackingCandidates(['same'], ['a', 'b'], start + 50)).toMatchObject([
    { sourceId: 'b', summary: '正式上线', changedAt: start + 50 }
  ])
})

it('移除最先收录的来源，另一主题的报道仍可访问且不刷新内容变化时间', () => {
  store.items.upsertMany([report('b', '新内容', start + 1)])
  store.items.upsertMany([report('b', '新内容', start + 3)])
  expect(store.sources.remove('a').action).toBe('delete')
  expect(store.items.get('same')).toMatchObject({ sourceId: 'b', summary: '新内容' })
  expect(store.items.trackingCandidates(['same'])).toMatchObject([{ changedAt: start + 1 }])
})

it('停用和归档主来源后，预览中覆盖的可用来源仍是基线，条目仍可访问', () => {
  store.items.upsertMany([report('b', '另一来源的测试公告')])
  store.topics.setSources('a', ['a', 'b'])
  store.sources.upsert({ ...store.sources.get('a')!, enabled: false })
  const { storyId } = startWatch(store, { topicId: 'a', itemId: 'same', watch })
  expect(store.stories.evidence(storyId!)).toMatchObject([{ sourceId: 'b', originSourceId: 'b' }])
  expect(store.sources.remove('a').action).toBe('archive')
  expect(store.items.archivedIds(['same']).size).toBe(0)
  expect(store.sources.remove('b').action).toBe('archive')
  expect(store.items.archivedIds(['same'])).toEqual(new Set(['same']))
})

it('从既有库存首次采到另一个来源时，仅返回本轮实际收到的报道', () => {
  const next = report('b', '正式上线', start + 50)
  store.items.recordCollection([next], [next], start + 50)
  expect(store.items.trackingCandidates(['same'], ['a', 'b'], start + 50)).toMatchObject([
    { sourceId: 'b', summary: '正式上线' }
  ])
})

it('真实采集时每项来源统计均携带稳定标识，支持只查询本批摘要', async () => {
  const result = await runCollect({
    store, clock: () => start + 2, fetchSource: async ({ id }) => id === 'a'
      ? { ok: false, ms: 1, error: '超时' }
      : { ok: true, ms: 1, items: [{ title, url: 'https://example.org/a', summary: '正式发布' }] }
  }, { ...COLLECT_DEFAULTS, now: start + 1 })
  expect(result.sourceStats.map((s) => s.sourceId).sort()).toEqual(['a', 'b'])
  expect(store.items.trackingCandidates(result.itemIds, ['b'], start + 1)).toMatchObject([
    { sourceId: 'b', summary: '正式发布', changedAt: start + 2 }
  ])
})

it('当前主题未订阅原来源时阻止静默创建，显式选择有其他源的主题后可跟踪', () => {
  const input = { itemId: 'same', topicId: 'b', watch }
  expect(startWatch(store, input)).toMatchObject({ ok: false, coverage: { topicId: 'b' } })
  expect(startWatch(store, { ...input, allowUncovered: true })).toMatchObject({ ok: true })
  expect(startWatch(store, { ...input, topicId: 'ai', allowUncovered: true })).toMatchObject({ ok: false })
})
