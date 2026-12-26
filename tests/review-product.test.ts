import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { createStore } from '../src/adapters/store-sqlite/store'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { refreshStories } from '../src/app/story-tracking'
import { productRecheck, reviewProduct } from '../src/app/review-product'
import { weeklyReview } from '../src/app/weekly-review'
import { assessCondition, defaultPreference } from '../src/core/domain/recheck'

const ga = 'Skills from MCP servers are now generally available.'
const record = {
  tag: 'v2.1.353', releaseId: '353', phase: 'stable' as const, summary: ga, title: 'v2.1.353',
  publishedAt: 90, observedAt: 110, lastObservedAt: 110,
  url: 'https://github.com/anthropics/claude-code/releases/tag/v2.1.353'
}
const preference = { ...defaultPreference, condition: 'mcp-skills' as const, version: '2.1.99' }

it.each([
  '- ' + ga + '\n  - For beta users only', '## Experimental preview\n- ' + ga,
  'Private beta:\n- ' + ga, '仅邀请部分用户体验\n' + ga,
  'MCP server skills are now generally available on selected plans.',
  'MCP server skills have reached general availability for all users except Teams.',
  'MCP 服务器技能已正式上线，仅面向企业用户开放。',
  '所有用户均可正式使用 MCP 服务器技能，但仍需申请测试资格。',
  '- ' + ga + '\n- This feature has been withdrawn.', ga + '\n仅限企业用户。'
])('受限声明不满足个人条件 · %s', summary => {
  expect(assessCondition('claude-code', [{ ...record, summary }], preference, false).state).not.toBe('met')
})

it.each([
  ['mcp-skills', 'MCP server skills have reached general availability for all users.'],
  ['mcp-events', 'Event subscriptions for MCP servers are generally available on all plans.'],
  ['mcp-events', '所有用户均可正式使用 MCP 服务器事件订阅。'],
  ['mcp-skills', 'MCP 服务器提供的技能已正式上线，面向所有用户开放。']
] as const)('明确的开放范围和功能都必须匹配 · %s · %s', (condition, summary) => {
  const assess = (condition: 'mcp-events' | 'mcp-skills') =>
    assessCondition('claude-code', [{ ...record, summary }], { ...preference, condition }, false)
  expect(assess(condition)).toMatchObject({ state: 'met', evidence: { quote: summary } })
  expect(assess(condition === 'mcp-events' ? 'mcp-skills' : 'mcp-events').state).not.toBe('met')
})

it('较新的同义表述撤回功能时不沿用过往正式结论', () => {
  const revoked = { ...record, publishedAt: 105, tag: 'v2.1.354', url: record.url.replace('353', '354'),
    summary: 'MCP server skills are no longer available.' }
  expect(assessCondition('claude-code', [record, revoked], preference, false))
    .toMatchObject({ state: 'counter', evidence: { tag: revoked.tag } })
})

it('修改排程后须重新预览，旧复核不能覆盖新依据，已看与行动分开持久化', () => {
  const dir = mkdtempSync(join(tmpdir(), 'product-decision-'))
  const file = join(dir, 'db')
  let store = createStore(file)
  onTestFinished(() => { store.close(); rmSync(dir, { recursive: true }) })
  const target = { topicId: 'ai', productId: 'claude-code' } as const
  const orig = previewProduct(store, target, 10)
  const original = store.topics.get('ai')!
  store.topics.upsert({ ...original, hour: (original.hour + 1) % 24 })
  expect(startProduct(store, { ...target, token: orig.token }, 20).ok).toBe(false)
  expect(store.sources.list()).toHaveLength(0)
  const result = startProduct(store, { ...target, token: previewProduct(store, target, 30).token }, 40)
  if (!result.ok) throw Error(result.error)
  const id = result.storyId
  const view = () => productRecheck(store, id)!
  const key = () => ({ id, token: view().token })
  expect(reviewProduct(store, { ...key(), disposition: 'wait', note: '' }).ok).toBe(false)
  expect(reviewProduct(store, { ...key(), preference: { ...preference, version: '1.x' } }).ok).toBe(false)
  const prefs = { ...preference, environment: '私人环境', requirement: '私人条件' }
  expect(reviewProduct(store, { ...key(), preference: prefs }).ok).toBe(true)
  const before = key()
  const source = store.sources.list()[0]!
  store.stories.recordReleases('claude-code', { records: [record] }, 110, 110)
  refreshStories(store, { now: 110, topicId: 'ai', itemIds: [],
    sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })
  expect(reviewProduct(store, { ...before, disposition: 'dismiss', note: '' }, 119).ok).toBe(false)
  expect(view().newer.map(r => r.tag)).toEqual([record.tag])
  expect(view().assessment.state).toBe('unknown')
  const wait = { ...key(), disposition: 'wait' as const, note: '私人计划' }
  expect(reviewProduct(store, wait, 120).ok).toBe(true)
  expect(reviewProduct(store, wait, 121).ok).toBe(false)
  expect(store.stories.summaries()[0]?.pendingCount).toBe(1)
  store.close()
  store = createStore(file)
  expect(view().lastAction).toMatchObject({ disposition: 'wait', note: '私人计划', preference: prefs })
  expect(view().publicText).toContain(record.url)
  expect(view().publicText).not.toContain('私人')
  expect(weeklyReview(store, 122).productGaps).toHaveLength(1)
  expect(store.stories.markUpdateRead(store.stories.pendingPage(id, 0)[0]!)).toBe(true)
  expect(reviewProduct(store, { ...key(), preference }).ok).toBe(true)
  expect(view().assessment.state).toBe('met')
  expect(reviewProduct(store, { ...key(), disposition: 'retest', note: '重新试用' }, 130).ok).toBe(true)
  expect(reviewProduct(store, { ...key(), disposition: 'dismiss', note: '' }, 140).ok).toBe(true)
  expect(store.stories.summaries()[0]?.pendingCount).toBe(0)
  const review = weeklyReview(store, 150)
  expect(review.productUpdates).toHaveLength(1)
  expect(review.productActions.map(action => action.disposition)).toEqual(['dismiss', 'retest', 'wait'])
  expect(review.productActions[2]?.preference).toEqual(prefs)
  expect(review.productActions[2]?.sources[0]?.url).toBe(record.url)
  expect(weeklyReview(store, 8 * 86400000).productActions).toHaveLength(0)
})
