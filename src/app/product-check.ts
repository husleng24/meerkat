import type { CheckSnapshot } from '../core/domain/check-history'
import { releaseStamp, releaseStage, trustedRelease } from './release-evidence'
import { productForSource, PRODUCTS, type ProductId, type ReleaseObservation } from '../core/domain/product'
import { evaluateReleases, releaseReferences, releasesToRevisit } from '../core/domain/product-release'
import type { Source, Story, StoryCheck, StoryUpdate } from '../core/domain/types'
import type { FetchContext } from '../core/ports/fetcher'
import type { Store } from '../core/ports/store'
import type { StoryBatch } from './story-batch'

/** One official scan covers the earliest outstanding interval across subscribed topics. */
export function releaseRequest(store: Store, productId: ProductId, sources: Source[]): FetchContext['releaseScan'] {
  const ids = new Set(sources.map(s => s.id))
  const watches = store.stories.list('active').filter(s =>
    s.productId === productId && store.topics.sourceIds(s.topicId).some(id => ids.has(id)))
  if (!watches.length) return
  const since = Math.min(...watches.map(s => s.check?.verifiedAt ?? s.createdAt))
  const cursor = store.stories.releaseStatus(productId)?.cursor
  const history = store.stories.releaseHistory(productId)
  const references = releaseReferences(history, watches.flatMap(w => store.stories.releaseUpdates(w.id)),
    watches.flatMap(w => store.rechecks.citations(w.id)))
  const revisit = releasesToRevisit(history, [...references.keys()])
  return { productId, since, cursor, revisit }
}

function releaseEvidence(productId: ProductId, source: Source, record: ReleaseObservation) {
  const product = PRODUCTS[productId]
  return {
    itemId: 'release:' + productId + ':' + record.releaseId, title: product.name + ' ' + record.tag,
    sourceId: source.id, sourceName: source.name, url: record.url, summary: record.summary,
    publishedAt: record.publishedAt, observedAt: record.observedAt, release: record
  }
}

// Source errors can include request details. Keep only the HTTP status in a user's history.
function httpStatus(note?: string) {
  const status = note?.match(/\bHTTP\s+([45]\d{2})\b/i)?.[1]
  return status ? '（HTTP ' + status + '）' : ''
}

function checkedMaterials(
  product: ProductId, observed: string[], decision: ReturnType<typeof evaluateReleases>, updates: StoryUpdate[], since: number
) {
  // A previously collected release can be announced after an interrupted scan.
  // Keep evidence for actual changes first, then include this scan's other observations.
  const ids = new Set<string>()
  for (const { evidence } of updates) {
    if (evidence.release) ids.add(evidence.release.releaseId)
    for (const row of evidence.releaseBatch ?? []) ids.add(row.releaseId)
  }
  for (const id of observed) ids.add(id)
  const current = new Map(decision.current.map(entry => [entry.row.releaseId, entry]))
  const references: CheckSnapshot['references'] = []
  let previews = 0, old = 0
  for (const key of ids) {
    const entry = current.get(key)
    if (!entry) continue
    const { row, publishedAt } = entry
    if (row.phase === 'prerelease') previews++
    if (publishedAt !== undefined && publishedAt < since) old++
    if (references.length >= 16 || !trustedRelease(product, entry)) continue
    references.push({ key, tag: row.tag, stage: releaseStage(entry), stamp: releaseStamp(row), publishedAt })
  }
  const changes = new Set(updates.map(u => u.kind === 'progress' ? '发现新正式版' : '发现更正或撤回'))
  const reason = changes.size ? [...changes].join('、')
    : !ids.size ? '本次未发现发布记录' : previews === ids.size ? '本次仅见预发布'
      : old === ids.size ? '本次仅见开启前的发布' : '未发现需要新提醒的进展'
  return { references, omitted: ids.size - references.length, reason }
}

