import { afterEach, beforeEach, expect, it } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { configureWatch, refreshStories, setStoryStatus, startWatch } from '../src/app/story-tracking'
import { listStoryProgress, topicProgress } from '../src/app/story-progress'
import type { StoryBatch } from '../src/app/story-tracking'
import type { Item } from '../src/core/domain/types'

let store: ReturnType<typeof createMemoryStore>
let id: string
let start: number
const origin = { sourceId: 'official', name: '官方公告', ok: true }
const other = { sourceId: 'forum', name: '社区', ok: true }
const seed = 'Orbit 计划支持自托管 SAML 登录'
const release = 'Orbit 3.8 自托管正式版已支持 SAML 登录'
const watch = { mode: 'condition', condition: '自托管正式版支持 SAML' } as const

function report(id: string, title: string, fetchedAt: number, sourceId = origin.sourceId): Item {
  return { id, title, sourceId, fetchedAt, summary: '', url: 'https://example.org/' + id,
    bucket: 'product', score: 10, formulaVersion: 1, alsoIn: [] }
}

beforeEach(() => {
  store = createMemoryStore()
  for (const { sourceId, name } of [origin, other]) {
    store.sources.upsert({ id: sourceId, name, kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
  }
  store.topics.setSources('ai', [origin.sourceId, other.sourceId])
  store.items.upsertMany([report('base', seed, Date.now() - 2000)])
  id = startWatch(store, { topicId: 'ai', itemId: 'base', watch }).storyId!
  start = store.stories.get(id)!.createdAt
})

afterEach(() => store.close())

function check(t: number, stats: StoryBatch['sourceStats'], reports: Item[] = []) {
  const now = start + t
  const itemIds = store.items.recordCollection(reports, reports, now)
  refreshStories(store, { topicId: 'ai', now, observedAt: now + 1, itemIds, sourceStats: stats })
  return store.stories.get(id)!
}

function judgment(note: string) {
  store.decisions.upsert({ itemId: 'base', note, createdAt: start, updatedAt: start })
}

it('只有版本号的条目无法确定跟踪对象，来源正常也不能证明没有进展', () => {
  store.items.upsertMany([report('version', 'v2.0', start - 1)])
  id = startWatch(store, { topicId: 'ai', itemId: 'version', watch: { mode: 'progress' } }).storyId!
  start = store.stories.get(id)!.createdAt
  const result = check(1, [origin], [report('patch', 'v2.1', start + 1)])
  expect(result.check).toMatchObject({ covered: 1, total: 1, outcome: 'unsupported' })
  expect(result.check?.verifiedAt).toBeUndefined()
  expect(result.coverageWarning).toBeUndefined()
  expect(topicProgress(listStoryProgress(store), 'ai').gaps.map(story => story.id)).toEqual([id])
  expect(store.stories.updates(id)).toEqual([])
})

it('每条跟踪只检查自己的来源，失败、迟到、暂停均不推进上次有效检查', () => {
  const failed = { ...origin, ok: false }
  const first = check(1, [origin, { ...other, ok: false }])
  expect(first.coverageWarning).toBeUndefined()
  expect(first.check).toMatchObject({ at: start + 2, verifiedAt: start + 2, outcome: 'noReport', covered: 1, total: 1 })
  const gap = check(4, [failed])
  expect(gap.coverageWarning).toContain(origin.name)
  expect(gap.check).toMatchObject({ at: start + 5, verifiedAt: start + 2, covered: 0, outcome: 'unverified' })
  expect(check(4, [origin]).check).toEqual(gap.check)
  expect(check(2, [origin]).check).toEqual(gap.check)
  setStoryStatus(store, id, 'paused')
  expect(check(6, [origin]).check).toEqual(gap.check)
  setStoryStatus(store, id, 'active')
  const recovered = check(8, [origin])
  expect(recovered.coverageWarning).toBeUndefined()
  expect(store.stories.summaries()[0]?.check).toMatchObject({ verifiedAt: start + 9, outcome: 'noReport' })
})

it('无法核实覆盖时不宣称已经查全，其他来源的实质进展仍可见', () => {
  for (const [i, stats] of [undefined, [], [{ name: origin.name, ok: true }]].entries()) {
    const result = check(i + 1, stats)
    expect(result.check?.outcome).toBe('unverified')
    expect(result.check?.verifiedAt).toBeUndefined()
  }
  const changed = check(5, [other], [report('new', release, start + 5, other.sourceId)])
  expect(changed.coverageWarning).toContain('未参与')
  expect(changed.check?.outcome).toBe('progress')
  expect(changed.check?.verifiedAt).toBeUndefined()
  expect(store.stories.updates(id)).toHaveLength(1)
  store.stories.update(id, { members: [] })
  expect(store.stories.get(id)?.check).toBeUndefined()
  expect(check(7, [origin]).check?.outcome).toBe('unverified')
})

it('关键来源只约束覆盖判断，重设范围清除旧警告与有效时间，恢复默认后重新核对原始来源', () => {
  expect(check(1, [origin]).check?.verifiedAt).toBe(start + 2)
  const configure = (...criticalSourceIds: string[]) => {
    expect(configureWatch(store, id, { ...watch, criticalSourceIds }).ok).toBe(true)
    return store.stories.get(id)!
  }
  expect(configure(other.sourceId).check).toBeUndefined()
  const partial = check(2, [origin, { ...other, ok: false }], [report('news', release, start + 2)])
  expect(partial.coverageWarning).toContain(other.name)
  expect(partial.check).toMatchObject({ outcome: 'progress', covered: 0, total: 1 })
  expect(partial.check?.verifiedAt).toBeUndefined()
  expect(store.stories.updates(id)).toMatchObject([{ basis: partial.check?.basis, evidence: { sourceId: origin.sourceId } }])
  expect(configure(other.sourceId, other.sourceId).check).toEqual(partial.check)
  const full = check(3, [{ ...origin, ok: false }, other])
  expect(full.coverageWarning).toBeUndefined()
  expect(full.check).toMatchObject({ verifiedAt: start + 4, covered: 1, total: 1 })
  const missing = check(4, [origin])
  expect(missing.coverageWarning).toContain('关键来源「社区」未参与')
  expect(missing.check?.verifiedAt).toBe(start + 4)
  const reset = configure()
  expect(reset.check).toBeUndefined()
  expect(reset.coverageWarning).toBeUndefined()
  expect(store.stories.summaries()[0]?.updates[0]?.basisStatus).toBe('changed')
  const original = check(5, [other])
  expect(original.coverageWarning).toContain('原始来源「官方公告」未参与')
  expect(original.check?.verifiedAt).toBeUndefined()
  expect(check(6, [origin]).check).toMatchObject({ outcome: 'noReport', verifiedAt: start + 7 })
})

it('静默原因来自实际比较，区分证据不足、条件未达、重复与同轮进展', () => {
  function observe(t: number, ...titles: string[]) {
    const reports = titles.map((title, i) => report(t + '-' + i, title, start + t))
    return check(t, [origin], reports).check?.outcome
  }
  expect(observe(1, seed)).toBe('insufficient')
  expect(observe(2, 'Orbit 自托管版开放 SAML 测试')).toBe('belowThreshold')
  expect(observe(3, seed, release)).toBe('progress')
  expect(observe(4, release)).toBe('unchanged')
  expect(check(5, [origin], [report('3-1', release, start + 5)]).check?.outcome).toBe('unchanged')
  expect(store.stories.updates(id)).toHaveLength(1)
  expect(configureWatch(store, id, watch).ok).toBe(true)
  expect(store.stories.get(id)?.check?.outcome).toBe('unchanged')
  expect(configureWatch(store, id, { mode: 'weekly' }).ok).toBe(true)
  expect(store.stories.get(id)?.check).toBeUndefined()
  expect(check(6, []).check?.verifiedAt).toBeUndefined()
})

it('反证模式随判断变化失效，缺失或无法解析的判断不能视为有效检查', () => {
  judgment('Orbit 自托管版还不支持 SAML')
  expect(configureWatch(store, id, { mode: 'counter' }).ok).toBe(true)
  expect(check(1, [origin]).check?.verifiedAt).toBe(start + 2)
  judgment('继续关注')
  expect(store.stories.summaries()[0]?.check).toBeUndefined()
  expect(check(2, [origin]).check?.outcome).toBe('unsupported')
  expect(store.stories.get(id)?.check?.verifiedAt).toBeUndefined()
  const summary = () => topicProgress(listStoryProgress(store), 'ai').summary
  expect(summary()).toBe('1 项检查不完整')
  judgment('Orbit 自托管版还不支持 SAML')
  expect(summary()).toBe('1 项尚未检查')
  expect(store.stories.get(id)?.coverageWarning).toBeUndefined()
  expect(check(3, [origin]).check?.verifiedAt).toBe(start + 4)
  expect(summary()).toBe('1 项已检查 · 暂无待看进展')
  judgment('继续关注')
  expect(check(4, [origin]).check?.outcome).toBe('unsupported')
  store.decisions.remove('base')
  expect(summary()).toBe('1 项尚未检查')
  expect(check(5, [origin]).check?.outcome).toBe('noJudgment')
  expect(store.stories.get(id)?.check?.verifiedAt).toBeUndefined()
  expect(summary()).toBe('1 项检查不完整')
})

it('修改反证判断只使规则结论失效，真实来源故障保留至下次采集', () => {
  judgment('继续关注')
  expect(configureWatch(store, id, { mode: 'counter' }).ok).toBe(true)
  const gap = check(1, [{ ...origin, ok: false }])
  expect(gap.check?.outcome).toBe('unsupported')
  expect(gap.coverageWarning).toContain(origin.name)
  expect(gap.coverageWarning).not.toContain('跟踪对象')
  judgment('Orbit 自托管版还不支持 SAML')
  const status = topicProgress(listStoryProgress(store), 'ai')
  expect(status.gaps[0]?.coverageWarning).toEqual(gap.coverageWarning)
  expect(status.gaps[0]?.check).toBeUndefined()
  expect(check(2, [origin]).coverageWarning).toBeUndefined()
})

it('旧版保存的规则警告与来源问题分离，独立的写入失败不随判断消失', () => {
  judgment('继续关注')
  expect(configureWatch(store, id, { mode: 'counter' }).ok).toBe(true)
  check(1, [origin])
  const legacy = '无法核对跟踪对象或提醒条件，请检查目标和设置'
  store.stories.update(id, { coverageWarning: legacy })
  expect(store.stories.get(id)?.check?.outcome).toBe('unsupported')
  expect(store.stories.get(id)?.coverageWarning).toBeUndefined()
  judgment('Orbit 自托管版还不支持 SAML')
  expect(store.stories.list()[0]?.coverageWarning).toBeUndefined()
  const failure = '本轮跟踪结果未能保存，检查尚未完成'
  store.stories.update(id, { coverageWarning: failure })
  expect(store.stories.summaries()[0]?.coverageWarning).toBe(failure)
  expect(check(2, [origin]).coverageWarning).toBeUndefined()
})
