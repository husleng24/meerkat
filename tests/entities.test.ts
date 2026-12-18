import { describe, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { bootstrapEntities, createEntity, matchEntityIds, rebuildEntityIndex, SEED_ENTITIES, updateEntity } from '../src/app/entities'
import type { Entity, Item, Source } from '../src/core/domain/types'

const source: Source = {
  id: 's1',
  name: '源',
  kind: 'rss',
  url: 'https://example.com/feed',
  tier: 2,
  bucketHint: 'business',
  enabled: true,
  failStreak: 0
}

function item(id: string, title: string, summary = ''): Item {
  return {
    id,
    sourceId: 's1',
    title,
    url: `https://example.com/${id}`,
    summary,
    bucket: 'business',
    score: 8,
    formulaVersion: 1,
    alsoIn: [],
    fetchedAt: 1,
    publishedAt: 1
  }
}

const entities: Entity[] = [
  { id: 'openai', name: 'OpenAI', kind: 'company', aliases: ['OpenAI'], createdAt: 1, updatedAt: 1 },
  { id: 'sam', name: 'Sam Altman', kind: 'person', aliases: ['Sam Altman'], createdAt: 1, updatedAt: 1 }
]

describe('实体记忆', () => {
  it.each([4999, 5000, 5001, 5002])('全量重建包括 %i 条中的最早记录，同一时间的条目不漏不重', (size) => {
    const s = createMemoryStore()
    s.sources.upsert(source)
    s.entities.upsert(entities[0]!)
    s.items.upsertMany(Array.from({ length: size }, (_, i) => ({
      ...item('id-' + i, i < 2 || i === size - 1 ? 'OpenAI' : '无关'),
      publishedAt: i < 2 ? 1 : 2
    })))
    expect(rebuildEntityIndex(s)).toBe(3)
    expect(s.entities.itemIds('openai').sort()).toEqual(['id-0', 'id-1', 'id-' + (size - 1)])
    expect(s.items.all()).toHaveLength(Math.min(5000, size))
    s.close()
  })

  it('单独创建与修改实体不影响其他实体的关系', () => {
    const s = createMemoryStore()
    s.sources.upsert(source)
    s.items.upsertMany([item('a', 'Acme'), item('b', 'Beta')])
    s.entities.upsert(entities[0]!)
    s.entities.link('openai', ['b'])
    const entity = createEntity(s, { name: 'Acme', kind: 'company', aliases: [] }).entity!
    expect(s.entities.itemIds('openai')).toEqual(['b'])
    expect(s.entities.itemIds(entity.id)).toEqual(['a'])
    updateEntity(s, entity.id, { name: 'Beta', kind: 'company', aliases: [] })
    expect(s.entities.itemIds(entity.id)).toEqual(['b'])
    expect(s.entities.itemIds('openai')).toEqual(['b'])
    s.close()
  })

  it('写入失败后完整回滚原词表和关系', () => {
    const s = createMemoryStore()
    s.sources.upsert(source)
    s.items.upsertMany([item('a', 'OpenAI'), item('b', 'Beta')])
    s.entities.upsert(entities[0]!)
    s.entities.link('openai', ['a'])
    vi.spyOn(s.entities, 'link').mockImplementation(() => { throw new Error('写入失败') })
    expect(() => rebuildEntityIndex(s)).toThrow('写入失败')
    expect(s.entities.itemIds('openai')).toEqual(['a'])
    expect(() => updateEntity(s, 'openai', { name: 'Beta', aliases: [], kind: 'company' })).toThrow('写入失败')
    expect(s.entities.get('openai')?.name).toBe('OpenAI')
    expect(s.entities.itemIds('openai')).toEqual(['a'])
    s.close()
  })

  it('旧库已有不完整索引也要补齐，后续启动无需再建', () => {
    const s = createMemoryStore()
    s.sources.upsert(source)
    s.settings.set('entities.seeded.v1', true)
    s.entities.upsert(entities[0]!)
    s.items.upsertMany([item('a', 'OpenAI'), item('b', 'OpenAI')])
    s.entities.link('openai', ['a'])
    const clear = vi.spyOn(s.entities, 'clearLinks')
    bootstrapEntities(s)
    bootstrapEntities(s)
    expect(s.entities.itemIds('openai').sort()).toEqual(['a', 'b'])
    expect(clear).toHaveBeenCalledTimes(1)
    s.close()
  })

  it('ASCII 别名按词边界匹配，中文与全名也能命中', () => {
    expect(matchEntityIds('OpenAI launches a model', entities)).toContain('openai')
    expect(matchEntityIds('OpenAIssimo is not OpenAI', entities)).toEqual(['openai'])
    expect(matchEntityIds('Sam Altman said OpenAI will ship', entities)).toEqual(['openai', 'sam'])
    expect(matchEntityIds('nothing here', entities)).toEqual([])
  })

  it('首次启动建词表并把已有条目倒排进去', () => {
    const store = createMemoryStore()
    store.sources.upsert(source)
    store.items.upsertMany([item('a', 'OpenAI ships GPT', 'Sam Altman was there'), item('b', 'NVIDIA earnings')])
    expect(bootstrapEntities(store)).toBe(SEED_ENTITIES.length)
    expect(store.entities.linkCount()).toBeGreaterThan(0)
    expect(store.entities.itemIds('openai')).toContain('a')
    expect(store.entities.itemIds('sam-altman')).toContain('a')
    store.close()
  })

  it('重建会清掉旧关系再按当前词表重算', () => {
    const store = createMemoryStore()
    store.sources.upsert(source)
    store.items.upsertMany([item('a', 'OpenAI ships GPT')])
    bootstrapEntities(store)
    const first = store.entities.linkCount()
    expect(rebuildEntityIndex(store)).toBeGreaterThan(0)
    expect(store.entities.linkCount()).toBe(first)
    store.close()
  })
})
