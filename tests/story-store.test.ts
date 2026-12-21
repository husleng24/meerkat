import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { reportVersionKey } from '../src/core/pipeline/change'
import { createStore } from '../src/adapters/store-sqlite/store'
import { refreshStories } from '../src/app/story-tracking'
import type { Item, Story, StoryUpdate } from '../src/core/domain/types'

const story: Story = {
  id: 'track', topicId: 'ai', itemId: 'a', title: '持续关注 Orbit', query: 'Orbit', aliases: ['Orbit'],
  status: 'active', missCount: 0, createdAt: 1, updatedAt: 1, watch: { mode: 'condition', condition: '正式发布' }
}
const article: Item = {
  id: 'a', title: 'Orbit 开启测试', summary: '尚待发布', sourceId: 'official', url: 'https://example.org/a',
  bucket: 'product', score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: 1
}

function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-stories-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'story.db')
}

function seed(file = ':memory:') {
  const store = createStore(file)
  store.sources.upsert({
    id: 'official', name: '官方公告', kind: 'rss', tier: 1, enabled: true, failStreak: 0, bucketHint: 'product'
  })
  store.items.upsertMany([article, { ...article, id: 'b', title: 'Orbit 上线', url: 'https://example.org/b' }])
  store.stories.create(story)
  store.stories.addItems(story.id, ['a'], 1)
  return store
}

it('从 v22 升级保留旧跟踪并回填已有素材，后续原文变化不改写旧快照', () => {
  const file = tempFile()
  const old = new Database(file)
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 22)) old.exec(migration.up)
    old.pragma('user_version = 22')
    old.exec(`
      INSERT INTO sources(id,name,kind,tier,bucket_hint,created_at,updated_at)
        VALUES ('official','官方公告','rss',1,'product',1,1);
      INSERT INTO items(id,title,summary,source_id,url,bucket,score,formula_version,fetched_at)
        VALUES ('a','原始标题','初始摘要','official','https://example.org/a','product',1,1,1);
      INSERT INTO stories(id,title,query,aliases_json,topic_id,status,miss_count,created_at,updated_at)
        VALUES ('track','旧跟踪','Orbit','["Orbit"]','ai','paused',2,1,1);
      INSERT INTO story_items(story_id,item_id,added_at) VALUES ('track','a',1);
    `)
  } finally {
    old.close()
  }
  const store = createStore(file)
  try {
    store.items.upsertMany([{ ...article, fetchedAt: 10 }])
    expect(store.stories.get('track')).toMatchObject({ title: '旧跟踪', status: 'paused', missCount: 2 })
    expect(store.stories.get('track')?.watch).toBeUndefined()
    expect(store.stories.latestItem('track')).toEqual({ title: '原始标题', at: 1 })
    expect(store.stories.evidence('track')).toEqual([{
      itemId: 'a', observedAt: 1, title: '原始标题', summary: '初始摘要', sourceName: '官方公告', url: article.url,
      sourceId: 'official', originSourceId: 'official'
    }])
    expect(store.stories.updatesSince(0)).toEqual([])
  } finally {
    store.close()
  }
})

it('从 v23 升级保留已有提醒，仅为内容仍相符的快照恢复发布时间', () => {
  const file = tempFile()
  const old = new Database(file)
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 23)) old.exec(migration.up)
    old.pragma('user_version = 23')
    old.exec(`
      INSERT INTO sources(id,name,kind,tier,bucket_hint,created_at,updated_at)
        VALUES ('official','官方公告','rss',1,'product',1,1);
      INSERT INTO items(id,title,summary,source_id,url,bucket,score,formula_version,published_at,fetched_at)
        VALUES ('a','原始标题','','official','a','product',1,1,5,10),
               ('b','新标题','','official','b','product',1,1,9,10);
      INSERT INTO stories(id,title,query,aliases_json,topic_id,status,miss_count,created_at,updated_at)
        VALUES ('track','旧跟踪','Orbit','["Orbit"]','ai','active',0,1,1);
      INSERT INTO story_items(story_id,item_id,added_at,title,url,source_name)
        VALUES ('track','a',7,'原始标题','a','官方公告'), ('track','b',8,'旧标题','b','官方公告');
    `)
    old.prepare('INSERT INTO story_updates(story_id, at, item_id, detail_json) VALUES (?, ?, ?, ?)')
      .run('track', 8, 'b', JSON.stringify({ kind: 'progress', reason: '上线', previous: '测试',
        evidence: { itemId: 'b', title: '旧标题', url: 'b', sourceName: '官方公告', summary: '' } }))
  } finally {
    old.close()
  }
  const store = createStore(file)
  try {
    const snapshots = store.stories.evidence('track')
    expect(snapshots).toMatchObject([{ observedAt: 8, title: '旧标题' }, { observedAt: 7, publishedAt: 5 }])
    expect(snapshots[0]?.publishedAt).toBeUndefined()
    expect(store.stories.updatesSince(8)).toMatchObject([{ at: 8, batchId: 8, evidence: { title: '旧标题' } }])
    expect(store.stories.summaries()[0]).toMatchObject({ pendingCount: 0, pending: [], updates: [{ batchId: 8 }] })
    expect(store.stories.summaries()[0]?.latest).toMatchObject({ title: '旧标题', url: 'b', sourceName: '官方公告' })
  } finally {
    store.close()
  }
})

