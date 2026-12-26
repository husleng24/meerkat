import { expect, it, onTestFinished, vi } from 'vitest'
import { evaluateRechecks, officialExamples } from '../scripts/evaluate-rechecks'
import { httpGet } from '../src/adapters/http/client'
import { fetchSource } from '../src/adapters/sources'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { releaseRequest } from '../src/app/product-check'
import { recheckEvidence } from '../src/app/product-recheck'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { productRecheck, reviewProduct } from '../src/app/review-product'
import { COLLECT_DEFAULTS, runCollect } from '../src/app/run-collect'
import { refreshStories } from '../src/app/story-tracking'
import { defaultPreference } from '../src/core/domain/recheck'

vi.mock('../src/adapters/http/client', () => ({ httpGet: vi.fn() }))

it('个人条件固定样本逐例检查结论、引文与两次检查的提醒数量', () => {
  const { metrics, rows } = evaluateRechecks()
  expect(rows.filter(row => !row.passed)).toEqual([])
  expect(metrics).toEqual({
    total: 56, correct: 56, positives: 12, negatives: 44, hits: 12, misses: 0, falsePositives: 0,
    expectedAlerts: 50, alertHits: 50, extraAlerts: 0, duplicates: 0
  })
})

it('生产路径模拟预发布转正、列表缺页、乱序恢复、部署限制、撤回与重放', async () => {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const initial = Date.parse('2026-12-18T00:30:00Z')
  const { ga, latest } = officialExamples
  const target = { topicId: 'ai', productId: 'claude-code' } as const
  const { token } = previewProduct(store, target, initial)
  const started = startProduct(store, { ...target, token }, initial)
  if (!started.ok) throw new Error(started.error)
  const id = started.storyId
  const prefs = { ...defaultPreference, condition: 'mcp-skills' as const }
  store.rechecks.configure(id, prefs)
  function response(row: typeof ga) {
    const time = new Date(row.publishedAt!).toISOString()
    return { id: Number(row.releaseId), tag_name: row.tag, html_url: row.url, name: row.title, body: row.summary,
      published_at: time, updated_at: time, prerelease: false, draft: false }
  }
  let now = initial
  const check = async (...rows: unknown[]) => {
    now += 12 * 3_600_000
    vi.mocked(httpGet).mockResolvedValue({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) })
    const result = await runCollect({ store, fetchSource, clock: () => now }, { now, ...COLLECT_DEFAULTS })
    const [run] = refreshStories(store, { ...result, now, topicId: target.topicId })
    const view = recheckEvidence(store, id)!
    return { state: view.assessment.state, gap: view.gap, verifiedAt: view.verifiedAt, alerts: run?.updates.map(u => u.kind) }
  }
  const stable = response(ga)
  const old = response(latest)
  const preview = { ...stable, prerelease: true, published_at: new Date(initial - 1).toISOString() }
  expect(await check(preview, old)).toMatchObject({ state: 'unknown', alerts: [] })
  const previous = now
  expect(await check(stable, { id: 'invalid' })).toEqual({ state: 'unknown', gap: true, verifiedAt: previous, alerts: [] })
  expect(await check(old, stable, stable)).toMatchObject({ state: 'met', gap: false, alerts: ['progress'] })
  expect(recheckEvidence(store, id)!.assessment.evidence).toMatchObject({ url: ga.url, tag: ga.tag })
  store.rechecks.configure(id, { ...prefs, requirement: '必须支持非交互模式' })
  expect(recheckEvidence(store, id)!.assessment.state).toBe('unknown')
  store.rechecks.configure(id, prefs)
  expect(await check(stable, old)).toMatchObject({ state: 'met', alerts: [] })
  const withdrawal = { ...stable, updated_at: new Date(now).toISOString(), body: 'This release has been withdrawn.' }
  expect(await check(withdrawal)).toMatchObject({ state: 'counter', alerts: ['correction'] })
  expect(await check(stable)).toMatchObject({ state: 'counter', alerts: [] })
  expect(store.stories.releaseUpdates(id)).toHaveLength(2)
})

