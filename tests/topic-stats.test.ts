import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseBrief } from '../src/renderer/src/lib/parseBrief'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { countBriefItems, topicStats } from '../src/app/topic-stats'
import { briefCards, evidenceByUrl, readingEvidence, resolveItemIds } from '../src/app/brief-cards'
import { buildBriefTrace } from '../src/app/brief-trace'
import type { Brief, Item } from '../src/core/domain/types'

const NOW = 1_793_520_000_000

function item(id: string, url: string): Item {
  return {
    id,
    sourceId: 's1',
    title: `Title ${id}`,
    url,
    summary: '',
    bucket: 'product',
    score: 10,
    formulaVersion: 1,
    alsoIn: [],
    publishedAt: NOW - 3_600_000,
    fetchedAt: NOW - 3_600_000
  }
}

function brief(markdown: string, topicId = 'ai'): Brief {
  return {
    id: `2026-11-01-${topicId}`,
    date: '2026-11-01',
    topicId,
    markdown,
    model: 'deepseek-flash',
    tokensIn: 0,
    tokensOut: 0,
    createdAt: NOW
  }
}

const MD = `# AI 简报 · 2026-11-01（周日）

## 三句话速览

1. 速览不算条目

## ① 模型与产品

- **甲事件（10-31）** 正文。[A](https://example.com/a)
- **乙事件（10-31）** 正文。[B](https://example.com/b)

## ② Agent 与开发工具

- **丙事件（10-30）** 正文。[C](https://example.com/c)
`

describe('简报条目计数', () => {
  it('只数 `- **标题**` 的条目，不数速览与标题', () => {
    expect(countBriefItems(MD)).toBe(3)
  })

  it('附录（details 之后）不计入', () => {
    expect(countBriefItems(`${MD}\n<details><summary>说明</summary>\n- **不是条目** x\n</details>`)).toBe(3)
  })

  it('空简报是 0', () => {
    expect(countBriefItems('')).toBe(0)
  })
})