it('从 v24 升级区分同名来源，保留原版本的归属和观测时间', () => {
  const file = tempFile()
  const old = new Database(file)
  try {
    for (const migration of MIGRATIONS.filter((m) => m.version <= 24)) old.exec(migration.up)
    old.pragma('user_version = 24')
    old.exec(`
      INSERT INTO sources(id,name,kind,tier,bucket_hint,created_at,updated_at)
        VALUES ('official','公告','rss',1,'product',1,1), ('mirror','公告','rss',1,'product',1,1);
      INSERT INTO items(id,title,summary,source_id,url,bucket,score,formula_version,fetched_at)
        VALUES ('a','Orbit 开启测试','尚待发布','official','https://example.org/a','product',1,1,1);
      INSERT INTO stories(id,title,query,aliases_json,topic_id,status,miss_count,created_at,updated_at)
        VALUES ('track','跟踪','Orbit','["Orbit"]','ai','active',0,1,1);
      INSERT INTO story_items(story_id,item_id,added_at,title,summary,url,source_name)
        VALUES ('track','a',2,'Orbit 开启测试','镜像更新','https://example.org/a','公告');
    `)
    const mirror = { ...article, sourceId: 'mirror', summary: '镜像更新', fetchedAt: 4, changedAt: 2 }
    old.prepare("UPDATE items SET variants_json = ? WHERE id = 'a'").run(JSON.stringify([mirror]))
  } finally {
    old.close()
  }
  const store = createStore(file)
  try {
    expect(store.items.trackingCandidates(['a'])).toMatchObject([
      { sourceId: 'mirror', changedAt: 2 }, { sourceId: 'official', changedAt: 1 }
    ])
    expect(store.stories.evidence('track')).toMatchObject([{ sourceId: 'mirror', originSourceId: 'mirror' }])
  } finally {
    store.close()
  }
})

it('升级 v29 根据原文还原摘要版本，已关联的撤回保留原先推断的范围和版本', () => {
  const file = tempFile()
  const old = new Database(file)
  try {
    old.function('report_version', reportVersionKey)
    for (const migration of MIGRATIONS.filter((m) => m.version <= 29)) old.exec(migration.up)
    old.pragma('user_version = 29')
    old.exec(`
      INSERT INTO sources(id,name,kind,tier,bucket_hint,created_at,updated_at)
        VALUES ('official','公告','rss',1,'product',1,1);
      INSERT INTO items(id,title,summary,source_id,url,bucket,score,formula_version,fetched_at)
        VALUES ('a','Orbit 公告','官方撤回本公告','official','a','product',1,1,3);
      INSERT INTO stories(id,title,query,aliases_json,topic_id,status,miss_count,created_at,updated_at)
        VALUES ('track','跟踪','Orbit','[]','ai','active',0,1,1);
      INSERT INTO story_items(story_id,item_id,added_at,title,summary,url,source_name,version_key)
        VALUES ('track','a',2,'Orbit 公告','3.8 自托管正式版已支持 SAML 登录','a','公告','*');
      UPDATE stories SET coverage_warning = '同主题其他来源失败' WHERE id = 'track';
    `)
    const detail = {
      kind: 'correction', reason: '更正', previous: '发布', targetId: 'a', subject: { version: '3.8', scope: '自托管' },
      evidence: { itemId: 'a', title: 'Orbit 公告', summary: '官方撤回本公告', sourceName: '公告', url: 'a' }
    }
    old.prepare(`INSERT INTO story_updates(story_id, batch_id, at, item_id, change_key, detail_json, version_key)
                 VALUES ('track', 3, 3, 'a', 'a', ?, '3.8')`).run(JSON.stringify(detail))
  } finally {
    old.close()
  }
  const store = createStore(file)
  try {
    const read = (version: string) => store.stories.comparison('track', {
      subjects: [{ version, scope: '自托管' }], targetIds: [], reportUrls: []
    })
    const [upgraded] = store.stories.summaries()
    expect(upgraded?.coverageWarning).toBeUndefined()
    expect(upgraded?.check).toBeUndefined()
    expect(upgraded?.pendingCount).toBe(0)
    expect(read('3.8')).toMatchObject({
      known: [{ summary: '3.8 自托管正式版已支持 SAML 登录' }],
      history: [{ evidence: { summary: '官方撤回本公告' } }]
    })
    expect(read('3.9')).toEqual({ known: [], history: [] })
  } finally {
    store.close()
  }
})

