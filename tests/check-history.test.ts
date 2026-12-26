import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createStore } from '../src/adapters/store-sqlite/store'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { refreshStories, setStoryStatus } from '../src/app/story-tracking'
import { checkHistory } from '../src/app/check-history'
import type { ProductId, ReleaseRecord } from '../src/core/domain/product'
import { PRODUCTS } from '../src/core/domain/product'

const base = Date.parse('2027-01-04T00:00:00+08:00')
const day = 86400000
const cleanups: Array<() => void> = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  while (cleanups.length) cleanups.pop()!()
})

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-history-'))
  const file = join(dir, 'test.db')
  let store = createStore(file)
  cleanups.push(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  function start(topicId = 'ai', productId: ProductId = 'claude-code', at = base) {
    if (!store.topics.get(topicId)) store.topics.upsert({ ...store.topics.get('ai')!, id: topicId })
    const target = { topicId, productId }
    const result = startProduct(store, { ...target, token: previewProduct(store, target, at).token }, at)
    if (!result.ok) throw Error(result.error)
    const id = result.storyId
    const name = PRODUCTS[productId].name
    const sourceId = store.topics.sourceIds(topicId).find(key => store.sources.list().find(s => s.id === key)?.url?.includes(PRODUCTS[productId].repo))!
    function release(n: number, text = '', publishedAt = base + n): ReleaseRecord {
      const tag = (productId === 'codex-cli' ? 'rust-' : '') + 'v2.1.' + n
      return { tag, title: tag, releaseId: String(n), phase: 'stable', publishedAt, summary: text,
        url: 'https://github.com/' + PRODUCTS[productId].repo + '/releases/tag/' + tag }
    }
    function run(now: number, records: ReleaseRecord[] | null, observedAt = now, warning?: string, historyWarning?: string) {
      if (records) store.stories.recordReleases(productId, { records, warning, historyWarning }, now, observedAt)
      return refreshStories(store, { now, observedAt, itemIds: [], topicId,
        sourceStats: [{ sourceId, name, ok: !!records, note: 'HTTP 503 PRIVATE_FIXTURE' }] })
    }
    const week = (date = '2027-01-04', now = base + 8 * day, zone = 'Asia/Shanghai') =>
      checkHistory(store, { id, zone, day: date }, now)!
    return { id, release, run, week, sourceId }
  }
  const watch = start()
  return { ...watch, start, file, get store() { return store }, reopen() { store.close(); store = createStore(file) } }
}

it('仅本跟踪项的匹配批次可以完成首查，恢复与重启均不抹去失败', () => {
  const f = fixture()
  const other = f.start('other')
  const row = f.release(1, '', base - 1)
  other.run(base + 1, [row])
  expect(f.week()).toMatchObject({ active: true, known: true, checks: [], latest: undefined })
  expect(other.week().latest).toMatchObject({ complete: true, reminded: false, releases: [{ tag: row.tag }] })
  f.run(base + 2, [row])
  f.run(base + 3, null)
  const gap = f.week().latest
  expect(gap).toMatchObject({ complete: false, verifiedAt: base + 2, releases: [] })
  expect(gap?.gap).toContain('失败')
  expect(JSON.stringify(f.week())).not.toContain('PRIVATE_FIXTURE')
  f.run(base + 4, [])
  const result = f.week()
  expect(result.checks.map(c => c.complete)).toEqual([true, false, true])
  expect(result.latest).toMatchObject({ since: base + 2, verifiedAt: base + 4, releases: [] })
  expect(result.latest?.reason).toContain('未发现发布记录')
  f.reopen()
  expect(f.week()).toEqual(result)
})

it('每次检查按当时的修订显示，后补正文和跨版本撤回不得填回旧记录', () => {
  const f = fixture()
  const a = f.release(1)
  const b = f.release(2, 'We withdrew v2.1.1.')
  f.run(base + 3, [a])
  f.run(base + 4, [{ ...a, summary: '补写内容' }])
  expect(f.week().checks[1]?.releases[0]).toMatchObject({ quote: '', change: expect.stringContaining('变化') })
  f.run(base + day * 7, [b])
  const previous = f.week()
  expect(previous.reminders).toBe(1)
  for (const check of previous.checks) expect(check.releases[0]?.change).toContain('撤回')
  expect(previous.checks.map(c => c.releases[0]?.quote)).toEqual(['补写内容', ''])
  expect(f.week('2027-01-11').checks[0]).toMatchObject({ progress: 1, corrections: 1, reminded: true, pending: 2 })
})