describe('领域侧栏统计', () => {
  it('同一地址的两篇报道分别可选，只读一次；无引用记录时不把旧稿绑定到最新报道', () => {
    const s = createMemoryStore()
    const source = { id: 's1', name: '源', kind: 'rss' as const, tier: 1 as const, bucketHint: 'product' as const, enabled: true, failStreak: 0 }
    s.sources.upsert(source)
    const url = 'https://example.com/changelog'
    const rows = ['one', 'two'].map(id => ({ ...item(id, url), sourceName: source.name }))
    s.items.upsertMany(rows)
    const edition = brief('## 产品\n- **变更** [记录](' + url + ')')
    const trace = buildBriefTrace(rows, ['one', 'two'], [source], { candidates: 2, droppedAsBriefed: 0, filterOverridden: false })
    const { parsed, urlToIds } = briefCards(s, { ...edition, irJson: JSON.stringify(trace) })
    const card = parsed.sections[0]!.items[0]!
    const { scope } = readingEvidence(card, evidenceByUrl(trace), urlToIds)
    expect(scope.reports.map(r => r.itemId)).toEqual(['one', 'two'])
    expect(scope.direct).toBeUndefined()
    expect([...resolveItemIds(parsed, urlToIds, trace).values()]).toEqual(['one'])
    expect(briefCards(s, edition).urlToIds).toEqual({})
    s.close()
  })

  it('删除来源后只用仍存在的证据标读，历史证据不转给同链接的新报道', () => {
    const s = createMemoryStore()
    const sources = ['s1', 's2', 'new'].map((id) => ({
      id, name: id, kind: 'rss' as const, tier: 1 as const, bucketHint: 'product' as const, enabled: true, failStreak: 0
    }))
    s.sources.upsertMany(sources)
    const a = { ...item('a', 'https://example.com/a'), sourceName: 's1' }
    const b = { ...item('b', 'https://example.com/b'), sourceId: 's2', sourceName: 's2' }
    s.items.upsertMany([a, b])
    const trace = buildBriefTrace([a, b], ['a', 'b'], sources, {
      candidates: 2, droppedAsBriefed: 0, filterOverridden: false
    })
    const edition = {
      ...brief('## 产品\n- **甲** [A](' + a.url + ') [B](' + b.url + ')'),
      irJson: JSON.stringify(trace)
    }
    s.briefs.save(edition)
    s.flags.set('b', { isRead: true })
    s.sources.remove('s1')
    s.items.upsertMany([{ ...a, id: 'replacement', sourceId: 'new' }])
    const cards = briefCards(s, edition)
    expect(cards.urlToIds).toEqual({ [b.url]: ['b'] })
    expect([...resolveItemIds(cards.parsed, cards.urlToIds, cards.trace).values()]).toEqual(['b'])
    expect(topicStats(s, 'ai')).toMatchObject({ todayCount: 1, unreadCount: 0 })

    s.sources.remove('s2')
    const history = briefCards(s, edition)
    expect(history.trace).toEqual(trace)
    expect(history.urlToIds).toEqual({})
    expect(topicStats(s, 'ai')).toMatchObject({ todayCount: 1, unreadCount: 0 })
    s.close()
  })

  it('真实样稿 24 张卡片引用 32 个链接，每张卡只标读一次，未读数从 24 降为 0', () => {
    const s = createMemoryStore()
    s.sources.upsert({ id: 's1', name: '源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    const md = readFileSync(join(__dirname, 'fixtures', 'brief-real.md'), 'utf8')
    const parsed = parseBrief(md)
    const urls = new Set(parsed.sections.flatMap(section => section.items.flatMap(i => i.links.map(l => l.url))))
    const entries = [...urls].map((url, i) => item('i' + i, url))
    const ids = resolveItemIds(parsed, Object.fromEntries(entries.map(entry => [entry.url, [entry.id]])))
    expect(entries).toHaveLength(32)
    expect(ids.size).toBe(24)
    s.items.upsertMany(entries)
    s.briefs.save(brief(md))
    expect(topicStats(s, 'ai')).toMatchObject({ todayCount: 24, unreadCount: 24 })
    for (const id of ids.values()) s.flags.set(id, { isRead: true })
    expect(topicStats(s, 'ai').unreadCount).toBe(0)
    s.close()
  })

  it('速览和编辑说明里的额外链接不占用未读名额', () => {
    const s = createMemoryStore()
    s.sources.upsert({ id: 's1', name: '源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    s.items.upsertMany([item('a', 'https://example.com/a'), item('b', 'https://example.com/b')])
    const extra = '[B](https://example.com/b)'
    s.briefs.save(brief('## 三句话速览\n1. ' + extra + '\n## 产品\n- **甲** [A](https://example.com/a)\n<details>' + extra))
    expect(topicStats(s, 'ai')).toMatchObject({ todayCount: 1, unreadCount: 1 })
    s.close()
  })

  it('没有简报时全为 0，且不带日期（界面显示「—」）', () => {
    const s = createMemoryStore()
    expect(topicStats(s, 'ai')).toEqual({ todayCount: 0, unreadCount: 0 })
  })

  it('条数来自最新一期，未读＝未被标记已读的条目', () => {
    const s = createMemoryStore()
    s.sources.upsertMany([
      {
        id: 's1',
        name: 'S1',
        kind: 'rss',
        tier: 1,
        bucketHint: 'product',
        enabled: true,
        failStreak: 0
      }
    ])
    s.items.upsertMany([
      item('i-a', 'https://example.com/a'),
      item('i-b', 'https://example.com/b'),
      item('i-c', 'https://example.com/c')
    ])
    s.briefs.save(brief(MD))
    s.flags.set('i-a', { isRead: true })

    const stats = topicStats(s, 'ai')
    expect(stats.todayCount).toBe(3)
    expect(stats.unreadCount).toBe(2)
    expect(stats.date).toBe('2026-11-01')
  })

  it('正文里对不上条目的链接不算未读（样例/手写简报不会虚高）', () => {
    const s = createMemoryStore()
    s.briefs.save(brief('- **只有链接** [X](https://example.com/unknown)\n'))
    const stats = topicStats(s, 'ai')
    expect(stats.todayCount).toBe(1)
    expect(stats.unreadCount).toBe(0)
  })

  it('只看该领域自己的那一期', () => {
    const s = createMemoryStore()
    s.sources.upsertMany([
      { id: 's1', name: 'S1', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 }
    ])
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
    s.items.upsertMany([item('i-a', 'https://example.com/a')])
    s.briefs.save(brief('- **甲** [A](https://example.com/a)\n', 'chip'))
    expect(topicStats(s, 'ai').todayCount).toBe(0)
    expect(topicStats(s, 'chip').todayCount).toBe(1)
  })
})