it('相同地址的多个版本切换简报代表时，观测时间不变，原样重抓也不新增', () => {
  const file = tempFile()
  const store = seed(file)
  const correction = { ...article, summary: '更正公告', publishedAt: 2, fetchedAt: 3 }
  store.items.recordCollection([article, correction, correction], [article])
  store.close()
  const reopened = createStore(file)
  try {
    const repeat = { ...correction, fetchedAt: 8 }
    const ids = reopened.items.recordCollection([repeat, { ...article, fetchedAt: 8 }], [repeat])
    expect(ids).toEqual(['a'])
    const variants = reopened.items.trackingCandidates(ids)
    expect(variants).toHaveLength(2)
    expect(variants.find((i) => i.summary === correction.summary)).toMatchObject({ publishedAt: 2, changedAt: 3 })
    expect(variants.find((i) => i.summary === article.summary)?.changedAt).toBe(1)
  } finally {
    reopened.close()
  }
})

it('已保存的进展按批次去重，两个批次可以同时完成并保留原稿修订', () => {
  const store = seed()
  try {
    const evidence = store.stories.evidence('track')[0]!
    const first: StoryUpdate = {
      storyId: 'track', batchId: 2, at: 5, kind: 'progress', reason: '上线', previous: '测试', evidence
    }
    store.stories.addUpdate(first)
    store.stories.addUpdate({ ...first, batchId: 3, kind: 'correction', reason: '撤回' })
    store.stories.addUpdate({ ...first, at: 6 })
    expect(store.stories.updates('track')).toMatchObject([
      { batchId: 3, at: 5, kind: 'correction' }, { batchId: 2, at: 5, kind: 'progress' }
    ])
    expect(store.stories.updatesSince(6)).toEqual([])
  } finally {
    store.close()
  }
})

it('逐条确认按跟踪、批次和事实隔离，迟到的确认、重放和重启都不影响后来的更正', () => {
  const file = tempFile()
  const store = seed(file)
  try {
    const { stories } = store
    stories.create({ ...story, id: 'other', itemId: 'b' })
    const first: StoryUpdate = {
      storyId: 'track', batchId: 2, at: 9, kind: 'progress', reason: '上线', previous: '测试',
      evidence: stories.evidence('track')[0]!, subject: { version: '1' }, basis: stories.basis('track')
    }
    stories.addUpdate(first)
    stories.addUpdate({ ...first, kind: 'counter', subject: { version: '2' } })
    stories.addUpdate({ ...first, storyId: 'other' })
    const summary = () => stories.summaries().find((s) => s.id === 'track')!
    const { pending } = summary()
    expect(pending).toMatchObject([{ kind: 'counter' }, { kind: 'progress' }])
    expect(pending[1]).not.toHaveProperty('basis')
    stories.addUpdate({ ...first, batchId: 3, kind: 'correction', reason: '撤回' })
    expect(stories.markUpdateRead(pending[1]!)).toBe(true)
    expect(stories.markUpdateRead(pending[1]!)).toBe(false)
    stories.addUpdate(first)
    expect(summary()).toMatchObject({ pendingCount: 2, pending: [{ kind: 'correction' }, { kind: 'counter' }] })
    expect(stories.updates('track')).toHaveLength(3)
  } finally {
    store.close()
  }
  const reopened = createStore(file)
  try {
    const rows = reopened.stories.summaries()
    expect(rows.find((s) => s.id === 'track')).toMatchObject({
      pendingCount: 2, pending: [{ kind: 'correction' }, { kind: 'counter' }]
    })
    expect(rows.find((s) => s.id === 'other')?.pendingCount).toBe(1)
  } finally {
    reopened.close()
  }
})

