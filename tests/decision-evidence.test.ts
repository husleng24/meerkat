import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { officialExamples } from '../scripts/evaluate-rechecks'
import { createStore } from '../src/adapters/store-sqlite/store'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { releaseRequest } from '../src/app/product-check'
import { refreshStories } from '../src/app/story-tracking'
import { productRecheck, reviewProduct } from '../src/app/review-product'
import { weeklyReview } from '../src/app/weekly-review'
import { defaultPreference } from '../src/core/domain/recheck'
import type { ReleaseRecord } from '../src/core/domain/product'

const { cloud, events, patch, latest, ga } = officialExamples
const target = { topicId: 'ai', productId: 'claude-code' } as const
const prefs = { ...defaultPreference, condition: 'mcp-skills' as const, environment: '非交互_ENV', version: '2.1.347' }
const day = (n: number) => Date.UTC(2026, 11, n, 0, 30)
// Publication facts from PRODUCT-REPLAY.html. Maintenance summaries are synthetic.
function maintenance(n: number, releaseId: string, iso: string) {
  const tag = 'v2.1.' + n
  return { ...patch, tag, releaseId, publishedAt: Date.parse(iso), title: tag, url: patch.url.replace(patch.tag, tag) }
}
const first = maintenance(348, '483562779', '2026-12-15T20:07:02Z')
const next = maintenance(352, '486557951', '2026-12-17T18:35:15Z')

function tracking() {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  const file = join(dir, 'meerkat.db')
  let store = createStore(file)
  onTestFinished(() => { store.close(); rmSync(dir, { recursive: true }) })
  const token = previewProduct(store, target, day(15)).token
  const started = startProduct(store, { ...target, token }, day(15))
  if (!started.ok) throw Error(started.error)
  const id = started.storyId
  const source = store.sources.list()[0]!
  const view = () => productRecheck(store, id)!
  const key = () => ({ id, token: view().token })
  const check = (at: number, records: ReleaseRecord[], warning?: string) => {
    store.stories.recordReleases(target.productId, { records, warning }, at, at + 1)
    return refreshStories(store, { ...target, now: at, observedAt: at + 1, itemIds: [],
      sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })[0]?.updates ?? []
  }
  return { get store() { return store }, id, view, key, check,
    restart() { store.close(); store = createStore(file) },
    revisits: () => releaseRequest(store, target.productId, [source])!.revisit }
}

it('连续检查分开三个起点，失败不推进，用户修改条件不算新版本，手选原文与规则分开恢复', () => {
  const t = tracking()
  const { view, key, check, id } = t
  expect(view().sinceAction).toBeUndefined()
  expect(reviewProduct(t.store, { ...key(), preference: prefs }).ok).toBe(true)
  check(day(16), [first, cloud])
  expect(reviewProduct(t.store, { ...key(), disposition: 'wait', note: '暂不升级' }, day(16) + 2).ok).toBe(true)
  expect(check(day(17), [latest, patch, events])).toMatchObject([{ subject: { version: latest.tag } }])
  expect(view().sinceCheck).toHaveLength(3)
  expect(view().assessment.state).toBe('unknown')
  check(day(18), [next])
  check(day(19), [ga])
  const current = view()
  expect(current.sinceCheck).toEqual([ga.tag])
  expect(current.sinceAction).toEqual([ga.tag, next.tag, latest.tag, patch.tag, events.tag])
  expect(current.newer).toHaveLength(6)
  expect(current.lastAction?.basis).toMatchObject({ tag: cloud.tag, quote: expect.stringContaining('cloud'), manual: false })
  expect(current.assessment).toMatchObject({ state: 'unknown', evidence: { tag: ga.tag } })
  expect(current.preferenceChanged).toBe(false)
  const preference = { ...prefs, requirement: '兼容_TEST' }
  expect(reviewProduct(t.store, { ...key(), preference }).ok).toBe(true)
  expect(view().preferenceChanged).toBe(true)
  expect(view().sinceAction).toEqual(current.sinceAction)
  check(day(19) + 10, [], '缺页')
  expect(view()).toMatchObject({ gap: true, verifiedAt: day(19) })
  expect(view().sinceCheck).toBeUndefined()
  check(day(19) + 20, [ga])
  expect(view().sinceCheck).toEqual([])
  expect(view().gap).toBe(false)
  const input = { ...key(), disposition: 'retest' as const, note: '隔离_NOTE', releaseId: events.releaseId }
  const at = day(19) + 25
  expect(reviewProduct(t.store, { ...input, releaseId: 'foreign' }, at).ok).toBe(false)
  expect(reviewProduct(t.store, input, at).ok).toBe(true)
  expect(reviewProduct(t.store, { ...input, disposition: 'dismiss' }, at).ok).toBe(false)
  expect(t.store.stories.summaries()[0]?.pendingCount).toBe(4)
  expect(t.store.stories.markUpdateRead(t.store.stories.pendingPage(id, 0)[0]!)).toBe(true)
  t.restart()
  expect(view().sinceAction).toEqual([])
  const actions = weeklyReview(t.store, at).productActions
  expect(actions.map(a => a.disposition)).toEqual(['retest', 'wait'])
  expect(actions[0]).toMatchObject({ note: input.note, assessment: { state: 'unknown', evidence: { tag: ga.tag } },
    basis: { tag: events.tag, quote: events.summary, url: events.url, publishedAt: events.publishedAt, manual: true } })
  expect(view().publicText).toContain(events.summary)
  expect(view().publicText).toContain('部署环境')
  expect(view().publicText).not.toMatch(/_ENV|_TEST|_NOTE/)
})