it('同批较早版和曾用于个人判断的旧版参与轮查，单纯历史版无独立提醒', () => {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const { beta, fix, cloud, events, patch } = officialExamples
  const initial = Date.parse('2026-12-15T00:30:00Z')
  const target = { topicId: 'ai', productId: 'claude-code' } as const
  const token = previewProduct(store, target, initial).token
  const started = startProduct(store, { ...target, token }, initial)
  if (!started.ok) throw new Error(started.error)
  const id = started.storyId
  const source = store.sources.list()[0]!
  const preference = { ...defaultPreference, condition: 'mcp-skills' as const }
  store.rechecks.configure(id, preference)
  const now = Date.parse('2026-12-17T00:30:00Z')
  const check = (records: typeof cloud[], at: number) => {
    store.stories.recordReleases('claude-code', { records }, at, at)
    return refreshStories(store, { ...target, now: at, itemIds: [],
      sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })[0]!
  }
  const revisit = () => releaseRequest(store, 'claude-code', [source])!.revisit
  expect(check([beta, fix, cloud, events, patch], now).updates).toMatchObject([{ subject: { version: patch.tag } }])
  expect(revisit().sort()).toEqual([events.releaseId, patch.releaseId].sort())
  const view = recheckEvidence(store, id)!
  expect(view.assessment.evidence?.tag).toBe(cloud.tag)
  store.rechecks.record({ storyId: id, productId: target.productId, at: now + 1, preference,
    sources: view.sources, disposition: 'wait', assessment: view.assessment, note: '继续等' })
  store.rechecks.record({ storyId: id, productId: target.productId, at: now + 2, preference: defaultPreference,
    sources: [{ url: patch.url, tag: patch.tag }], disposition: 'dismiss', assessment: { state: 'none', reason: '' }, note: '' })
  expect(revisit().sort()).toEqual([events.releaseId, patch.releaseId, cloud.releaseId].sort())
  const withdrawn = [fix, cloud, events].map(row => ({ ...row, summary: 'This release has been withdrawn.' }))
  const changes = check(withdrawn, now + 3)
  expect(changes.updates.map(row => row.kind)).toEqual(['correction', 'correction'])
  expect(changes.updates.map(row => row.subject?.version).sort()).toEqual([cloud.tag, events.tag].sort())
  expect(changes.reminder?.body).toContain('2 条进展')
  expect(check(withdrawn, now + 4).updates).toEqual([])
  expect(check([officialExamples.latest], now + 5).updates).toMatchObject([{ subject: { version: officialExamples.latest.tag } }])
})

it('用户依据同批较早版安排重测，版本离开列表后仍按编号核对并只提醒一次撤回', async () => {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const target = { topicId: 'ai', productId: 'claude-code' } as const
  const { token } = previewProduct(store, target, 10_000)
  const started = startProduct(store, { ...target, token }, 10_000)
  if (!started.ok) throw new Error(started.error)
  const id = started.storyId
  store.rechecks.configure(id, { ...defaultPreference, condition: 'mcp-skills' })
  function released(id: number, body: string) {
    const tag = 'v1.0.' + id
    const time = new Date(10_000 + id * 1_000).toISOString()
    return { id, tag_name: tag, html_url: 'https://github.com/anthropics/claude-code/releases/tag/' + tag,
      published_at: time, updated_at: time, body, prerelease: false, draft: false }
  }
  const first = released(1, '- Skills from MCP servers are now generally available')
  const last = released(2, 'Fixed a crash.')
  const withdrawal = { ...first, body: 'This release has been withdrawn.', updated_at: new Date(14_000).toISOString() }
  const check = async (now: number) => {
    vi.mocked(httpGet).mockImplementation(async url => {
      const response = url.endsWith('/releases/1') ? withdrawal : now < 14_000 ? [last, first] : [last]
      return { status: 200, contentType: 'application/json', body: JSON.stringify(response) }
    })
    const result = await runCollect({ store, fetchSource, clock: () => now }, { now, ...COLLECT_DEFAULTS })
    const [run] = refreshStories(store, { ...result, now, topicId: target.topicId })
    expect(run!.story.coverageWarning).toBeFalsy()
    return run!.updates
  }
  expect(await check(13_000)).toMatchObject([{ kind: 'progress', targetId: '2' }])
  const view = productRecheck(store, id)!
  expect(view.assessment).toMatchObject({ state: 'met', evidence: { tag: first.tag_name } })
  expect(reviewProduct(store, { id, token: view.token, disposition: 'retest', note: '' }, 13_001)).toEqual({ ok: true })
  expect(await check(15_000)).toMatchObject([{ kind: 'correction', targetId: '1', evidence: { url: first.html_url } }])
  expect(productRecheck(store, id)!.assessment.state).toBe('counter')
  expect(productRecheck(store, id)!.publicText).not.toContain('generally available')
  expect(productRecheck(store, id)!.publicText).toContain('withdrawn')
  expect(await check(16_000)).toEqual([])
  expect(store.rechecks.latest(id)!.assessment.state).toBe('met')
})
