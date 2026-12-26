import { describe, it, expect, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LATEST_VERSION, MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import { threadBriefStale } from '../src/main/chat'
import { bootstrapEntities } from '../src/app/entities'
import { entityEvents, restoreEventBindings } from '../src/app/event-identity'
import * as events from '../src/app/entity-events'

vi.mock('electron', () => ({}))

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-domains-'))
  dirs.push(dir)
  return join(dir, 'meerkat.db')
}

/** 造一个 v3 的旧库：两条主题、一条归属、一份简报 */
function makeV3(file: string): void {
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  for (const m of MIGRATIONS.filter((x) => x.version <= 3)) {
    db.exec(m.up)
    db.pragma(`user_version = ${m.version}`)
  }
  const now = Date.now()
  db.prepare(
    `INSERT INTO topics (id,name,enabled,hour,minute,created_at,updated_at)
     VALUES ('chip','芯片与算力',1,8,30,?,?)`
  ).run(now, now)
  db.prepare(
    `INSERT INTO sources (id,name,kind,tier,bucket_hint,created_at,updated_at)
     VALUES ('s1','S1','rss',1,'product',?,?)`
  ).run(now, now)
  db.prepare(`INSERT INTO topic_sources (topic_id, source_id) VALUES ('chip','s1')`).run()
  db.prepare(
    `INSERT INTO briefs (id,date,topic_id,markdown,model,created_at)
     VALUES ('2026-11-01-chip','2026-11-01','chip','- **甲** [A](https://example.com/a)','m',?)`
  ).run(now)
  db.close()
}

function makeV19(file: string) {
  makeV3(file)
  const old = new Database(file)
  for (const m of MIGRATIONS.filter((m) => m.version > 3 && m.version <= 19)) {
    old.exec(m.up)
    old.pragma(`user_version = ${m.version}`)
  }
  return old
}

it('旧简报对话迁移后没有伪造修订，仍按时间判断过期', () => {
  const file = tempDb()
  const old = makeV19(file)
  old.exec(`
    UPDATE briefs SET created_at = 10;
    INSERT INTO chat_threads (id,topic_id,title,model,scope,brief_date,created_at,updated_at)
      VALUES ('old','chip','简报问答','model','brief','2026-11-01',11,11);
  `)
  old.close()
  const store = createStore(file)
  try {
    const thread = store.chat.get('old')!
    expect(thread.briefRevision).toBeUndefined()
    expect(threadBriefStale(store, thread)).toBe(false)
    store.briefs.save({ ...store.briefs.latest('chip')!, createdAt: 12 })
    expect(threadBriefStale(store, thread)).toBe(true)
  } finally {
    store.close()
  }
})

it('v19 判断和评论升级后绑定同一事件，重启和补录仍可找回', () => {
  const file = tempDb()
  const old = makeV19(file)
  const key = 'acme:product:2026-12-18:acme'
  old.exec(`
    INSERT INTO entities VALUES ('acme','Acme','company','["Acme"]',1,1);
    INSERT INTO items (id,source_id,title,url,bucket,score,formula_version,fetched_at)
      VALUES ('article','s1','Acme launches Orbit','https://example.com/1','product',1,1,${Date.UTC(2026, 11, 18)});
    INSERT INTO event_notes (event_key,note,created_at,updated_at) VALUES ('${key}','旧判断',1,1);
    INSERT INTO chat_threads (id,topic_id,title,model,scope,item_id,event_key,created_at,updated_at)
      VALUES ('thread','chip','旧评论','model','event','article','${key}',1,1);
  `)
  old.close()
  for (let run = 0; run < 2; run++) {
    const s = createStore(file)
    bootstrapEntities(s)
    restoreEventBindings(s)
    if (run === 0) {
      s.items.upsertMany([{ ...s.items.get('article')!, id: 'earlier', url: 'https://example.com/2', fetchedAt: Date.UTC(2026, 11, 17) }])
      s.entities.link('acme', ['earlier'])
    }
    expect(s.manualEvents.list('acme')).toHaveLength(1)
    const [cluster] = entityEvents(s, 'acme')
    expect(cluster!.key).toBe(key)
    expect(cluster!.items).toHaveLength(2)
    expect(s.chat.findByEvent('chip', cluster!.key)?.id).toBe('thread')
    expect(s.eventNotes.get(cluster!.key)?.note).toBe('旧判断')
    s.close()
  }
})

