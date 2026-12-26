/**
 * Built-in Hacker News topic.
 *
 * Seeded once per library, like the YouTube topic. Existing topics and sources
 * are never overwritten: a user may have renamed, disabled, or deleted them.
 */
import type { Store } from '../core/ports/store'
import type { Source } from '../core/domain/types'
import { topicNameError } from './topics'

const SEEDED_KEY = 'topics.hnSeeded'
export const HN_TOPIC_ID = 'hn'
export const HN_TOPIC_NAME = 'Hacker News'
export const HN_TOPIC_FOCUS =
  '只保留 Hacker News 上关于 AI 模型、Agent、开发者工具和开源项目的实质讨论；忽略招聘、Show HN 自荐和纯推广。'

const HN_SOURCE: Source = {
  id: 'hn',
  name: 'Hacker News',
  kind: 'hn',
  tier: 3,
  bucketHint: 'community',
  enabled: true,
  failStreak: 0,
  windowHours: 48
}

export function hnTopicSeeded(store: Store): boolean {
  return store.settings.get<boolean>(SEEDED_KEY) === true
}

/** Returns 1 when the topic was created, otherwise 0. */
export function seedHnTopic(store: Store): number {
  if (hnTopicSeeded(store)) return 0

  // The id is reserved for this preset. An existing row with that id is user data.
  if (store.topics.get(HN_TOPIC_ID)) {
    store.settings.set(SEEDED_KEY, true)
    return 0
  }

  // Source packs match imported topics by name, so a duplicate name would be ambiguous.
  if (topicNameError({ id: HN_TOPIC_ID, name: HN_TOPIC_NAME }, store.topics.list())) {
    store.settings.set(SEEDED_KEY, true)
    return 0
  }

  const domainId = store.domains.get('ai')?.id ?? store.domains.list()[0]?.id
  if (!domainId) return 0

  const now = Date.now()
  store.transaction(() => {
    if (!store.sources.get(HN_SOURCE.id)) {
      store.sources.upsert({ ...HN_SOURCE, createdAt: now, updatedAt: now })
    }
    store.topics.upsert({
      id: HN_TOPIC_ID,
      name: HN_TOPIC_NAME,
      domainId,
      enabled: true,
      hour: 8,
      minute: 30,
      editorialFocus: HN_TOPIC_FOCUS,
      createdAt: now,
      updatedAt: now
    })
    store.topics.setSources(HN_TOPIC_ID, [HN_SOURCE.id])
    store.settings.set(SEEDED_KEY, true)
  })
  return 1
}
