import { afterEach, expect, it } from 'vitest'
import { seedHistory } from '../scripts/selection-replay/history-fixture'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { buildHistory, pageHistory } from '../src/app/selection-history'
import type { Brief, BriefTrace, BriefTraceEntry } from '../src/core/domain/types'

const stores: ReturnType<typeof createMemoryStore>[] = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})

function archive(count = 8) {
  const store = createMemoryStore()
  stores.push(store)
  seedHistory(store, count)
  return store
}

function citation(id: string): BriefTraceEntry {
  const url = 'https://example.org/changelog#' + id
  return { itemId: id, title: '发布 ' + id, sourceName: 'Tech Feed', url, urls: [url], tier: 1, score: 7, alsoIn: [] }
}

function edition(extra: Partial<BriefTrace>, day = 27): Brief {
  const date = '2026-12-' + day
  const trace: BriefTrace = {
    version: 1, kind: 'model', candidates: 30, droppedAsBriefed: 0, filterOverridden: false,
    sourceCount: 3, failedSources: 1, cited: [], ...extra
  }
  return {
    id: date + '-ai', date, topicId: 'ai', createdAt: Date.parse(date + 'T09:00:00+08:00'),
    model: 'test', tokensIn: 0, tokensOut: 0, markdown: '不应读取简报正文', irJson: JSON.stringify(trace)
  }
}

it('损坏的引用不能被当作完整记录中的未命中', () => {
  const damaged = edition({ cited: [{ itemId: 'v12' } as BriefTraceEntry] })
  const empty = edition({ cited: [] }, 26)
  const result = pageHistory(buildHistory([damaged, empty]), { offset: 0, itemId: 'v12' })
  expect(result.editions.map(e => e.status)).toEqual(['unknown', 'recorded'])
  expect(result.total).toBe(0)
})

it('仅核对当前主题最近七份记录，独立呈现已知的采集失败和复用范围', () => {
  const s = archive()
  const history = buildHistory(s.briefs.list(7, 'ai'))
  const byId = pageHistory(history, { itemId: 'v12', offset: 0 })
  expect(byId.editions.map(e => [e.date, e.status, e.total])).toEqual([
    ['2026-12-27', 'recorded', 1],
    ['2026-12-26', 'recorded', 0],
    ['2026-12-25', 'preview', 0],
    ['2026-12-24', 'unknown', 0],
    ['2026-12-23', 'unknown', 0],
    ['2026-12-22', 'recorded', 0],
    ['2026-12-21', 'recorded', 0]
  ])
  expect(byId.editions[5]).toMatchObject({ sourceCount: 3, failedSources: 1 })
  expect(byId.editions[6]).toEqual({ date: '2026-12-21', status: 'recorded', total: 0, reusedSources: 2 })
  expect(byId.rows).toEqual([{
    date: '2026-12-27', itemId: 'v12', title: '撤回前的开放公告',
    sourceName: '产品更新旧站', url: 'https://example.org/changelog#v12'
  }])
  const all = pageHistory(history, { offset: 0 })
  expect(all.rows.map(r => r.itemId)).toEqual(['v12', 'old', 'v120', 'v03', 'v02'])
  expect(JSON.stringify(all)).not.toMatch(/合成私密|合成归档简报|irJson|markdown/)
  expect(pageHistory(history, { offset: 0, itemId: 'v1' }).total).toBe(0)
  expect(pageHistory(history, { offset: 0, query: '旧站' }).rows).toEqual(byId.rows)
  expect(pageHistory(history, { offset: 0, query: ' 窗口外 ' }).rows.map(r => r.itemId)).toEqual(['old'])
  expect(s.items.get('old')).toBeUndefined()
})

it.each([0, 6])('只有 %i 期时保留真实范围，其他主题不补位', count => {
  const s = archive(count)
  expect(pageHistory(buildHistory(s.briefs.list(7, 'ai')), { offset: 0 }).editions).toHaveLength(count)
})

