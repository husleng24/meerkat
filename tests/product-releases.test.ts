import { expect, it } from 'vitest'
import { evaluateReleases, releasesToRevisit } from '../src/core/domain/product-release'
import { isProductTag, productForSource, type ReleaseObservation } from '../src/core/domain/product'
import type { StoryUpdate } from '../src/core/domain/types'

function released(tag: string, time: number, changes: Partial<ReleaseObservation> = {}): ReleaseObservation {
  return { releaseId: tag, tag, phase: 'stable', title: tag, summary: '', publishedAt: time,
    observedAt: time, lastObservedAt: time, url: 'https://github.com/anthropics/claude-code/releases/tag/' + tag, ...changes }
}

function notified(release: ReleaseObservation, at = release.observedAt): StoryUpdate {
  return { kind: 'progress', reason: '', previous: '', storyId: 'w', batchId: at, at,
    evidence: { ...release, release, itemId: release.releaseId, sourceName: '官方' } }
}

function check(records: ReleaseObservation[], previous: StoryUpdate[] = []) {
  return evaluateReleases(records, previous, 10)
}

it('官方订阅按真实仓库识别，标签限于对应产品', () => {
  const feed = (url: string) => productForSource({ kind: 'atom', url })
  expect(feed('https://github.com/Anthropics/Claude-Code/releases.atom')).toBe('claude-code')
  expect(feed('https://github.com/openai/codex/releases.atom')).toBe('codex-cli')
  expect(feed('https://github.com/openai/codex-other/releases.atom')).toBeUndefined()
  expect(feed('https://github.com.example.org/openai/codex/releases.atom')).toBeUndefined()
  expect(isProductTag('codex-cli', 'rust-v0.179.0')).toBe(true)
  expect(isProductTag('codex-cli', 'rust-v0.180.0-alpha.15')).toBe(true)
  expect(isProductTag('codex-cli', 'sdk-v0.179.0')).toBe(false)
  expect(isProductTag('claude-code', 'v2.1.353')).toBe(true)
})

it('只按正式发布时间选择一版，早期发布迟到不再提醒', () => {
  const old = released('v3.0.0', 9)
  const earlier = released('v2.5.0', 11)
  const patch = released('v2.3.9', 12)
  expect(check([old]).latest).toBeUndefined()
  expect(check([patch, old, earlier]).latest?.tag).toBe(patch.tag)
  expect(check([earlier, patch, old], [notified(patch)]).latest).toBeUndefined()
  expect(check([earlier, patch], [notified(patch)]).history).toHaveLength(2)
  expect(check([released('v2.0.9', 12), patch])).toMatchObject({ uncertain: true })
})

it('转正只推断观察区间，无法确认先后时保留证据，后续更晚的正式版正常选出', () => {
  const pre = released('v2.0.0', 5, { phase: 'prerelease', lastObservedAt: 11 })
  const stable = { ...pre, phase: 'stable' as const, observedAt: 13, lastObservedAt: 13 }
  expect(check([pre]).latest).toBeUndefined()
  expect(check([pre, stable]).latest?.tag).toBe(pre.tag)
  expect(check([pre, stable]).history[0]?.publishedAt).toBeUndefined()
  expect(check([{ ...pre, lastObservedAt: 9 }, stable]).uncertain).toBe(true)
  const uncertain = check([pre, released('v2.1.0', 12), stable])
  expect(uncertain.uncertain).toBe(true)
  expect(uncertain.latest).toBeUndefined()
  expect(check([pre, released('v2.1.0', 12), stable, released('v2.2.0', 14)]).latest?.tag).toBe('v2.2.0')
})

it('更正只针对明确的原发布提醒，历史版本撤回不触发，旧版不回退', () => {
  const a = released('v2.0.0', 11)
  const b = released('v2.1.0', 12)
  const withdrawn = { ...b, summary: 'This release has been withdrawn.', observedAt: 13, lastObservedAt: 13 }
  expect(check([b, withdrawn]).latest).toBeUndefined()
  expect(check([a, b, withdrawn]).corrections).toEqual([])
  const report = check([a, b, withdrawn], [notified(b)])
  expect(report.latest).toBeUndefined()
  expect(report.corrections).toHaveLength(1)
  expect(check([a, b, withdrawn], [{ ...notified(b), weekly: true }]).corrections).toEqual([])
  expect(check([b, { ...withdrawn, summary: 'Fixed a typo in the previous release.' }], [notified(b)]).corrections).toHaveLength(0)
})

it('新版本明确撤回旧版时可同时选出本次新发布，普通修复不会生成更正', () => {
  const original = released('v2.0.0', 11)
  const patch = released('v2.1.0', 12, { summary: 'Release v2.0.0 has been withdrawn.' })
  const report = check([original, patch], [notified(original)])
  expect(report.latest?.tag).toBe(patch.tag)
  expect(report.corrections[0]?.target.tag).toBe(original.tag)
  for (const summary of ['Fixed a bug introduced in v2.0.0', 'This release was not withdrawn.', 'Withdrawn support for an old flag',
    'Pulled a dependency from v2.0.0', 'This release withdraws access to v2.0.0', '撤回 v2.0.0 中的测试功能']) {
    expect(check([original, { ...patch, summary }], [notified(original)]).corrections).toEqual([])
  }
})

