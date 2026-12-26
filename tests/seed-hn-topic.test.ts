import { describe, expect, it } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import {
  HN_TOPIC_FOCUS,
  HN_TOPIC_ID,
  HN_TOPIC_NAME,
  hnTopicSeeded,
  seedHnTopic
} from '../src/app/seed-hn-topic'

describe('built-in Hacker News topic', () => {
  it('seeds the topic with the hn source once', () => {
    const store = createMemoryStore()
    expect(seedHnTopic(store)).toBe(1)

    const topic = store.topics.get(HN_TOPIC_ID)!
    expect(topic.name).toBe(HN_TOPIC_NAME)
    expect(topic.domainId).toBe('ai')
    expect(topic.enabled).toBe(true)
    expect(topic.editorialFocus).toBe(HN_TOPIC_FOCUS)
    expect(store.topics.sourceIds(HN_TOPIC_ID)).toEqual(['hn'])
    expect(store.sources.get('hn')).toMatchObject({
      kind: 'hn',
      tier: 3,
      bucketHint: 'community',
      enabled: true,
      windowHours: 48
    })
    expect(store.topics.sourceIds('ai')).toEqual([])
    expect(hnTopicSeeded(store)).toBe(true)

    expect(seedHnTopic(store)).toBe(0)
    expect(store.topics.list().filter((t) => t.id === HN_TOPIC_ID)).toHaveLength(1)
    store.close()
  })

  it('does not overwrite a topic that already uses the reserved id', () => {
    const store = createMemoryStore()
    store.topics.upsert({
      ...store.topics.get('ai')!,
      id: HN_TOPIC_ID,
      name: 'My HN',
      enabled: false,
      editorialFocus: 'my focus'
    })
    expect(seedHnTopic(store)).toBe(0)
    expect(store.topics.get(HN_TOPIC_ID)?.name).toBe('My HN')
    expect(store.topics.get(HN_TOPIC_ID)?.enabled).toBe(false)
    expect(store.topics.get(HN_TOPIC_ID)?.editorialFocus).toBe('my focus')
    expect(store.topics.sourceIds(HN_TOPIC_ID)).toEqual([])
    expect(store.sources.get('hn')).toBeUndefined()
    expect(hnTopicSeeded(store)).toBe(true)
    store.close()
  })

  it('skips a user topic with the same name instead of creating a duplicate', () => {
    const store = createMemoryStore()
    store.topics.upsert({ ...store.topics.get('ai')!, id: 'custom', name: HN_TOPIC_NAME })
    expect(seedHnTopic(store)).toBe(0)
    expect(store.topics.get(HN_TOPIC_ID)).toBeUndefined()
    expect(store.sources.get('hn')).toBeUndefined()
    expect(hnTopicSeeded(store)).toBe(true)
    store.close()
  })

  it('reuses an existing hn source without changing its settings', () => {
    const store = createMemoryStore()
    store.sources.upsert({
      id: 'hn',
      name: 'My HN',
      kind: 'hn',
      tier: 1,
      bucketHint: 'research',
      enabled: false,
      failStreak: 2,
      windowHours: 12,
      createdAt: 1,
      updatedAt: 1
    })
    expect(seedHnTopic(store)).toBe(1)
    expect(store.sources.list()).toHaveLength(1)
    expect(store.sources.get('hn')).toMatchObject({
      name: 'My HN',
      tier: 1,
      bucketHint: 'research',
      enabled: false,
      failStreak: 2,
      windowHours: 12
    })
    expect(store.topics.sourceIds(HN_TOPIC_ID)).toEqual(['hn'])
    store.close()
  })
})
