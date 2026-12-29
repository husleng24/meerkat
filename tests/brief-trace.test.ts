import { describe, expect, it } from 'vitest'
import { buildBriefTrace, parseBriefTrace } from '../src/app/brief-trace'
import { briefCards } from '../src/app/brief-cards'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import type { Item, Source } from '../src/core/domain/types'

const source: Source = {
  id: 's1',
  name: '官方博客',
  kind: 'rss',
  url: 'https://example.com/feed',
  tier: 1,
  bucketHint: 'product',
  enabled: true,
  failStreak: 0,
  createdAt: 0,
  updatedAt: 0
}

const item: Item & { sourceName: string } = {
  id: 'i1',
  sourceId: 's1',
  title: 'LangChain 融资',
  url: 'https://example.com/a',
  summary: '摘要',
  bucket: 'business',
  score: 8.4,
  formulaVersion: 1,
  alsoIn: ['Tech.eu'],
  fetchedAt: 1,
  publishedAt: 1_700_000_000_000,
  sourceName: '官方博客'
}

describe('简报来源证据', () => {
  it('旧热榜估时不冒充发布日期，同一地址的真实订阅日期不受影响，不改写历史快照', () => {
    const store = createMemoryStore()
    try {
      const chart = { ...source, kind: 'hfpapers' as const, id: 'custom-chart', name: '自定义榜单' }
      const paper = { ...item, url: 'https://huggingface.co/papers/2311.12345' }
      const listed = { ...paper, sourceId: chart.id, sourceName: chart.name }
      store.sources.upsertMany([chart, source])
      store.topics.setSources('ai', [chart.id, source.id])
      store.items.upsertMany([listed, paper])
      const old = (row: typeof paper) => {
        const trace = buildBriefTrace([row], [row.id], [chart, source], { candidates: 1, droppedAsBriefed: 0, filterOverridden: false })
        trace.cited[0]!.publishedAt = item.publishedAt
        const irJson = JSON.stringify(trace)
        const brief = { id: 'edition', topicId: 'ai', markdown: '## 论文\n- **论文** [来源](' + row.url + ')',
          createdAt: 1, date: '2026-01-01', tokensIn: 0, tokensOut: 0, model: 'model', irJson }
        const cards = briefCards(store, brief)
        expect(brief.irJson).toBe(irJson)
        expect(cards.urlToIds).toEqual({ [row.url]: [row.id] })
        return cards.trace!.cited[0]!
      }
      expect(old(listed).publishedAt).toBeUndefined()
      expect(old(paper).publishedAt).toBe(item.publishedAt)
      for (const reports of [store.items.forTopicSince('ai', 0), store.items.trackingCandidates([item.id])]) {
        expect(reports.find(r => r.sourceId === chart.id)).not.toHaveProperty('publishedAt')
        expect(reports.find(r => r.sourceId === source.id)?.publishedAt).toBe(item.publishedAt)
      }
    } finally {
      store.close()
    }
  })
  it('只为被引用的条目建 trace，并保留主链接', () => {
    const merged = { ...item, id: 'i2', url: 'https://example.com/b', sourceName: 'Tech.eu' }
    const trace = buildBriefTrace([item, merged], ['i1'], [source], {
      candidates: 2,
      sourceCount: 1,
      failedSources: 0,
      droppedAsBriefed: 3,
      filterOverridden: false
    })

    expect(trace.cited).toHaveLength(1)
    expect(trace.cited[0]).toMatchObject({
      itemId: 'i1',
      tier: 1,
      sourceName: '官方博客',
      alsoIn: ['Tech.eu']
    })
    expect(trace.cited[0]?.urls).toEqual([item.url])
    expect(trace).toMatchObject({ candidates: 2, droppedAsBriefed: 3, filterOverridden: false })
  })

  it('旧简报或坏 JSON 返回 undefined，不炸界面', () => {
    expect(parseBriefTrace(undefined)).toBeUndefined()
    expect(parseBriefTrace('')).toBeUndefined()
    expect(parseBriefTrace('{')).toBeUndefined()
    expect(parseBriefTrace(JSON.stringify({ version: 2, cited: [] }))).toBeUndefined()
  })

  it('能 round-trip 自己写出的 trace', () => {
    const trace = buildBriefTrace([item], ['i1'], [source], {
      candidates: 1,
      sourceCount: 1,
      failedSources: 0,
      droppedAsBriefed: 0,
      filterOverridden: false
    })
    expect(parseBriefTrace(JSON.stringify(trace))?.cited[0]?.itemId).toBe('i1')
  })
})