it('暂停和归档保留原有周，重建不继承原来的批次，清理不会留下历史', () => {
  const f = fixture()
  vi.useFakeTimers()
  vi.setSystemTime(base + day)
  setStoryStatus(f.store, f.id, 'paused')
  vi.setSystemTime(base + 3 * day)
  setStoryStatus(f.store, f.id, 'active')
  f.run(base + 4 * day, [])
  vi.setSystemTime(base + 6 * day)
  setStoryStatus(f.store, f.id, 'archived')
  const history = f.week()
  expect(history.days.map(d => d.status)).toEqual(['unchecked', 'inactive', 'inactive', 'unchecked', 'checked', 'unchecked', 'inactive'])
  expect(f.week('2027-01-11')).toMatchObject({ active: false, known: true })
  const fresh = f.start('ai', 'claude-code', base + day * 7)
  expect(fresh.week()).toMatchObject({ active: false, checks: [] })
  expect(f.week()).toEqual(history)
  const db = new Database(f.file)
  try {
    db.prepare('DELETE FROM stories WHERE id=?').run(f.id)
    expect(db.prepare('SELECT COUNT(*) FROM product_check_events WHERE story_id=?').pluck().get(f.id)).toBe(0)
  } finally { db.close() }
})

it('按观察时间跨年分周，同毫秒不同批次分别保留，旧批和观察倒退均不覆盖', () => {
  const f = fixture()
  const a = f.start('cross', 'codex-cli', base - 9 * day)
  a.run(base - day, [], base - 1)
  a.run(base - 1, [a.release(1, '', base - 2)], base)
  a.run(base + 1, [], base)
  a.run(base + 1, null, base + 1)
  a.run(base + 2, null, base - 1)
  const last = a.week('2027-01-01')
  expect(last).toMatchObject({ start: '2026-12-28', next: '2027-01-04', end: '2027-01-03' })
  expect(last.checks).toHaveLength(1)
  expect(a.week().checks.map(c => c.batchId)).toEqual([base + 1, base - 1])
  expect(a.week().checks[1]?.releases).toHaveLength(1)
  expect(a.week().checks[0]?.releases).toHaveLength(0)
})

it('夏令时切换周按当地日历计数，非法日期、时区和非产品标识拒绝', () => {
  const f = fixture()
  const next = Date.parse('2027-03-15T00:00:00-04:00')
  f.run(next - 1, [])
  f.run(next, [])
  const us = (now: number) => f.week('2027-03-14', now, 'America/New_York')
  expect(us(next - 1).closed).toBe(false)
  expect(us(next)).toMatchObject({ start: '2027-03-08', end: '2027-03-14', closed: true })
  expect(us(next).checks.map(c => c.at)).toEqual([next - 1])
  expect(f.week('2027-02-30')).toBeNull()
  expect(f.week('2027-01-04', next, 'bad/zone')).toBeNull()
  expect(checkHistory(f.store, { id: 'none', zone: 'UTC', day: '2027-01-04' })).toBeNull()
})

it('五周每天两批，清理前后保留完整周，截断、缺行和删除的引用可辨', () => {
  const f = fixture()
  const release = f.release(1, 'A'.repeat(300))
  for (let n = 1; n <= 70; n++) f.run(base + n * day / 2 - 1, [release])
  for (const label of ['04','11','18','25']) {
    const view = f.week('2027-01-' + label, base + 35 * day)
    expect(view.known).toBe(true)
    expect(view.checks).toHaveLength(14)
    expect(view.days.every(d => d.count === 2)).toBe(true)
    expect(view.checks[0]?.releases[0]?.clipped).toBe(true)
  }
  const period = () => f.week('2027-02-01', base + 36 * day)
  expect(period().checks).toHaveLength(14)
  for (let n = 0; n < 80; n++) f.run(base + 35 * day + n, [])
  expect(f.store.checks.events(f.id)).toHaveLength(128)
  expect(period().known).toBe(true)
  expect(f.week('2027-01-04', base + 36 * day).known).toBe(false)
  const db = new Database(f.file)
  try {
    db.exec('DELETE FROM release_observations; DELETE FROM product_check_events WHERE seq=65')
    expect(period().known).toBe(false)
    expect(period().checks[0]).toMatchObject({ releases: [], omitted: 1 })
  } finally { db.close() }
})

