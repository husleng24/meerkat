import type { ItemOrigins, Story } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { requestedMembers, targetItemIds } from './story-target'
import { isCurrentStory } from '../core/domain/story'

interface WatchRequest {
  topicId: string
  itemId: string
  event?: { key: string; items: readonly { id: string }[] }
  allowUncovered?: boolean
}

function sourceIds(members: ItemOrigins[]) {
  return new Set(members.flatMap((member) => member.sourceIds))
}

/** The same policy drives the preview and is rechecked when creating a watch. */
export function watchTopics(store: Store, input: WatchRequest, members = requestedMembers(store, input)) {
  const visible = sourceIds(members)
  const watches = store.stories.list().filter((s) => s.watch && s.members)
  const enabled = new Set(store.sources.list().filter((s) => s.enabled).map((s) => s.id))
  const topics = store.topics.list().map(({ id, name }) => {
    const target = { topicId: id, itemId: input.itemId, eventKey: input.event?.key }
    const watch = watches.find((story) => isCurrentStory(story, target))
    const origins = watch?.members ? sourceIds(watch.members) : visible
    const sources = store.topics.sourceIds(id).filter((source) => enabled.has(source))
    const covered = sources.filter((source) => origins.has(source)).length
    return { id, name, covered, total: origins.size, sourceCount: sources.length }
  })
  const covered = topics.filter((t) => t.covered > 0)
  const suggested = covered.find((t) => t.id === input.topicId) ?? (covered.length === 1 ? covered[0] : undefined)
  return { topics, topicId: suggested?.id ?? '' }
}

export function watchTopicError(store: Store, input: WatchRequest, members?: ItemOrigins[]): string | undefined {
  const { topics } = watchTopics(store, input, members)
  const topic = topics.find((t) => t.id === input.topicId)
  if (!topic) return '主题已不存在'
  if (!topic.total) return '原始报道已不存在'
  if (!topic.sourceCount) return '当前主题没有启用的信息源，请先订阅来源或在设置提醒中选择其他主题'
  if (!topic.covered && !input.allowUncovered) {
    return '当前主题未覆盖原始来源，请在设置提醒中选择覆盖主题，或确认仅跟踪其他来源'
  }
}

/** Compare stable identities even after a source was renamed or the article was revised. */
export function watchCoverageWarning(
  store: Store, story: Story, stats?: readonly { sourceId?: string; name: string; ok: boolean }[]
): string {
  if (!stats) return ''
  if (!stats.length) return '没有启用的信息源，暂时无法确认进展'
  const origins = sourceIds(story.members ?? store.items.origins(targetItemIds(story)))
  const supplied = stats.flatMap((s) => s.sourceId ? [s.sourceId] : [])
  const participating = new Set(supplied.length ? supplied : store.topics.sourceIds(story.topicId))
  const missing = [...origins].filter((id) => !participating.has(id)).map((id) => store.sources.get(id)?.name ?? id)
  const failed = stats.filter((s) => !s.ok)
  const gaps: string[] = []
  if (missing.length) gaps.push(`原始来源「${missing.join('、')}」未参与本轮采集`)
  if (failed.length) {
    const names = failed.slice(0, 3).map((s) => s.name).join('、')
    gaps.push(`${names}${failed.length > 3 ? '等' : ''}采集失败，可能遗漏进展`)
  }
  return gaps.join('。')
}