it('只预览最新五条待看，确认后补位，切换偏好保留既有待看且周汇总不挤占名额', () => {
  const store = seed()
  try {
    const { stories } = store
    const first: StoryUpdate = {
      storyId: 'track', batchId: 1, at: 9, kind: 'condition', reason: '发布', previous: '测试',
      evidence: stories.evidence('track')[0]!, basis: stories.basis('track')
    }
    for (const batchId of [2, 6, 4, 5, 3, 1]) stories.addUpdate({ ...first, batchId })
    stories.update('track', { watch: { mode: 'weekly' } })
    stories.addUpdate({ ...first, batchId: 7, weekly: true })
    const summary = () => stories.summaries()[0]!
    const { pending, pendingCount, updates } = summary()
    expect(updates).toMatchObject([{ weekly: true }])
    expect(pendingCount).toBe(6)
    expect(pending.map((u) => u.batchId)).toEqual([6, 5, 4, 3, 2])
    expect(stories.pendingPage('track', 0)).toEqual(pending)
    expect(stories.pendingPage('track', 5)).toMatchObject([{ batchId: 1, basisStatus: 'changed' }])
    expect(stories.pendingPage('other', 5)).toEqual([])
    expect(pending[0]?.basisStatus).toBe('changed')
    expect(stories.markUpdateRead({ ...pending[0]!, batchId: 7 })).toBe(false)
    expect(stories.markUpdateRead(pending[2]!)).toBe(true)
    expect(summary().pendingCount).toBe(5)
    expect(stories.pendingPage('track', 5)).toEqual([])
    expect(summary().pending.map((u) => u.batchId)).toEqual([6, 5, 3, 2, 1])
  } finally {
    store.close()
  }
})

it('重复关联不改变时间，同 ID 改版才更新证据，直接跟踪也保护原始来源', () => {
  const store = seed()
  const { stories } = store
  try {
    expect(stories.addItems('track', ['b', 'b'], 2)).toBe(1)
    expect(stories.addItems('track', ['a'], 3)).toBe(0)
    expect(stories.latestItem('track')).toEqual({ title: 'Orbit 上线', at: 2 })
    store.items.upsertMany([{ ...article, summary: '修订说明', fetchedAt: 4 }])
    expect(stories.addItems('track', ['a'], 4)).toBe(1)
    expect(stories.latestItem('track')).toEqual({ title: article.title, at: 4 })
    expect(stories.evidence('track')).toMatchObject([{ itemId: 'a', summary: '修订说明' }, { itemId: 'b' }])
    expect(store.sources.remove('official')).toMatchObject({ action: 'archive', linkedItems: 2 })
    expect(stories.evidence('track')).toHaveLength(2)
  } finally {
    store.close()
  }
})

it('同一批有素材已失效时拒绝部分收录，并回滚同事务的更新', () => {
  const store = seed()
  try {
    expect(() => store.transaction(() => {
      store.stories.update('track', { lastMatchAt: 2, coverageWarning: '覆盖不完整' })
      store.stories.addItems('track', ['b', 'missing'], 2)
    })).toThrow()
    expect(store.stories.itemIds('track')).toEqual(['a'])
    expect(store.stories.get('track')).toEqual(story)
  } finally {
    store.close()
  }
})

it('同一素材在多个跟踪中的对比基线相互独立，较早的批次不能覆盖新基线', () => {
  const store = seed()
  const { stories } = store
  try {
    stories.create({ ...story, id: 'another' })
    stories.addItems('another', [article.id], 1)
    store.items.upsertMany([{ ...article, title: '正式发布', fetchedAt: 4 }])
    stories.addItems('track', [article.id], 4)
    expect(stories.evidence('another')[0]?.title).toBe(article.title)
    store.items.upsertMany([{ ...article, title: '后续更正', fetchedAt: 5 }])
    expect(stories.addItems('track', [article.id], 3)).toBe(0)
    expect(stories.evidence('track')[0]?.title).toBe('正式发布')
    expect(stories.addItems('another', [article.id], 5)).toBe(1)
    expect(stories.evidence('another')[0]?.title).toBe('后续更正')
  } finally {
    store.close()
  }
})