it('同主题两产品同一发布编号，检查历史写入失败只回滚关联跟踪，重试仅补一次', () => {
  const f = fixture()
  const codex = f.start('ai', 'codex-cli')
  const batchId = base + 200
  for (const [product, item] of [['claude-code', f], ['codex-cli', codex]] as const) {
    f.store.stories.recordReleases(product, { records: [item.release(5, product)] }, batchId, batchId)
  }
  const thread = { id: 'local-thread', title: 'test', topicId: 'ai', scope: 'item' as const,
    model: 'test', createdAt: base, updatedAt: base, archived: false }
  f.store.chat.create(thread)
  f.store.stories.update(f.id, { threadId: thread.id, updatedAt: base })
  const db = new Database(f.file)
  try {
    db.exec(`CREATE TRIGGER fail_check BEFORE INSERT ON product_check_events
      WHEN NEW.story_id=(SELECT id FROM stories WHERE product_id='claude-code') BEGIN SELECT RAISE(ABORT,'模拟异常'); END`)
    const run = () => refreshStories(f.store, { topicId: 'ai', itemIds: [], now: batchId,
      sourceStats: [f, codex].map(({ sourceId }) => ({ name: 'source', sourceId, ok: true })) })
    expect(run).toThrow()
    expect(f.store.stories.get(f.id)?.lastMatchAt).toBeUndefined()
    expect(f.week().checks).toHaveLength(0)
    expect(f.week().warning).toContain('未能保存')
    expect(f.store.chat.messages(thread.id)).toHaveLength(0)
    expect(f.store.stories.releaseUpdates(f.id)).toHaveLength(0)
    expect(codex.week()).toMatchObject({ reminders: 1, checks: [{ pending: 1, releases: [{ quote: 'codex-cli' }] }] })
    db.exec('DROP TRIGGER fail_check')
    expect(run().map(s => s.story.id)).toEqual([f.id])
    expect(f.week()).toMatchObject({ reminders: 1, checks: [{ pending: 1, releases: [{ quote: 'claude-code' }] }] })
    expect(run()).toEqual([])
    expect(f.store.chat.messages(thread.id)).toHaveLength(1)
    expect(codex.week().checks).toHaveLength(1)
  } finally { db.close() }
})

it('暂停期间完成的旧批迟到时，不能把没有检查的暂停时段改成活跃', () => {
  const f = fixture()
  vi.useFakeTimers()
  vi.setSystemTime(base + day)
  setStoryStatus(f.store, f.id, 'paused')
  vi.setSystemTime(base + 3 * day)
  setStoryStatus(f.store, f.id, 'active')
  expect(f.run(base + 2 * day, null)).toEqual([])
  expect(f.week().days[2]?.status).toBe('inactive')
  expect(f.week().checks).toEqual([])
  f.run(base + 4 * day, [])
  expect(f.week().checks).toHaveLength(1)
})

it('最新检查丢失时不能把已产生提醒的一周当作无提醒周', () => {
  const f = fixture()
  f.run(base + 5, [])
  f.run(base + day, [f.release(2)])
  const db = new Database(f.file)
  try {
    db.prepare('DELETE FROM product_check_events WHERE story_id=? AND batch_id=?').run(f.id, base + day)
    const week = f.week()
    expect(week.known).toBe(false)
    expect(week.days[1]?.status).toBe('unknown')
    expect(week.warning).toBeTruthy()
    f.run(base + 7 * day, [f.release(2)])
    f.reopen()
    expect(f.week().known).toBe(false)
    expect(f.store.stories.releaseUpdates(f.id)).toHaveLength(1)
  } finally { db.close() }
})

it('更新说明先更正再撤回时，两次历史记录都能看到后来发生的撤回', () => {
  const f = fixture()
  const a = f.release(1, 'Correction: the release instructions were wrong.')
  f.run(base + 2, [a])
  expect(f.week().checks[0]?.releases[0]?.stage).toBe('已更正')
  f.run(base + 3, [f.release(2, 'We withdrew v2.1.1.')])
  expect(f.week().checks[1]?.releases[0]?.change).toContain('撤回')
})

it('超出逐批保留上限时显示实际缺失数，超过当前可比记录数不推断有效性', () => {
  const f = fixture()
  const many = Array.from({ length: 17 }, (_, i) => f.release(i + 1, '旧版', base - 1))
  f.run(base + 1, many)
  expect(f.week().latest?.releases).toHaveLength(16)
  expect(f.week().latest?.omitted).toBe(1)
  const rows = Array.from({ length: 2032 }, (_, i) => f.release(i + 100, '旧版', base - 1))
  f.store.stories.recordReleases('claude-code', { records: rows }, base + 2, base + 2)
  expect(f.week().latest?.releases[0]).toMatchObject({ quote: '旧版', change: expect.stringContaining('无法核对') })
})

it('删除旧观察后重新采到同标签的正文，旧周不能借用复用行号上的新原文', () => {
  const f = fixture()
  f.run(base + 5, [f.release(1, '')])
  const db = new Database(f.file)
  try { db.exec('DELETE FROM release_observations') } finally { db.close() }
  f.run(base + 7 * day, [f.release(1, '后来补写')])
  expect(f.week().checks[0]).toMatchObject({ releases: [], omitted: 1 })
  expect(f.week().latest?.releases[0]?.quote).toBe('后来补写')
})
