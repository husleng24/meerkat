import type { ReleaseStatus, StorySummary, Store } from '../core/ports/store'
import type { ProductId } from '../core/domain/product'
import type { PendingStoryUpdate, StoryUpdateInfo } from '../core/domain/story'
import type { Story } from '../core/domain/types'
import { releaseLookup, unverifiedScan } from './release-state'

/** Only annotate the original release. A correction can cite a different version's notes. */
function pendingReleases(product: ProductId, pending: PendingStoryUpdate[], lookup: ReturnType<typeof releaseLookup>) {
  return pending.map((update): PendingStoryUpdate => {
    if (update.kind !== 'progress') return update
    const reference = update.evidence.release ?? { releaseId: update.targetId, url: update.evidence.url }
    const latest = lookup(product, reference)
    if (latest?.revision) return { ...update, releaseChange: latest.revision.withdrawn ? 'withdrawn' : 'corrected' }
    return latest?.row.phase === 'stable' ? update : { ...update, releaseChange: 'unknown' }
  })
}

/** Keep older pending pages consistent with the preview without acknowledging them. */
export function pendingProgressPage(store: Store, id: string, offset: number) {
  const pending = store.stories.pendingPage(id, offset)
  const product = store.stories.get(id)?.productId
  return product ? pendingReleases(product, pending, releaseLookup(store)) : pending
}

/** Project shared release facts and scan gaps without changing earlier checks or evidence. */
export function listStoryProgress(store: Store): StorySummary[] {
  const scans = new Map<ProductId, ReleaseStatus | undefined>()
  const lookup = releaseLookup(store)
  return store.stories.summaries().map(story => {
    const { productId, check } = story
    if (!productId) return story
    const result = { ...story, pending: pendingReleases(productId, story.pending, lookup) }
    if (story.status !== 'active' || story.coverageWarning || check?.verifiedAt === undefined) return result
    if (!scans.has(productId)) scans.set(productId, store.stories.releaseStatus(productId))
    if (!unverifiedScan(scans.get(productId), check.verifiedAt)) return result
    return { ...result, coverageWarning: '本主题尚未核实最新的官方发布记录，请重新检查主题' }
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
  const quietSummary = complete.length > 0 && complete.length === immediate.length && !count
    ? '暂无待看进展' : undefined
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
  } else if (quietSummary) summary.push(quietSummary)
  return { pending, gaps, quietSummary, details: [...gaps, ...waiting, ...complete], summary: summary.join(' · '), active: active.length }
}

export const releaseChangeLabels = { withdrawn: '后已撤回', corrected: '后已更正', unknown: '现状待核' }

/** A correction may cite another release, so its headline must identify the corrected version. */
export function progressHeadline(story: Story, update: StoryUpdateInfo) {
  const { title, summary } = update.evidence
  if (story.productId) {
    if (update.kind === 'correction') return story.title + ' ' + update.reason
    return title + ' 正式发布' + (update.releaseChange ? ' · ' + releaseChangeLabels[update.releaseChange] : '')
  }
  // At a stable URL the title often stays fixed while the publisher revises the body.
  if (summary && summary !== title && (title === story.title || update.previous === title || update.previous.startsWith(title + ' · '))) {
    const excerpt = summary.length > 100 ? summary.slice(0, 100) + '…' : summary
    return title + ' · ' + excerpt
  }
  return title
}
