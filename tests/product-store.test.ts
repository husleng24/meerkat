import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { LATEST_VERSION, MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { createStore } from '../src/adapters/store-sqlite/store'
import type { ReleaseRecord } from '../src/core/domain/product'
import type { Story, StoryUpdate } from '../src/core/domain/types'

const product = 'claude-code'
const watch: Story = {
  id: 'watch', topicId: 'ai', productId: product, title: 'Claude Code', query: 'Claude Code', aliases: [],
  status: 'active', missCount: 0, createdAt: 1, updatedAt: 1, watch: { mode: 'progress' }
}
const release: ReleaseRecord = {
  releaseId: '42', tag: 'v1.2.3', phase: 'prerelease', title: 'v1.2.3', summary: 'New features',
  url: 'https://github.com/anthropics/claude-code/releases/tag/v1.2.3', publishedAt: 10, revisedAt: 12
}

function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-product-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'test.db')
}

function open(file = ':memory:') {
  const store = createStore(file)
  onTestFinished(() => store.close())
  return store
}

it('从 v34 升级保留旧跟踪及其待看，旧报道不推断成产品证据', () => {
  const file = tempFile()
  const old = new Database(file)
  try {
    // The empty schema needs the historical SQL functions at prepare time only.
    for (const name of ['report_version', 'story_fact_index', 'story_update_index']) {
      old.function(name, { varargs: true }, () => { throw new Error('迁移前不应有跟踪数据') })
    }
    for (const migration of MIGRATIONS.filter(m => m.version <= 34)) old.exec(migration.up)
    old.pragma('user_version = 34')
    old.exec(`
      INSERT INTO stories(id, title, query, aliases_json, topic_id, item_id, status, created_at, updated_at)
      VALUES ('legacy', 'Claude Code', 'Claude Code', '[]', 'ai', 'article', 'paused', 1, 1)
    `)
    old.prepare(`
      INSERT INTO story_updates(story_id, batch_id, at, item_id, change_key, detail_json, pending)
      VALUES ('legacy', 2, 3, 'article', 'article', ?, 1)
    `).run(JSON.stringify({
      kind: 'progress', reason: '发布', previous: '测试',
      evidence: { itemId: 'article', title: release.title, url: release.url, sourceName: '官方', summary: '' }
    }))
  } finally {
    old.close()
  }
  const store = open(file)
  expect(store.schemaVersion()).toBe(LATEST_VERSION)
  const [previous] = store.stories.summaries()
  expect(previous).toMatchObject({ id: 'legacy', itemId: 'article', status: 'paused', pendingCount: 1 })
  expect(previous).not.toHaveProperty('productId')
  expect(store.stories.releaseUpdates('legacy')).toEqual([])
  expect(store.stories.releaseHistory(product)).toEqual([])
  expect(store.stories.releaseStatus(product)).toBeUndefined()
  store.stories.create(watch)
  expect(store.stories.get(watch.id)).toMatchObject(watch)
}, 30_000)

it('按主题和产品唯一跟踪，暂停保留身份，归档后允许重建，拒绝混入报道或事件', () => {
  const store = open()
  const { stories, topics } = store
  topics.upsert({ ...topics.get('ai')!, id: 'dev' })
  stories.create(watch)
  stories.create({ ...watch, id: 'other-topic', topicId: 'dev' })
  stories.create({ ...watch, id: 'other-product', productId: 'codex-cli' })
  stories.update(watch.id, { status: 'paused' })
  expect(() => stories.create({ ...watch, id: 'duplicate' })).toThrow(/UNIQUE/)
  stories.update(watch.id, { status: 'archived' })
  stories.create({ ...watch, id: 'new' })
  expect(() => stories.update(watch.id, { status: 'active' })).toThrow(/UNIQUE/)
  expect(stories.get(watch.id)).toMatchObject({ status: 'archived', productId: product })
  expect(stories.list('active').map(s => s.productId).sort()).toEqual([product, product, 'codex-cli'])
  expect(stories.summaries().find(s => s.id === 'new')).toMatchObject({ productId: product, itemCount: 0 })
  expect(stories.basis('new')).toEqual({ ruleRevision: 0 })
  expect(() => stories.create({ ...watch, id: 'bad-item', status: 'archived', itemId: 'a' })).toThrow(/CHECK/)
  expect(() => stories.create({ ...watch, id: 'bad-event', status: 'archived', eventKey: 'a' })).toThrow(/CHECK/)
})

