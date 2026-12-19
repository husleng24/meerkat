import type { Topic } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { canReplaceSource, healthOf } from './source-health'

const SEEDED_KEY = 'topics.membershipSeeded'
export const DEFAULT_TOPIC_ID = 'ai'
export const MAX_TOPIC_SOURCES = 500

/** A v1 pack can match a topic by name, so that name must identify at most one local ID. */
export function topicNameError(topic: Pick<Topic, 'id' | 'name'>, others: readonly Topic[]): string | undefined {
  if (others.some((other) => other.id !== topic.id && other.name.trim() === topic.name.trim())) {
    return `主题名称重复：「${topic.name}」，请先改名`
  }
}

export function defaultTopicMembershipSeeded(store: Store): boolean {
  return store.settings.get<boolean>(SEEDED_KEY) === true
}

/** Seed once so a later restart cannot restore memberships removed by the user. */
export function seedDefaultMembership(store: Store): number {
  if (defaultTopicMembershipSeeded(store)) return 0
  const ids = store.sources.list().map((s) => s.id)
  if (ids.length === 0) return 0
  if (!store.topics.get(DEFAULT_TOPIC_ID)) return 0
  store.topics.setSources(DEFAULT_TOPIC_ID, ids)
  store.settings.set(SEEDED_KEY, true)
  return ids.length
}

export interface SourceReplacement {
  topicId: string
  fromId: string
  toId: string
}

/** 只交换一个主题的归属。预览后源可能已恢复、停用或被移动。 */
export function replaceTopicSource(
  store: Store,
  { topicId, fromId, toId }: SourceReplacement
): { ok: true } | { ok: false; error: string } {
  return store.transaction(() => {
    if (!store.topics.get(topicId)) return { ok: false, error: '主题不存在' }
    const from = store.sources.get(fromId)
    const to = store.sources.get(toId)
    if (!from?.enabled || healthOf(from) !== 'failing' || !store.topics.sourceIds(topicId).includes(fromId)) {
      return { ok: false, error: '原源状态或归属已变化，请刷新后重试' }
    }
    if (!to || !canReplaceSource(from, to)) return { ok: false, error: '候选源不可用，请重新选择' }
    store.topics.addSource(topicId, toId)
    store.topics.removeSource(topicId, fromId)
    return { ok: true }
  })
}
