import { readFileSync } from 'node:fs'
import { expect, it, onTestFinished, vi } from 'vitest'
import { officialExamples } from '../scripts/evaluate-rechecks'
import { recheckEvidence } from '../src/app/product-recheck'
import { defaultPreference } from '../src/core/domain/recheck'
import { httpGet } from '../src/adapters/http/client'
import { fetchSource } from '../src/adapters/sources'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { COLLECT_DEFAULTS, runCollect } from '../src/app/run-collect'
import { weeklyReview } from '../src/app/weekly-review'
import { refreshStories } from '../src/app/story-tracking'
import { PRODUCTS, productIds, type ProductId } from '../src/core/domain/product'

vi.mock('../src/adapters/http/client', () => ({ httpGet: vi.fn() }))

const start = Date.parse('2026-09-28T00:30:00Z')
const day = 86_400_000
const topicId = 'ai'
type RecordRow = [string, string, 0 | 1, number]

function records() {
  const page = readFileSync('docs/section-research/PRODUCT-REPLAY.html', 'utf8')
  const json = page.match(/<script id="records" type="application\/json">([\s\S]+?)<\/script>/)?.[1]
  if (!json) throw new Error('缺少 12 周官方记录')
  const data = JSON.parse(json) as Record<'claude-code' | 'codex', RecordRow[]>
  return productIds.flatMap(productId => {
    const repo = PRODUCTS[productId].repo
    return data[productId === 'codex-cli' ? 'codex' : productId].map(([tag, date, pre, id]) => ({
      repo, time: Date.parse(date),
      row: {
        id, tag_name: tag, name: tag, draft: false, prerelease: pre === 1, body: '',
        html_url: 'https://github.com/' + repo + '/releases/tag/' + tag,
        published_at: date, updated_at: date
      }
    }))
  }).sort((a, b) => b.time - a.time)
}

// Replace only the network. Pagination, historical revisits, SQLite commits and reminder selection are real.
it('12 周每日 08:30 离线采集，全部 93 个正式版可回查，78 条产品级提醒落在 55 天', async () => {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const ids = new Map<ProductId, string>()
  for (const productId of productIds) {
    const target = { topicId, productId }
    const preview = previewProduct(store, target, start)
    const result = startProduct(store, { ...target, token: preview.token }, start)
    if (!result.ok) throw new Error(result.error)
    ids.set(productId, result.storyId)
  }
  const releases = records()
  expect(releases).toHaveLength(346)
  expect(releases.every(r => r.time > start && r.time <= start + 84 * day)).toBe(true)
  const stable = releases.filter(r => !r.row.prerelease).map(r => r.row.html_url)
  expect(stable).toHaveLength(93)
  for (const { url, releaseId, publishedAt } of Object.values(officialExamples)) {
    expect(releases.find(r => r.row.html_url === url)).toMatchObject({
      time: publishedAt, row: { id: Number(releaseId), prerelease: false }
    })
  }
  let now = start
  vi.mocked(httpGet).mockImplementation(async raw => {
    const url = new URL(raw)
    const repo = url.pathname.split('/').slice(2, 4).join('/')
    const page = Number(url.searchParams.get('page'))
    const size = Number(url.searchParams.get('per_page'))
    const visible = releases.filter(r => r.repo === repo && r.time <= now).map(r => r.row)
    const rows = page ? visible.slice((page - 1) * size, page * size)
      : visible.find(r => r.id === Number(url.pathname.split('/').at(-1)))
    if (!rows) throw new Error('未找到复查版本')
    return { status: 200, body: JSON.stringify(rows), contentType: 'application/json',
      link: page && page * size < visible.length ? '<next>; rel="next"' : undefined }
  })
  const days = new Set<number>()
  let reminders = 0
  for (let slot = 1; slot <= 84; slot++) {
    now = start + slot * day
    const result = await runCollect({ store, fetchSource, clock: () => now }, { now, ...COLLECT_DEFAULTS })
    const batch = { topicId, now, ...result }
    const checks = refreshStories(store, batch)
    expect(checks).toHaveLength(2)
    for (const { story, reminder, updates } of checks) {
      expect(story.coverageWarning, new Date(now).toISOString() + ' ' + story.title).toBeFalsy()
      if (!reminder) continue
      expect(updates).toHaveLength(1)
      expect(reminder.notice?.title).toBe(updates[0]?.evidence.title)
      days.add(slot)
      reminders++
    }
    expect(refreshStories(store, batch)).toEqual([])
  }
  expect([reminders, days.size]).toEqual([78, 55])
  const all = productIds.flatMap(productId => {
    const updates = store.stories.releaseUpdates(ids.get(productId)!)
    const batches = updates.map(row => row.evidence.releaseBatch!)
    expect(updates).toHaveLength(productId === 'claude-code' ? 51 : 27)
    expect(batches.filter(batch => batch.length > 1)).toHaveLength(productId === 'claude-code' ? 8 : 3)
    expect(batches.flat()).toHaveLength(productId === 'claude-code' ? 60 : 33)
    for (const update of updates) {
      expect(update.evidence.releaseBatch?.[0]).toEqual(update.evidence.release)
    }
    return batches
  })
  expect(all.flatMap(batch => batch.slice(1))).toHaveLength(15)
  expect(all.flat().map(record => record.url).sort()).toEqual(stable.sort())
})