it('补查进度与原始观察一同提交，重启后拒绝旧批次，独立保存发布与历史核查缺口', () => {
  const file = tempFile()
  const store = open(file)
  const partial = { records: [release], cursor: 'next', warning: '缺页', historyWarning: '未核对旧版' }
  expect(() => store.transaction(() => {
    store.stories.recordReleases(product, partial, 1, 20)
    throw new Error('提交失败')
  })).toThrow('提交失败')
  expect(store.stories.releaseStatus(product)).toBeUndefined()
  expect(store.stories.releaseHistory(product)).toEqual([])
  expect(store.stories.recordReleases(product, partial, 2, 30)).toBe(true)
  store.close()
  const { stories } = open(file)
  for (const batchId of [1, 2]) {
    expect(stories.recordReleases(product, { records: [{ ...release, phase: 'stable' }] }, batchId, 80)).toBe(false)
  }
  expect(stories.releaseStatus(product)).toEqual({
    batchId: 2, observedAt: 30, warning: '缺页', cursor: 'next', historyWarning: '未核对旧版'
  })
  expect(stories.releaseHistory(product)).toEqual([{ ...release, observedAt: 30, lastObservedAt: 30 }])
  expect(stories.recordReleases(product, { records: [], historyWarning: '稍后复查' }, 3, 40)).toBe(true)
  expect(stories.releaseStatus(product)).toEqual({ batchId: 3, observedAt: 40, historyWarning: '稍后复查' })
  expect(stories.recordReleases(product, { records: [], cursor: 'older' }, 4, 50)).toBe(true)
  expect(stories.releaseStatus(product)).toEqual({ batchId: 4, observedAt: 50, cursor: 'older' })
  expect(stories.recordReleases(product, { records: [] }, 5, 60)).toBe(true)
  expect(stories.releaseStatus(product)).toEqual({ batchId: 5, observedAt: 60 })
  expect(stories.releaseHistory(product)).toHaveLength(1)
})

it('补查中途写入失败，已有观测区间与缺页位置均不推进，原批次可以重试', () => {
  const file = tempFile()
  const { stories } = open(file)
  stories.recordReleases(product, { records: [release], cursor: 'page-2' }, 1, 20)
  const scan = { records: [release, { ...release, releaseId: '43', tag: 'v1.2.4' }] }
  const db = new Database(file)
  try {
    db.exec(`
      CREATE TRIGGER fail_new_release BEFORE INSERT ON release_observations
      BEGIN SELECT RAISE(ABORT, '写入中断'); END
    `)
    expect(() => stories.recordReleases(product, scan, 2, 30)).toThrow('写入中断')
    expect(stories.releaseStatus(product)).toEqual({ batchId: 1, observedAt: 20, cursor: 'page-2' })
    expect(stories.releaseHistory(product)).toEqual([{ ...release, observedAt: 20, lastObservedAt: 20 }])
    db.exec('DROP TRIGGER fail_new_release')
  } finally {
    db.close()
  }
  expect(stories.recordReleases(product, scan, 2, 30)).toBe(true)
  expect(stories.releaseHistory(product)).toMatchObject([
    { releaseId: '42', observedAt: 20, lastObservedAt: 30 },
    { releaseId: '43', observedAt: 30, lastObservedAt: 30 }
  ])
})

