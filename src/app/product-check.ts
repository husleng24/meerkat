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
  const result = { check, added: [], updates }
  if (!source) {
    const failure = batch.sourceStats?.find(stat => sources.some(s => s.id === stat.sourceId))
    const reason = failure ? '采集失败，' + (failure.note || '下次采集时重试') : '未参与检查，请核对主题来源'
    return { ...result, coverageWarning: PRODUCTS[productId].name + ' 官方发布源' + reason }
  }
  if (status?.batchId !== batch.now || status.observedAt < story.createdAt) {
    return { ...result, coverageWarning: '缺少本轮的官方发布记录，等待下次检查' }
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
  const warning = [status.warning, status.historyWarning, uncertain ? '最新正式发布时间待核，暂缓新版提醒' : '']
    .filter(Boolean).join('。')
  check.covered = status.warning || status.historyWarning ? 0 : 1
  if (!warning) {
    check.previousVerifiedAt = check.verifiedAt ?? story.createdAt
    check.verifiedAt = batch.now
  }
  if (updates.length) check.outcome = 'progress'
  else if (uncertain) check.outcome = 'insufficient'
  else if (!warning) check.outcome = decision.history.length ? 'unchanged' : 'noReport'
  return { ...result, coverageWarning: warning }
}