it('2.1.349–351 只产生一次提醒，待看、摘要、周回顾和原始证据共享同批快照', async () => {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const target = { topicId, productId: 'claude-code' } as const
  const now = Date.parse('2026-12-17T00:30:00Z')
  const preview = previewProduct(store, target, now - day)
  const started = startProduct(store, { ...target, token: preview.token }, now - day)
  if (!started.ok) throw new Error(started.error)
  const storyId = started.storyId
  const preferences = { ...defaultPreference, condition: 'mcp-skills' as const, version: '2.1.348' }
  store.rechecks.configure(storyId, preferences)
  const rows = records().filter(r => r.repo === PRODUCTS['claude-code'].repo && r.time <= now && r.time > now - day)
    .map(({ row }) => ({ ...row, body: Object.values(officialExamples).find(r => r.url === row.html_url)!.summary }))
  vi.mocked(httpGet).mockResolvedValue({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) })
  const run = async (at: number) => {
    const result = await runCollect({ store, fetchSource, clock: () => at }, { now: at, ...COLLECT_DEFAULTS })
    return refreshStories(store, { topicId, now: at, ...result })
  }
  const [first] = await run(now)
  expect(first!.reminder?.body).toContain('v2.1.351')
  const pending = store.stories.pendingPage(storyId, 0)
  expect(pending).toHaveLength(1)
  const batch = pending[0]!.evidence.releaseBatch!
  expect(batch.map(r => r.tag)).toEqual(['v2.1.351', 'v2.1.350', 'v2.1.349'])
  expect(batch[2]?.summary).toContain('subscribing to events from MCP servers (opt-in beta')
  const view = recheckEvidence(store, storyId)!
  expect(view.assessment.state).toBe('unknown')
  expect(view.newer.map(r => r.tag)).toEqual(batch.map(r => r.tag))
  expect(view.publicText).toContain(officialExamples.events.summary)
  expect(view.publicText).not.toContain(preferences.version)
  expect(batch.map(r => r.url)).toEqual(rows.map(row => row.html_url))
  const summary = store.stories.summaries()[0]!
  expect(summary.updates[0]?.evidence.releaseBatch).toEqual(batch)
  expect(summary.pending[0]?.evidence.releaseBatch).toEqual(batch)
  expect(store.stories.markUpdateRead(pending[0]!)).toBe(true)
  expect((await run(now + day))[0]?.reminder).toBeUndefined()
  expect(store.stories.pendingPage(storyId, 0)).toHaveLength(0)
  const week = weeklyReview(store, now + day)
  expect(week.productUpdates).toHaveLength(1)
  expect(week.productUpdates[0]?.evidence.releaseBatch).toEqual(batch)
  const changed = rows.map(row => ({ ...row, updated_at: new Date(now + day).toISOString(), body: 'This release has been withdrawn.' }))
  vi.mocked(httpGet).mockResolvedValue({ status: 200, contentType: 'application/json', body: JSON.stringify(changed) })
  const [corrected] = await run(now + 2 * day)
  expect(corrected?.reminder?.body).toContain('3 条进展')
  const corrections = store.stories.pendingPage(storyId, 0)
  expect(corrections.map(c => c.kind)).toEqual(['correction', 'correction', 'correction'])
  expect(corrections.map(c => c.subject?.version).sort()).toEqual(['v2.1.349', 'v2.1.350', 'v2.1.351'])
  const review = weeklyReview(store, now + 2 * day)
  expect(review.productUpdates).toHaveLength(4)
  expect(review.productUpdates[3]?.evidence.releaseBatch).toEqual(batch)
  expect((await run(now + 3 * day))[0]?.reminder).toBeUndefined()
})
