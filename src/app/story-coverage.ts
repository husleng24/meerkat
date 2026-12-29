import type { ItemOrigins, Story, StoryCheck } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { requestedMembers, targetItemIds } from './story-target'
import { isCurrentStory, requiredSources, type ItemWatchInput } from '../core/domain/story'
import type { StoryBatch } from './story-batch'

interface WatchRequest extends Pick<ItemWatchInput, 'topicId' | 'itemId'> {
  event?: { key: string; items: readonly { id: string }[] }
  allowUncovered?: boolean
  watch?: ItemWatchInput['watch']
}

/** The same policy drives the preview and is rechecked when creating a watch. */
export function watchTopics(store: Store, input: WatchRequest, members = requestedMembers(store, input)) {
  const visible = requiredSources(members)
  const watches = store.stories.list().filter((s) => s.watch && s.members)
  const enabled = new Set(store.sources.list().filter((s) => s.enabled).map((s) => s.id))
  const topics = store.topics.list().map(({ id, name }) => {
    const target = { topicId: id, itemId: input.itemId, eventKey: input.event?.key }
    const watch = watches.find((story) => isCurrentStory(story, target))
    const origins = watch?.members ? requiredSources(watch.members) : visible
    const sources = store.topics.sourceIds(id).filter((source) => enabled.has(source))
    const covered = sources.filter((source) => origins.has(source)).length
    return { id, name, covered, total: origins.size, sourceCount: sources.length }
  })
  const covered = topics.filter((t) => t.covered > 0)
  const suggested = covered.find((t) => t.id === input.topicId) ?? (covered.length === 1 ? covered[0] : undefined)
  return { topics, topicId: suggested?.id ?? '' }
}

/** A suggested alternative is never authorization to move a quick watch to another topic. */
export function watchTopicIssue(store: Store, input: WatchRequest, members?: ItemOrigins[]) {
  const { topics } = watchTopics(store, input, members)
  const topic = topics.find((t) => t.id === input.topicId)
  if (!topic) return { error: '主题已不存在' }
  if (!topic.total) return { error: '原始报道已不存在' }
  const coverage = { topicId: topic.id, topics }
  if (!topic.sourceCount) return { error: '当前主题没有启用的信息源，请先订阅来源或在设置提醒中选择其他主题', coverage }
  if (input.watch === 'quick' && topic.covered !== topic.total) {
    return { error: '当前主题未覆盖全部原始来源，请确认跟踪范围。', coverage }
  }
  if (!topic.covered && !input.allowUncovered) {
    return { error: '当前主题未覆盖原始来源，请在设置提醒中选择覆盖主题，或确认仅跟踪其他来源', coverage }
  }
}

/** Only stable identities in the current collection can prove coverage. */
function watchCoverage(store: Store, story: Story, stats: StoryBatch['sourceStats']) {
  const critical = story.watch?.criticalSourceIds
  const required = requiredSources(story.members ?? store.items.origins(targetItemIds(story)), critical)
  const total = required.size
  if (!stats?.length) return {
    total, covered: 0, coverageWarning: stats ? '没有启用的信息源，暂时无法确认进展' : '缺少本轮来源采集记录'
  }

  const supplied = new Map(stats.flatMap((s) => s.sourceId ? [[s.sourceId, s] as const] : []))
  const covered = [...required].filter((id) => supplied.get(id)?.ok).length
  // Older batches without IDs can reveal a missing subscription, never a successful check.
  const participating = supplied.size ? supplied : new Set(store.topics.sourceIds(story.topicId))
  const missing = [...required].filter((id) => !participating.has(id)).map((id) => store.sources.get(id)?.name ?? id)
  const failed = stats.filter((s) => !s.ok && (!total || !supplied.size || (s.sourceId && required.has(s.sourceId))))
  const gaps: string[] = []
  if (missing.length) gaps.push(`${critical?.length ? '关键' : '原始'}来源「${missing.join('、')}」未参与本轮采集`)
  if (failed.length) {
    const names = failed.slice(0, 3).map((s) => s.name).join('、')
    gaps.push(`${names}${failed.length > 3 ? '等' : ''}采集异常，可能遗漏进展`)
  }
  return { covered, total, coverageWarning: gaps.join('。') }
}

/** A verified check requires both the agreed sources and an executable rule.
 * A partial collection can still establish a positive change. */
export function watchCheck(store: Store, story: Story, batch: StoryBatch, outcome: StoryCheck['outcome']) {
  const { covered, total, coverageWarning } = watchCoverage(store, story, batch.sourceStats)
  const at = batch.observedAt ?? batch.now
  const complete = total > 0 && covered === total
  const evaluable = outcome !== 'noJudgment' && outcome !== 'unsupported' && outcome !== 'unverified'
  const check: StoryCheck = {
    basis: story.check?.basis ?? store.stories.basis(story.id),
    at, covered, total,
    verifiedAt: complete && evaluable ? at : story.check?.verifiedAt,
    outcome: !complete && evaluable && outcome !== 'progress' ? 'unverified' : outcome
  }
  const warning = outcome === 'unsupported' ? '无法核对跟踪对象或提醒条件，请检查目标和设置' : ''
  return { check, coverageWarning: [coverageWarning, warning].filter(Boolean).join('。') }
}