it('同日改写仅影响下次取样，旧标题与锚点不受当前条目影响', () => {
  const s = archive(1)
  const history = () => buildHistory(s.briefs.list(7, 'ai'))
  const frozen = history()
  s.briefs.save(edition({ cited: [{ ...citation('v12'), title: '今日更正' }] }))
  expect(pageHistory(frozen, { offset: 0, itemId: 'v12' }).rows[0]?.title).toBe('撤回前的开放公告')
  const updated = pageHistory(history(), { offset: 0, itemId: 'v12' })
  expect(updated.editions).toHaveLength(1)
  expect(updated.rows[0]?.title).toBe('今日更正')
})

it('旧聚合身份不明、不完整记录和非法条目都不能作为正式引用证明', () => {
  const entry = citation('v12')
  for (const patch of [
    { kind: undefined }, { candidates: undefined }, { candidates: 0 },
    { kind: 'no-change' as const }, { cited: [{ ...entry, itemId: 'x'.repeat(257) }] },
    { cited: [{ ...entry, title: '  ' }] }, { cited: [{ ...entry, sourceName: '' }] },
    { cited: [{ ...entry, urls: [null] as unknown as string[] }] }
  ]) {
    const record = edition({ cited: [entry], ...patch })
    const page = pageHistory(buildHistory([{ ...record, model: 'none' }]), { offset: 0 })
    expect(page.editions[0]?.status).toBe('unknown')
    expect(page.rows).toEqual([])
  }
  const local = { ...edition({ kind: 'aggregate', cited: [entry] }), model: 'none' }
  expect(pageHistory(buildHistory([local]), { offset: 0 }).total).toBe(1)
})

it('同一期同一 ID 指向互相矛盾的原文时，不能伪造两份独立证据', () => {
  const first = citation('v12')
  const conflict = { ...citation('v120'), itemId: first.itemId }
  const page = pageHistory(buildHistory([edition({ cited: [first, conflict] })]), { offset: 0 })
  expect(page.editions[0]?.status).toBe('unknown')
  expect(page.rows).toEqual([])
})

it('仅给可打开的 HTTP(S) 原文保留地址，损坏或冲突的覆盖数据不能伪装为采集成功', () => {
  const rows = ['file:///private/test', 'javascript:void(0)', 'https://user:pw@example.org/news'].map((url, i) =>
    ({ ...citation(String(i)), url, urls: [url] }))
  for (const coverage of [{ failedSources: 4 }, { sourceCount: -1 }, { reusedSources: 1 }]) {
    const page = pageHistory(buildHistory([edition({ cited: rows, ...coverage })]), { offset: 0 })
    expect(page.editions[0]?.failedSources).toBeUndefined()
    expect(page.editions[0]?.sourceCount).toBeUndefined()
    expect(page.editions[0]?.reusedSources).toBeUndefined()
    expect(page.rows.map(r => r.url)).toEqual(['', '', ''])
    expect(JSON.stringify(page)).not.toContain('user:pw')
  }
})

it('标题和来源搜索使用旧稿全文匹配，跨期分页保持快照总数和引用次序', () => {
  const entries = Array.from({ length: 23 }, (_, i) => citation('v' + i))
  entries[1]!.title = '长文'.repeat(500) + '末尾'
  const history = buildHistory([edition({ cited: entries.slice(0, 13) }), edition({ cited: entries.slice(13) }, 26)])
  const pages = [0, 10, 20, 30].map(offset => pageHistory(history, { offset, query: 'tech FEED' }))
  expect(pages.map(p => [p.offset, p.total, p.rows.length])).toEqual([[0, 23, 10], [10, 23, 10], [20, 23, 3], [30, 23, 0]])
  expect(pages.flatMap(p => p.rows.map(r => r.itemId))).toEqual(entries.map(e => e.itemId))
  for (const page of pages) expect(page.editions.map(e => e.total)).toEqual([13, 10])
  const long = pageHistory(history, { offset: 0, query: '末尾' })
  expect(long.total).toBe(1)
  expect(long.rows[0]!.title.length).toBeLessThanOrEqual(500)
})