it('时间补全后移除待核状态，正式发布时间优先于首次观察和修订时间', () => {
  const unknown = released('v2.0.1', 13, { publishedAt: undefined })
  const confirmed = { ...unknown, publishedAt: 11, observedAt: 16, lastObservedAt: 16 }
  expect(check([unknown]).uncertain).toBe(true)
  expect(check([unknown, confirmed]).latest?.tag).toBe(unknown.tag)
  expect(check([unknown, released('v2.0.2', 12), confirmed]).latest?.tag).toBe('v2.0.2')
})

it.each(['This release has been withdrawn.', 'We have withdrawn this release.',
  'This release was withdrawn because it could corrupt files.', '本次发布因严重问题已撤回',
  '官方已撤回本版本', '本次发布已撤回', 'Correction: release notes contained inaccurate instructions'])(
  '明确指向原发布的官方陈述会生成一次更正 · %s', summary => {
    const original = released('v2.0.1', 11)
    const edited = { ...original, summary, observedAt: 12, lastObservedAt: 12 }
    const first = notified(original)
    const { corrections } = check([original, edited], [first])
    expect(corrections).toHaveLength(1)
    const correction = { ...notified(edited), kind: 'correction' as const }
    expect(check([original, edited], [first, correction]).corrections).toHaveLength(0)
  }
)

it('两个批次同一毫秒，后续明确撤回仍进待看，首发时已包含的更正不再发送', () => {
  const original = released('v2.0.1', 11)
  const withdrawn = { ...original, summary: 'This release has been withdrawn.' }
  expect(check([original, withdrawn], [notified(original)]).corrections).toHaveLength(1)
  const initial = { ...original, summary: 'Correction: release notes were updated' }
  expect(check([initial], [notified(initial)]).corrections).toHaveLength(0)
})

it('重建同标签的发布保留原提醒关联，既不重复提醒也不漏掉后续更正', () => {
  const original = released('v2.0.1', 11)
  const rebuilt = released('v2.0.1', 12, { releaseId: 'new' })
  const current = check([original, rebuilt], [notified(original)])
  expect(releasesToRevisit([original, rebuilt], [original.releaseId])).toEqual(['new'])
  expect(current.history).toHaveLength(1)
  expect(current.latest).toBeUndefined()
  const retraction = { ...rebuilt, summary: 'This release has been withdrawn.', observedAt: 13, lastObservedAt: 13 }
  const records = [original, rebuilt, retraction]
  expect(check(records, [notified(original)]).corrections).toHaveLength(1)
  const sent = { ...notified(retraction), kind: 'correction' as const }
  expect(check(records, [notified(original), sent]).corrections).toHaveLength(0)
})

it('可查批次仅含已核实的正式版，排除未决日期、旧分支迟到、撤回及同标签重复', () => {
  const prior = released('v2.0.0', 12)
  const delayed = released('v2.0.1', 11, { observedAt: 19, lastObservedAt: 19 })
  const valid = released('v2.0.2', 14)
  const revised = { ...valid, summary: 'Current notes', observedAt: 15, lastObservedAt: 15 }
  const withdrawn = released('v2.0.3', 16, { summary: 'This release has been withdrawn.' })
  const corrected = released('v2.0.4', 17, { summary: 'Correction: previous instructions were inaccurate.' })
  const preview = released('v2.0.5', 18, { phase: 'prerelease' })
  const unknown = released('v2.0.6', 19, { publishedAt: undefined })
  const latest = released('v1.8.0', 20)
  const records = [prior, valid, revised, withdrawn, corrected, preview, delayed, unknown, latest]
  const report = check(records, [notified(prior)])
  expect(report.latest).toEqual(latest)
  expect(report.batch).toEqual([latest, revised])
  expect(report.active).toEqual([latest, revised, prior, delayed])
  expect(check(records, [notified(prior), notified(latest)]).batch).toEqual([])
})

it('转正区间可归入本批时不误用预发布的旧日期，先后待核时整个批次暂缓', () => {
  const pre = released('v2.0.0', 6, { phase: 'prerelease', lastObservedAt: 11 })
  const promoted = { ...pre, phase: 'stable' as const, observedAt: 13, lastObservedAt: 13 }
  const uncertain = check([pre, released('v2.1.0', 12), promoted])
  expect(uncertain.batch).toEqual([])
  const latest = released('v2.2.0', 14)
  const report = check([pre, promoted, latest])
  expect(report.batch).toEqual([latest, { ...promoted, publishedAt: undefined }])
  expect(report.active).toEqual([latest])
})

it('历史更正可回查，已引用的旧版独立产生更正，撤回不消费另一项正式发布', () => {
  const historical = released('v1.0.0', 1)
  const cited = released('v1.0.1', 2)
  const unlinked = { ...historical, observedAt: 15, summary: 'This release has been withdrawn.' }
  const linked = { ...cited, observedAt: 15, summary: 'Correction: previous instructions were wrong.' }
  const patch = released('v2.0.0', 14)
  const report = evaluateReleases([historical, cited, patch, unlinked, linked], [], 10, [{ url: cited.url, at: 11 }])
  expect(report.latest).toEqual(patch)
  expect(report.revisions.map(r => r.target.tag)).toEqual([historical.tag, cited.tag])
  expect(report.corrections.map(r => r.target.tag)).toEqual([cited.tag])
  expect(evaluateReleases([historical, cited, unlinked, linked], [], 10, [{ url: cited.url, at: 16 }]).corrections).toEqual([])
})