it('恢复旧判断按日期批量取件，重启跳过未变化的失败记录，补录旧报道后重试', () => {
  const file = tempDb()
  makeV19(file).close()
  const key = 'acme:product:2026-12-18:orbit'
  const day = Date.UTC(2026, 11, 18)
  const article = {
    id: 'recent', title: 'Summer launches', sourceId: 's1', url: 'https://example.com/recent', summary: '',
    bucket: 'product' as const, score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: day
  }
  const s = createStore(file)
  s.entities.upsert({ id: 'acme', name: 'Acme', aliases: ['Acme'], kind: 'company', createdAt: 1, updatedAt: 1 })
  const rows = Array.from({ length: 1200 }, (_, i) => ({
    ...article, id: 'other-' + i, url: 'https://example.com/' + i, fetchedAt: day + (i + 5) * 86_400_000
  }))
  s.items.upsertMany([article, ...rows])
  s.entities.link('acme', [article.id, ...rows.map((row) => row.id)])
  s.eventNotes.upsert({ eventKey: key, note: '旧判断', createdAt: 1, updatedAt: 1 })
  s.close()

  const cluster = vi.spyOn(events, 'buildEntityEventClusters')
  try {
    for (let run = 0; run < 3; run++) {
      const store = createStore(file)
      try {
        if (run === 2) {
          store.items.upsertMany([{ ...article, id: 'old', url: 'https://example.com/old', title: 'Orbit launches' }])
          store.entities.link('acme', ['old'])
        }
        const get = vi.spyOn(store.items, 'get')
        cluster.mockClear()
        restoreEventBindings(store)
        expect(get).not.toHaveBeenCalled()
        if (run === 1) expect(cluster).not.toHaveBeenCalled()
        else expect(cluster.mock.calls[0]![1].length).toBeLessThanOrEqual(2)
        if (run < 2) expect(store.manualEvents.unboundKeys()).toEqual([key])
        else expect(store.manualEvents.byKey(key)?.itemIds).toEqual(['old'])
      } finally {
        store.close()
      }
    }
  } finally {
    cluster.mockRestore()
  }
})