it('保留转正前的首次和末次观测，时间戳重写、重复页和迟到修订不产生额外状态', () => {
  const { stories } = open()
  const preview = { ...release, revisedAt: 22 }
  const stable = { ...release, phase: 'stable', revisedAt: 38 } as const
  const correction = { ...stable, summary: 'Corrected support', revisedAt: 48 }
  stories.recordReleases(product, { records: [release, release] }, 1, 20)
  stories.recordReleases(product, { records: [preview] }, 2, 30)
  stories.recordReleases(product, { records: [stable] }, 3, 40)
  stories.recordReleases(product, { records: [correction] }, 4, 50)
  stories.recordReleases(product, { records: [stable] }, 5, 60)
  stories.recordReleases(product, { records: [correction] }, 6, 70)
  stories.recordReleases('codex-cli', { records: [{ ...stable, tag: 'rust-v1.2.3' }] }, 1, 30)
  expect(stories.releaseHistory(product)).toEqual([
    { ...preview, observedAt: 20, lastObservedAt: 30 },
    { ...stable, observedAt: 40, lastObservedAt: 40 },
    { ...correction, observedAt: 50, lastObservedAt: 70 }
  ])
  expect(stories.releaseHistory('codex-cli')).toEqual([
    { ...stable, tag: 'rust-v1.2.3', observedAt: 30, lastObservedAt: 30 }
  ])
})

it('多批次在同一毫秒内观察到阶段变化仍按提交顺序保留，拒绝观测时刻倒退', () => {
  const { stories } = open()
  const stable = { ...release, phase: 'stable', revisedAt: 13 } as const
  const reverted = { ...release, revisedAt: 14 }
  stories.recordReleases(product, { records: [stable] }, 1, 20)
  stories.recordReleases(product, { records: [reverted] }, 2, 20)
  expect(stories.recordReleases(product, { records: [stable] }, 3, 19)).toBe(false)
  expect(stories.releaseHistory(product)).toEqual([
    { ...stable, observedAt: 20, lastObservedAt: 20 },
    { ...reverted, observedAt: 20, lastObservedAt: 20 }
  ])
})

it('无需占位报道即可保存正式发布与更正，确认和重启不抹去即时提醒依据', () => {
  const file = tempFile()
  const store = open(file)
  const { stories } = store
  stories.create(watch)
  const published: StoryUpdate = {
    storyId: watch.id, batchId: 1, at: 20, kind: 'progress', basis: stories.basis(watch.id),
    reason: '正式发布', previous: '预发布', subject: { version: '1.2.3', action: 'release' },
    evidence: {
      itemId: 'release:claude-code:42', title: release.title, url: release.url, sourceName: '官方', summary: '',
      release: { ...release, phase: 'stable', observedAt: 20, lastObservedAt: 20 }
    }
  }
  const correction: StoryUpdate = {
    ...published, batchId: 3, at: 40, kind: 'correction', previous: '正式发布', reason: '更正',
    evidence: { ...published.evidence, release: { ...release, revisedAt: 39, observedAt: 40, lastObservedAt: 40 } }
  }
  stories.addUpdate(published)
  const [original] = stories.pendingPage(watch.id, 0)
  expect(stories.markUpdateRead(original)).toBe(true)
  stories.addUpdate({ ...published, batchId: 2, weekly: true })
  stories.addUpdate(correction)
  store.close()
  const reopened = open(file)
  reopened.stories.addUpdate(published)
  reopened.stories.addUpdate(correction)
  expect(reopened.items.count()).toBe(0)
  expect(reopened.stories.markUpdateRead(original)).toBe(false)
  expect(reopened.stories.releaseUpdates(watch.id)).toEqual([published, correction])
  const [summary] = reopened.stories.summaries()
  expect(summary).toMatchObject({ productId: product, pendingCount: 1, pending: [{ kind: 'correction' }] })
  expect(summary.pending[0].evidence.release).toEqual(correction.evidence.release)
})