it.each([
  ['withdrawn', 'This release has been withdrawn.'],
  ['corrected', 'Correction: The original notes were incorrect.']
])('手选开启前的历史，变更、%s、过期采集、重复和重启都不改写或重复通知', (kind, summary) => {
  const t = tracking()
  const { view, key, check, id } = t
  check(day(16), [cloud])
  expect(t.revisits()).not.toContain(cloud.releaseId)
  const input = { ...key(), releaseId: cloud.releaseId, disposition: 'wait' as const, note: '人工待核' }
  expect(reviewProduct(t.store, input, day(16) + 2).ok).toBe(true)
  expect(t.revisits()).toContain(cloud.releaseId)
  const edited = { ...cloud, summary: 'Read the installation guide.', revisedAt: day(17) }
  expect(check(day(17), [edited])).toEqual([])
  expect(view().changes).toMatchObject([{ kind: 'edited', quote: edited.summary }])
  expect(view().publicText).not.toContain(cloud.summary)
  const correction = { ...edited, revisedAt: day(18), summary }
  expect(check(day(18), [correction])).toMatchObject([{ kind: 'correction' }])
  expect(check(day(17) + 5, [edited])).toEqual([])
  expect(check(day(18) + 5, [edited])).toEqual([])
  t.restart()
  expect(check(day(19), [correction])).toEqual([])
  expect(t.store.stories.releaseUpdates(id)).toHaveLength(1)
  const [action] = weeklyReview(t.store, day(19)).productActions
  expect(action?.basis?.quote).toBe(cloud.summary)
  expect(action?.changes).toMatchObject([{ kind, quote: summary }])
  expect(view().publicText).not.toContain(cloud.summary)
  expect(view().choices).toHaveLength(0)
})

it('同一毫秒两次确认相同内容后，迟到的重复请求和旧选择都不能再写入', () => {
  const { store, key, check } = tracking()
  check(day(16), [first, cloud])
  const now = day(16) + 2
  const choice = { disposition: 'wait' as const, note: '查看下一版' }
  expect(reviewProduct(store, { ...key(), ...choice }, now).ok).toBe(true)
  const second = { ...key(), ...choice }
  expect(reviewProduct(store, second, now).ok).toBe(true)
  expect(reviewProduct(store, second, now + 1).ok).toBe(false)
  expect(reviewProduct(store, { ...key(), disposition: 'retest', note: '小范围重测' }, now + 2).ok).toBe(true)
  expect(reviewProduct(store, second, now + 3).ok).toBe(false)
  expect(weeklyReview(store, now + 4).productActions.map(a => a.disposition)).toEqual(['retest', 'wait', 'wait'])
})

