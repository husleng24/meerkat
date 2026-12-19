import { describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import { bootstrapEntities, createEntity, rebuildEntityIndex, SEED_ENTITIES, updateEntity } from '../src/app/entities'
import { entityMatcher } from '../src/core/domain/entity'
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
  it('移除主来源后按接替的正文替换实体，增量索引与全量重建相同', () => {
    const s = createMemoryStore()
    try {
      s.sources.upsertMany([source, { ...source, id: 's2' }])
      for (const entity of entities) s.entities.upsert(entity)
      const primary = item('shared', '联合声明', 'OpenAI')
      const copy = { ...primary, sourceId: 's2', summary: 'Sam Altman', fetchedAt: 2 }
      const unrelated = { ...item('other', 'OpenAI'), sourceId: 's2' }
      s.items.recordCollection([primary, unrelated], [primary], 1)
      rebuildEntityIndex(s)
      s.items.recordCollection([copy], [copy], 2)
      const links = () => entities.map(({ id }) => s.entities.itemIds(id).sort())
      expect(links()).toEqual([['other', 'shared'], []])
      s.flags.set('shared', { isSaved: true })
      expect(s.sources.remove('s1').action).toBe('archive')
      expect(s.items.get('shared')?.sourceId).toBe('s1')
      expect(links()).toEqual([['other', 'shared'], []])
      s.flags.set('shared', { isSaved: false })
      expect(s.sources.remove('s1').action).toBe('delete')
      expect(s.items.get('shared')).toMatchObject({ sourceId: 's2', summary: 'Sam Altman' })
      const promoted = links()
      expect(promoted).toEqual([['other'], ['shared']])
      rebuildEntityIndex(s)
      expect(links()).toEqual(promoted)
    } finally {
      s.close()
    }
  })

  it('同一来源的代表稿变更时只索引当前正文，最后一项匹配消失时清空旧关系', () => {
    const s = createMemoryStore()
    try {
      s.sources.upsert(source)
      for (const entity of entities) s.entities.upsert(entity)
      const first = item('a', '编辑说明', 'OpenAI')
      const revised = { ...first, summary: 'Sam Altman' }
      s.items.recordCollection([first, revised], [first], 1)
      expect(s.entities.itemIds('openai')).toEqual(['a'])
      expect(s.entities.itemIds('sam')).toEqual([])
      s.items.recordCollection([first, revised], [revised], 2)
      expect(s.entities.itemIds('openai')).toEqual([])
      expect(s.entities.itemIds('sam')).toEqual(['a'])
      s.items.upsertMany([item('a', 'OpenAI')])
      expect(s.entities.itemIds('openai')).toEqual(['a'])
      expect(s.entities.itemIds('sam')).toEqual([])
      s.items.upsertMany([item('a', '更正')])
      expect(s.entities.linkCount()).toBe(0)
    } finally {
      s.close()
    }
  })

  it('正文不变或只更新副本时不重写索引，索引失败时撤销正文变更和来源切换', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meerkat-entities-'))
    const file = join(dir, 'meerkat.db')
    const s = createStore(file)
    try {
      s.sources.upsertMany([source, { ...source, id: 's2' }])
      for (const entity of entities) s.entities.upsert(entity)
      const primary = item('a', '联合声明', 'OpenAI')
      s.items.upsertMany([primary])
      const db = new Database(file)
      try {
        db.exec(`
          CREATE TRIGGER fail_entity_write BEFORE INSERT ON item_entities
          BEGIN SELECT RAISE(ABORT, '索引写入失败'); END;
        `)
      } finally {
        db.close()
      }
      const revised = { ...primary, summary: 'Sam Altman' }
      s.items.upsertMany([{ ...primary, score: 10 }, { ...revised, sourceId: 's2' }])
      expect(() => s.items.upsertMany([revised])).toThrow('索引写入失败')
      expect(() => s.sources.remove('s1')).toThrow('索引写入失败')
      expect(s.items.get('a')).toMatchObject({ score: 10, sourceId: 's1', summary: 'OpenAI' })
      expect(s.items.origins(['a'])).toEqual([{ itemId: 'a', sourceIds: ['s1', 's2'] }])
      expect(s.entities.itemIds('openai')).toEqual(['a'])
      expect(s.entities.itemIds('sam')).toEqual([])
    } finally {
      s.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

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
    s.settings.set('entities.fullIndex.v1', true)
    s.entities.upsert(entities[0]!)
    s.items.upsertMany([item('a', 'OpenAI'), item('b', 'OpenAI')])
    s.entities.clearLinks()
    s.entities.link('openai', ['a'])
    const clear = vi.spyOn(s.entities, 'clearLinks')
    bootstrapEntities(s)
    bootstrapEntities(s)
    expect(s.entities.itemIds('openai').sort()).toEqual(['a', 'b'])
    expect(clear).toHaveBeenCalledTimes(1)
    s.close()
  })

  it('ASCII 别名按词边界匹配，中文与全名也能命中', () => {
    const match = entityMatcher(entities)
    expect(match(item('a', 'OpenAI launches a model'))).toContain('openai')
    expect(match(item('a', 'OpenAIssimo is not OpenAI'))).toEqual(['openai'])
    expect(match(item('a', 'Sam Altman said OpenAI will ship'))).toEqual(['openai', 'sam'])
    expect(match(item('a', 'nothing here'))).toEqual([])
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