/** An official observation is only proof of coverage for the matching source in this batch. */
export function checkProduct(store: Store, story: Story, productId: ProductId, batch: StoryBatch) {
  const status = store.stories.releaseStatus(productId)
  const members = store.topics.sourceIds(story.topicId)
  const sources = store.sources.list().filter(s => s.enabled && members.includes(s.id) && productForSource(s) === productId)
  const source = sources.find(s => batch.sourceStats?.some(stat => stat.sourceId === s.id && stat.ok))
  const at = batch.observedAt ?? batch.now
  const check: StoryCheck = {
    at, basis: story.check?.basis ?? store.stories.basis(story.id), verifiedAt: story.check?.verifiedAt,
    total: 1, covered: 0, outcome: 'unverified'
  }
  const updates: StoryUpdate[] = []
  function result(gap: string, materials?: ReturnType<typeof checkedMaterials>) {
    const history: Omit<CheckSnapshot, 'reminded'> = {
      batchId: batch.now, at, since: story.check?.verifiedAt ?? story.createdAt, verifiedAt: check.verifiedAt,
      complete: !gap, gap: gap || undefined,
      progress: updates.filter(u => u.kind === 'progress').length,
      corrections: updates.filter(u => u.kind === 'correction').length,
      references: materials?.references ?? [], omitted: materials?.omitted ?? 0,
      reason: !materials || (gap && !updates.length) ? '本次未能完整核实' : materials.reason
    }
    return { check, added: [], updates, history, coverageWarning: gap }
  }
  if (!source) {
    const failure = batch.sourceStats?.find(stat => sources.some(s => s.id === stat.sourceId))
    const reason = failure ? '采集失败' + httpStatus(failure.note) + '，请重新检查主题' :
      !sources.length ? '未启用或已移出主题，请恢复主题中的官方源' : '未参与检查，请核对主题来源'
    return result(PRODUCTS[productId].name + ' 官方发布源' + reason)
  }
  if (status?.batchId !== batch.now || status.observedAt < story.createdAt) {
    return result('缺少本轮的官方发布记录，等待下次检查')
  }

  const prior = store.stories.releaseUpdates(story.id)
  const decision = evaluateReleases(store.stories.releaseHistory(productId), prior, story.createdAt, store.rechecks.citations(story.id))
  const common = { storyId: story.id, batchId: batch.now, at }
  for (const { target, evidence, withdrawn, statement } of decision.corrections) {
    updates.push({
      ...common, kind: 'correction', targetId: target.releaseId, subject: { action: 'release', version: target.tag },
      previous: PRODUCTS[productId].name + ' ' + target.tag + ' 正式发布',
      reason: target.tag + (withdrawn ? ' 已被官方撤回' : ' 发布信息已更正'),
      evidence: { ...releaseEvidence(productId, source, evidence), summary: statement }
    })
  }
  const { latest, promoted, uncertain } = decision
  if (!status.warning && latest) {
    const previous = prior.findLast(u => u.kind === 'progress')
    updates.push({
      ...common, kind: 'progress', targetId: latest.releaseId, subject: { action: 'release', version: latest.tag },
      previous: previous ? '上次提醒：' + previous.evidence.title : '开启跟踪后首次确认正式发布',
      reason: promoted ? '本轮确认转为正式版' : '最近正式发布',
      evidence: {
        ...releaseEvidence(productId, source, latest),
        publishedAt: decision.publishedAt, releaseBatch: decision.batch
      }
    })
  }
  const warning = [
    status.warning && '发布列表检查不完整' + httpStatus(status.warning),
    status.historyWarning && '历史回查不完整' + httpStatus(status.historyWarning),
    uncertain ? '最新正式发布时间待核，暂缓新版提醒' : '']
    .filter(Boolean).join('。')
  check.covered = status.warning || status.historyWarning ? 0 : 1
  if (!warning) {
    check.previousVerifiedAt = check.verifiedAt ?? story.createdAt
    check.verifiedAt = batch.now
  }
  if (updates.length) check.outcome = 'progress'
  else if (uncertain) check.outcome = 'insufficient'
  else if (!warning) check.outcome = decision.history.length ? 'unchanged' : 'noReport'
  return result(warning, checkedMaterials(productId, store.checks.observed(productId, batch.now), decision, updates, story.createdAt))
}