it('条件改回旧值仍拒绝第一次编辑发出的迟到请求', () => {
  const { store, key, view } = tracking()
  expect(reviewProduct(store, { ...key(), preference: prefs }).ok).toBe(true)
  const stale = { ...key(), preference: { ...prefs, version: '2.1.001' } }
  expect(reviewProduct(store, { ...key(), preference: defaultPreference }).ok).toBe(true)
  expect(reviewProduct(store, { ...key(), preference: prefs }).ok).toBe(true)
  expect(reviewProduct(store, stale).ok).toBe(false)
  expect(view().preference).toEqual(prefs)
})

it('历史回查中断期间确认的正式版，在恢复完整检查后计入一次', () => {
  const t = tracking()
  t.check(day(16), [first])
  const at = day(17)
  const source = t.store.sources.list()[0]!
  t.store.stories.recordReleases(target.productId, { records: [events], historyWarning: '历史复查缺页' }, at, at)
  refreshStories(t.store, { ...target, now: at, itemIds: [],
    sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })
  expect(t.view().verifiedAt).toBe(day(16))
  expect(t.view().sinceCheck).toBeUndefined()
  t.check(day(18), [events, next])
  t.restart()
  expect(t.view().sinceCheck).toEqual([next.tag, events.tag])
  t.check(day(18) + 10, [next])
  expect(t.view().sinceCheck).toEqual([])
})

it('手选较长的发布说明保留适用限制，原标识改名仍匹配修改和撤回', () => {
  const t = tracking()
  const summary = 'A'.repeat(365) + ' Only for beta users. ' + 'B'.repeat(170)
  t.check(day(16), [{ ...first, summary }])
  const input = { ...t.key(), releaseId: first.releaseId, disposition: 'wait' as const, note: '' }
  expect(reviewProduct(t.store, input, day(16) + 2).ok).toBe(true)
  expect(t.view().publicText).toContain('Only for beta users.')
  expect(t.view().publicText).toContain('节选')
  const renamed = { ...events, releaseId: first.releaseId }
  t.check(day(17), [renamed])
  expect(t.view().changes).toMatchObject([{ kind: 'edited', url: renamed.url }])
  expect(t.view().publicText).toContain(renamed.url)
  t.check(day(18), [{ ...renamed, summary: 'This release has been withdrawn.' }])
  t.restart()
  const [action] = weeklyReview(t.store, day(18)).productActions
  expect(action?.basis?.url).toEqual(first.url)
  expect(action?.changes).toMatchObject([{ kind: 'withdrawn', url: renamed.url }])
  expect(t.view().publicText).toContain('withdrawn')
  expect(t.view().publicText).not.toContain('Only for beta users.')
})

it('两个窗口的保存回执逆序抵达，重读仍以最新确认的决定为准', async () => {
  const t = tracking()
  t.check(day(16), [first, cloud])
  const now = day(16) + 2
  const command = { ...t.key(), disposition: 'wait' as const, note: '尚未核实' }
  const initial = reviewProduct(t.store, command, now)
  let deliver!: () => void
  const delayed = new Promise<typeof initial>(resolve => { deliver = () => resolve(initial) })
  const latest = await Promise.resolve(reviewProduct(t.store, {
    ...t.key(), disposition: 'retest', note: '改为隔离重测', releaseId: cloud.releaseId
  }, now + 1))
  expect(latest.ok).toBe(true)
  deliver()
  expect((await delayed).ok).toBe(true)
  expect(reviewProduct(t.store, command, now + 2).ok).toBe(false)
  t.restart()
  expect(t.view().lastAction).toMatchObject({ disposition: 'retest', note: '改为隔离重测', basis: { manual: true } })
  expect(weeklyReview(t.store, now + 3).productActions.map(row => row.disposition)).toEqual(['retest', 'wait'])
})