it('恢复窗口跨日但没有匹配报道时，重启不重复分类，改标题后能恢复', () => {
  const s = createMemoryStore()
  const classify = vi.spyOn(events, 'classifyEntityEvent')
  try {
    const at = Date.UTC(2026, 11, 18)
    const key = 'acme:product:2026-12-18:orbit'
    s.sources.upsert({ id: 's', name: '来源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    s.entities.upsert({ id: 'acme', name: 'Acme', aliases: ['Acme'], kind: 'company', createdAt: 1, updatedAt: 1 })
    const article = { id: 'a', sourceId: 's', title: 'Summer launches', url: 'https://example.org/a',
      summary: 'Acme', bucket: 'product' as const, score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: at }
    s.items.upsertMany([article, { ...article, id: 'b', url: 'https://example.org/b', fetchedAt: at + 86_400_000 }])
    expect(s.entities.itemIds('acme')).toEqual(['b', 'a'])
    s.eventNotes.upsert({ eventKey: key, note: '旧判断', createdAt: 1, updatedAt: 1 })
    restoreEventBindings(s)
    expect(s.manualEvents.byKey(key)).toBeUndefined()
    classify.mockClear()
    restoreEventBindings(s)
    expect(classify).not.toHaveBeenCalled()
    s.items.upsertMany([{ ...article, title: 'Orbit launches' }])
    restoreEventBindings(s)
    expect(s.manualEvents.byKey(key)?.itemIds).toEqual(['a'])
  } finally {
    classify.mockRestore()
    s.close()
  }
})

it('旧键恢复保留日期窗口外较新报道的聚类影响，不能把中间报道错绑到旧判断', () => {
  const s = createMemoryStore()
  try {
    s.sources.upsert({ id: 's', name: '来源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    s.entities.upsert({ id: 'acme', name: 'Acme', aliases: ['Acme'], kind: 'company', createdAt: 1, updatedAt: 1 })
    const rows = [
      { id: 'a', title: 'Orbit launches', fetchedAt: Date.UTC(2026, 11, 18) },
      { id: 'b', title: 'Orbit Saturn launches', fetchedAt: Date.UTC(2026, 11, 21) },
      { id: 'c', title: 'Saturn launches', fetchedAt: Date.UTC(2026, 11, 22) }
    ].map((item) => ({ ...item, sourceId: 's', url: 'https://example.com/' + item.id, summary: '',
      bucket: 'product' as const, score: 1, formulaVersion: 1, alsoIn: [] }))
    s.items.upsertMany(rows)
    s.entities.link('acme', rows.map((item) => item.id))
    const key = 'acme:product:2026-12-18:orbit'
    expect(entityEvents(s, 'acme').find((c) => c.key === key)?.items.map((i) => i.id)).toEqual(['a'])
    s.eventNotes.upsert({ eventKey: key, note: '仅关于旧发布', createdAt: 1, updatedAt: 1 })
    restoreEventBindings(s)
    expect(s.manualEvents.byKey(key)?.itemIds).toEqual(['a'])
  } finally {
    s.close()
  }
})

it('恢复旧手动键保留原有成员，失去对应报道的回退键不触发全实体扫描', () => {
  const s = createMemoryStore()
  try {
    s.entities.upsert({ id: 'acme', name: 'Acme', aliases: ['Acme'], kind: 'company', createdAt: 1, updatedAt: 1 })
    const row = { id: 'me-old', entityId: 'acme', title: '旧整理', event: 'product', itemIds: ['a', 'b'], createdAt: 1, updatedAt: 1 }
    s.manualEvents.upsert(row)
    const key = 'acme:product:item:missing'
    for (const eventKey of ['manual:me-old', key]) {
      s.eventNotes.upsert({ eventKey, note: '旧判断', createdAt: 1, updatedAt: 1 })
    }
    const timeline = vi.spyOn(s.entities, 'timeline')
    restoreEventBindings(s)
    expect(s.manualEvents.byKey('manual:me-old')).toMatchObject(row)
    expect(s.manualEvents.unboundKeys()).toEqual([key])
    expect(timeline.mock.calls.every(([, query]) => query.limit === 0 || query.windows?.length)).toBe(true)
  } finally {
    s.close()
  }
})

it('v19 升级并重启后保留旧评分，重复抓取旧素材不伪造内容更新时间', () => {
  const file = tempDb()
  const old = makeV19(file)
  old.exec(`
    INSERT INTO items (id, source_id, title, url, bucket, score, formula_version, fetched_at)
      VALUES ('old', 's1', '历史文章', 'https://example.com/a', 'product', 1, 1, 100);
    INSERT INTO prompt_evaluations (id, topic_id, profile_id, profile_name, profile_version, rating, metrics_json, created_at)
      VALUES ('prev', 'chip', 'p1', '芯片', 2, 4, '{"cited":2}', 200);
  `)
  old.close()

  const upgraded = createStore(file)
  const item = upgraded.items.get('old')!
  upgraded.items.upsertMany([{ ...item, fetchedAt: 300 }])
  expect(upgraded.items.trackingCandidates(['old'])[0]?.changedAt).toBe(100)
  upgraded.items.upsertMany([{ ...item, fetchedAt: 400, summary: '补充报道' }])
  upgraded.close()

  const reopened = createStore(file)
  expect(reopened.schemaVersion()).toBe(LATEST_VERSION)
  expect(reopened.items.trackingCandidates(['old'])[0]?.changedAt).toBe(400)
  const [rating] = reopened.prompts.evaluations('chip')
  expect(rating).toMatchObject({ rating: 4, profileVersion: 2, metrics: { cited: 2 } })
  expect(rating?.trial).toBeUndefined()
  reopened.close()
})

describe('schema v4：领域迁移', () => {
  it('旧库升级后主题、源归属、简报都还在，并落到默认领域', () => {
    const file = tempDb()
    makeV3(file)
    const s = createStore(file)

    expect(s.domains.list().map((d) => d.id)).toEqual(['ai'])
    expect(s.domains.get('ai')?.name).toBe('AI')

    const topics = s.topics.list()
    expect(topics.map((t) => t.id).sort()).toEqual(['ai', 'chip'])
    expect(topics.every((t) => t.domainId === 'ai')).toBe(true)

    expect(s.topics.sourceIds('chip')).toEqual(['s1'])
    expect(s.briefs.latest('chip')?.markdown).toContain('甲')
    expect(s.schemaVersion()).toBe(LATEST_VERSION)
    s.close()
  })

  it('全新库也有默认领域与默认主题', () => {
    const s = createMemoryStore()
    expect(s.domains.list().map((d) => d.id)).toEqual(['ai'])
    expect(s.topics.list()[0]?.domainId).toBe('ai')
  })
})

describe('领域仓储', () => {
  it('新增、改名、删除', () => {
    const s = createMemoryStore()
    s.domains.upsert({ id: 'robot', name: '机器人', createdAt: 1 })
    expect(s.domains.list().map((d) => d.id).sort()).toEqual(['ai', 'robot'])

    s.domains.upsert({ id: 'robot', name: '具身智能', createdAt: 1 })
    expect(s.domains.get('robot')?.name).toBe('具身智能')

    s.domains.remove('robot')
    expect(s.domains.get('robot')).toBeUndefined()
  })

  it('主题按领域归属，可以移动到别的领域', () => {
    const s = createMemoryStore()
    s.domains.upsert({ id: 'robot', name: '机器人', createdAt: 1 })
    const now = Date.now()
    s.topics.upsert({
      id: 'humanoid',
      name: '人形机器人',
      domainId: 'robot',
      enabled: true,
      hour: 8,
      minute: 30,
      createdAt: now,
      updatedAt: now
    })
    expect(s.topics.get('humanoid')?.domainId).toBe('robot')

    s.topics.upsert({ ...s.topics.get('humanoid')!, domainId: 'ai', updatedAt: now + 1 })
    expect(s.topics.get('humanoid')?.domainId).toBe('ai')
  })
})