it('重启后保留被同址新版本替换的静默撤回，明确恢复后才再提醒', () => {
  const file = tempFile()
  const store = seed(file)
  const report = (at: number, summary: string, publishedAt: number, id = 'post') => ({
    ...article, id, title: 'Orbit 自托管公告', url: 'https://example.org/' + id, summary, fetchedAt: at, publishedAt
  })
  function ingest(db: ReturnType<typeof createStore>, item: Item) {
    db.items.upsertMany([item])
    return refreshStories(db, { topicId: 'ai', now: item.fetchedAt, itemIds: [item.id] })[0]!.updates
  }
  try {
    store.stories.update(story.id, { watch: { mode: 'condition', condition: '自托管正式版支持 SAML' } })
    expect(ingest(store, report(10, '3.8 已停止支持 SAML', 6))).toEqual([])
    expect(ingest(store, report(11, '3.9 已支持 SAML', 7))).toHaveLength(1)
  } finally {
    store.close()
  }
  const reopened = createStore(file)
  try {
    expect(ingest(reopened, report(12, '3.8 已支持 SAML', 5, 'late'))).toEqual([])
    expect(ingest(reopened, report(13, '3.8 恢复支持 SAML', 9))).toHaveLength(1)
    expect(reopened.stories.updates(story.id)).toHaveLength(2)
  } finally {
    reopened.close()
  }
})

it('重启后保留同一条目各版本的进展和撤回对象，按同一批次重放不会增加记录', () => {
  const file = tempFile()
  const store = seed(file)
  try {
    const [base] = store.stories.evidence(story.id)
    for (const version of ['3.8', '3.9']) {
      store.stories.addUpdate({
        storyId: story.id, batchId: 2, at: 2, targetId: 'a', kind: 'condition', previous: article.title,
        reason: '符合等待条件', subject: { version, action: 'support' },
        evidence: { ...base!, title: 'Orbit 更新', summary: version + ' 已支持 SAML' }
      })
    }
  } finally {
    store.close()
  }
  const reopened = createStore(file)
  try {
    const { stories } = reopened
    const { history } = stories.comparison(story.id, { subjects: [{}], targetIds: [], reportUrls: [article.url] })
    expect(history.map(row => row.subject?.version)).toEqual(['3.9', '3.8'])
    for (const row of history) stories.addUpdate(row)
    expect(stories.updates(story.id)).toEqual(history)
    const byVersion = stories.comparison(story.id, { subjects: [{ version: '3.8' }], targetIds: [], reportUrls: [] })
    expect(byVersion.history).toEqual([history[1]])
  } finally {
    reopened.close()
  }
})

it('跟踪偏好和覆盖缺口能独立更新，重启后保留每次进展的证据和当时的周汇总偏好', () => {
  const file = tempFile()
  const store = seed(file)
  const { stories } = store
  try {
    expect(stories.get(story.id)?.watch).toEqual(story.watch)
    stories.addItems('track', ['b'], 2)
    stories.update('track', { watch: { mode: 'weekly' }, coverageWarning: '官方来源不可用' })
    const [b, a] = stories.evidence('track')
    const update: StoryUpdate = {
      storyId: 'track', batchId: 2, at: 3, kind: 'progress', reason: '正式发布',
      previous: '先前为测试版', evidence: b!, weekly: true
    }
    stories.addUpdate(update)
    stories.addUpdate({ ...update, evidence: a!, reason: '更新' })
    stories.addUpdate({ ...update, reason: '同一批重放' })
    stories.update('track', { status: 'paused', threadId: 'thread' })
    store.items.upsertMany([{ ...article, title: '更正后的标题', fetchedAt: 4 }])
    stories.addItems('track', ['a'], 4)
  } finally {
    store.close()
  }
  const reopened = createStore(file)
  try {
    const { stories } = reopened
    expect(stories.list()[0]).toMatchObject({ watch: { mode: 'weekly' }, status: 'paused', coverageWarning: '官方来源不可用' })
    expect(stories.byThread('thread')?.id).toBe('track')
    stories.update('track', { coverageWarning: '', watch: { mode: 'progress' } })
    expect(stories.get('track')?.coverageWarning).toBeUndefined()
    expect(stories.updates('track', 1)).toMatchObject([{ weekly: true, evidence: { title: article.title } }])
    expect(stories.updatesSince(4)).toEqual([])
    expect(stories.updatesSince(3)).toMatchObject([
      { storyId: 'track', at: 3, reason: '更新', evidence: { itemId: 'a' } },
      { storyId: 'track', at: 3, reason: '正式发布', evidence: { itemId: 'b' } }
    ])
    stories.remove('track')
    expect(stories.updatesSince(0)).toEqual([])
    expect(stories.evidence('track')).toEqual([])
  } finally {
    reopened.close()
  }
})
