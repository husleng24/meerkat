import type { StorySummary, Store } from '../core/ports/store'
import type { StoryUpdateInfo } from '../core/domain/story'
import type { Story } from '../core/domain/types'

type Scan = ReturnType<Store['stories']['releaseStatus']>

/** A shared product scan can postdate the last check of this specific topic. */
export function unverifiedScan(scan: Scan, verifiedAt: number) {
  return !!scan && (!!scan.warning || !!scan.historyWarning || scan.batchId > verifiedAt)
}

/** Project shared scan gaps without changing the recorded result of an earlier check. */
export function listStoryProgress(store: Store): StorySummary[] {
  const scans = new Map<string, Scan>()
  return store.stories.summaries().map(story => {
    const { productId, check } = story
    if (!productId || story.status !== 'active' || story.coverageWarning || check?.verifiedAt === undefined) return story
    if (!scans.has(productId)) scans.set(productId, store.stories.releaseStatus(productId))
    if (!unverifiedScan(scans.get(productId), check.verifiedAt)) return story
    return { ...story, coverageWarning: '本主题尚未核实最新的官方发布记录，请重新检查主题' }
  })
}

/** Product checks advance to the start of a scan. Article checks use the observation time. */
export function checkState({ check, productId, coverageWarning }: Story) {
  if (coverageWarning) return 'incomplete'
  if (!check) return 'waiting'
  if (check.outcome === 'noJudgment' || check.outcome === 'unsupported' || check.outcome === 'unverified' ||
      !check.total || check.covered !== check.total || check.verifiedAt === undefined ||
      (!productId && check.verifiedAt !== check.at)) return 'incomplete'
  return 'complete'
}

/** Pending changes retain their original delivery mode even after pausing or changing a watch. */
export function topicProgress(stories: StorySummary[], topicId: string) {
  const topic = stories.filter(s => s.topicId === topicId)
  const active = topic.filter(s => s.status === 'active')
  const immediate = active.filter(s => s.watch && s.watch.mode !== 'weekly')
  const pending = topic.filter(s => s.pendingCount > 0).sort((a, b) => b.pending[0].batchId - a.pending[0].batchId)
  const checks = { incomplete: [] as StorySummary[], waiting: [] as StorySummary[], complete: [] as StorySummary[] }
  for (const story of immediate) checks[checkState(story)].push(story)
  const { incomplete: gaps, waiting, complete } = checks
  const summary: string[] = []
  const count = pending.reduce((sum, s) => sum + s.pendingCount, 0)
  if (count) summary.push(count + ' 条进展待看')
  if (complete.length) summary.push(complete.length + ' 项已检查')
  if (waiting.length) summary.push(waiting.length + ' 项尚未检查')
  if (gaps.length) summary.push(gaps.length + ' 项检查不完整')
  if (!immediate.length) {
    const weekly = active.filter(s => s.watch?.mode === 'weekly').length
    if (weekly) summary.push(weekly + ' 项每周汇总')
    if (active.length > weekly) summary.push((active.length - weekly) + ' 项关键词跟踪')
    if (topic.some(s => s.status === 'paused')) summary.push('有跟踪已暂停')
    if (!summary.length) summary.push('暂无跟踪')
  } else if (!count && !waiting.length && !gaps.length) summary.push('暂无待看进展')
  return { pending, gaps, details: [...gaps, ...waiting, ...complete], summary: summary.join(' · '), active: active.length }
}

/** A correction may cite another release, so its headline must identify the corrected version. */
export function progressHeadline(story: Story, update: StoryUpdateInfo) {
  const { title, summary } = update.evidence
  if (story.productId) return update.kind === 'correction' ? story.title + ' ' + update.reason : title + ' 正式发布'
  // At a stable URL the title often stays fixed while the publisher revises the body.
  if (summary && summary !== title && (title === story.title || update.previous === title || update.previous.startsWith(title + ' · '))) {
    const excerpt = summary.length > 100 ? summary.slice(0, 100) + '…' : summary
    return title + ' · ' + excerpt
  }
  return title
}
