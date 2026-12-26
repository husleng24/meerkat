import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { parseTopicPresets, seedTopicPresets } from '../src/app/topic-presets'
import type { Source } from '../src/core/domain/types'

const raw = (): Record<string, any> => JSON.parse(readFileSync('resources/topic-presets.json', 'utf8'))
const presets = parseTopicPresets(raw())

describe('built-in topic presets: file and shape', () => {
  it('ships YouTube and Hacker News as declarative presets', () => {
    expect(presets.presets.map((p) => p.id)).toEqual(['youtube', 'hn'])
    expect(presets.presets[0]!.sourceIds).toHaveLength(17)
    expect(presets.presets[0]!.seededKey).toBe('topics.videoSeeded')
    expect(presets.presets[1]!.sourceIds).toEqual(['hn'])
    expect(presets.presets[1]!.seededKey).toBe('topics.hnSeeded')
  })

  it('rejects a corrupt or incomplete preset file before seeding anything', () => {
    expect(() => parseTopicPresets({ ...raw(), format: 'other' })).toThrow('不是 Meerkat')
    expect(() => parseTopicPresets({ ...raw(), version: 2 })).toThrow('不支持')
    const missing = raw()
    missing.presets[0].sourceIds.push('missing-source')
    expect(() => parseTopicPresets(missing)).toThrow('引用了未定义的源')

    const duplicate = raw()
    duplicate.presets[0].name = duplicate.presets[1].name
    expect(() => parseTopicPresets(duplicate)).toThrow('名称重复')
  })

  it('defaults the seeded key and schedule when omitted', () => {
    const file = parseTopicPresets({
      format: 'meerkat/topic-presets',
      version: 1,
      presets: [
        {
          id: 'test',
          name: 'Test',
          sourceIds: ['hn'],
          sources: [{ id: 'hn', name: 'Hacker News', kind: 'hn', tier: 3, bucketHint: 'community' }]
        }
      ]
    })
    expect(file.presets[0]!.seededKey).toBe('topics.presetSeeded.test')
    expect(file.presets[0]!.enabled).toBe(true)
    expect(file.presets[0]!.hour).toBe(8)
    expect(file.presets[0]!.minute).toBe(30)
    expect(file.presets[0]!.domainId).toBe('ai')
  })
})

describe('built-in topic presets: seeding', () => {
  it('creates both topics and their sources once', () => {
    const store = createMemoryStore()
    const first = seedTopicPresets(store, presets)
    expect(first.createdTopics).toBe(2)
    expect(first.createdSources).toBe(18)

    expect(store.topics.get('youtube')?.name).toBe('YouTube 博主')
    expect(store.topics.sourceIds('youtube')).toHaveLength(17)
    expect(store.topics.get('youtube')?.enabled).toBe(true)
    expect(store.topics.get('youtube')?.hour).toBe(8)
    expect(store.topics.get('youtube')?.minute).toBe(30)
    expect(store.topics.get('hn')?.name).toBe('Hacker News')
    expect(store.topics.sourceIds('hn')).toEqual(['hn'])
    expect(store.topics.sourceIds('ai')).toEqual([])
    expect(store.sources.get('yt-openai')).toMatchObject({ kind: 'youtube', alwaysKeep: true, enabled: true })
    expect(store.sources.get('hn')).toMatchObject({ kind: 'hn', windowHours: 48 })

    expect(store.settings.get('topics.videoSeeded')).toBe(true)
    expect(store.settings.get('topics.hnSeeded')).toBe(true)
    const again = seedTopicPresets(store, presets)
    expect(again.createdTopics).toBe(0)
    expect(again.createdSources).toBe(0)
    store.close()
  })

  it('reuses a source with the same channel instead of duplicating it', () => {
    const store = createMemoryStore()
    const custom: Source = {
      id: 'my-no-priors',
      name: 'My No Priors',
      kind: 'youtube',
      channelId: 'UCSI7h9hydQ40K5MJHnCrQvw',
      tier: 2,
      bucketHint: 'video',
      alwaysKeep: true,
      enabled: false,
      failStreak: 4
    }
    store.sources.upsert(custom)
    const result = seedTopicPresets(store, presets)
    expect(result.createdSources).toBe(17)
    expect(store.sources.list()).toHaveLength(18)
    expect(store.topics.sourceIds('youtube')).toContain('my-no-priors')
    expect(store.topics.sourceIds('youtube')).not.toContain('yt-no-priors')
    expect(store.sources.get('my-no-priors')).toMatchObject({ enabled: false, failStreak: 4, name: 'My No Priors' })
    store.close()
  })

  it('skips a preset when a topic with the same name already exists', () => {
    const store = createMemoryStore()
    store.topics.upsert({ ...store.topics.get('ai')!, id: 'custom', name: 'YouTube 博主' })
    const result = seedTopicPresets(store, presets)
    expect(store.topics.get('youtube')).toBeUndefined()
    expect(store.sources.get('yt-openai')).toBeUndefined()
    expect(store.topics.get('hn')?.name).toBe('Hacker News')
    expect(store.settings.get('topics.videoSeeded')).toBe(true)
    expect(result.createdTopics).toBe(1)
    expect(result.skipped).toContain('youtube')
    store.close()
  })

  it('keeps an existing topic with the reserved id untouched', () => {
    const store = createMemoryStore()
    store.topics.upsert({ ...store.topics.get('ai')!, id: 'hn', name: 'My HN', enabled: false })
    const result = seedTopicPresets(store, presets)
    expect(store.topics.get('hn')?.name).toBe('My HN')
    expect(store.topics.get('hn')?.enabled).toBe(false)
    expect(store.sources.get('hn')).toBeUndefined()
    expect(store.settings.get('topics.hnSeeded')).toBe(true)
    expect(result.createdTopics).toBe(1)
    store.close()
  })

  it('honors the legacy seeded keys from the previous dedicated seeds', () => {
    const store = createMemoryStore()
    store.settings.set('topics.videoSeeded', true)
    const result = seedTopicPresets(store, presets)
    expect(store.topics.get('youtube')).toBeUndefined()
    expect(store.topics.get('hn')?.name).toBe('Hacker News')
    expect(result.createdTopics).toBe(1)
    store.close()
  })
})
