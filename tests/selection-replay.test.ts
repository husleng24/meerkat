import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { createSelectionReplay, pageMaterials } from '../src/app/selection-replay'
import { seedHistory } from '../scripts/selection-replay/history-fixture'
import { replaySessions } from '../src/main/selection-replay'
import { prepareRecompose } from '../src/main/daily'
import { resolveSelectionPolicy } from '../src/app/selection-policy'
import { briefDay } from '../src/app/brief-identity'
import { NOW, seedSelection } from '../scripts/selection-replay/fixtures'

it('在不重新成稿的情况下解释被上限挡住的第十二条，仍可查看撤回摘录', () => {
  const store = createMemoryStore()
  try {
    seedSelection(store)
    const result = createSelectionReplay(store, 'ai', NOW, 12, 'demo')
    const page = pageMaterials(result.materials, { offset: 0, query: '撤回' })
    expect(page.rows).toMatchObject([{
      itemId: 'v12', rank: 12, baseScore: 20, score: 20, a: 'limited', b: 'selected',
      change: 'added', url: 'https://example.org/changelog#v12', summary: '新平台已暂停开放，恢复时间待定。'
    }])
  } finally {
    store.close()
  }
})

function example(upgrade = false, limit = 10) {
  const store = createMemoryStore()
  const rows = seedSelection(store, NOW, upgrade, limit)
  const run = (cap: number) => createSelectionReplay(store, 'ai', NOW, cap, 'demo')
  return { store, rows, run }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([false, true])('选材顺序、分数和共同来源与正式重写一致，工具规则 %s', upgrade => {
  for (const [a, b] of [[10, 12], [12, 10], [10, 10], [10, 200]] as const) {
    const { store, run } = example(upgrade, a)
    try {
      const read = vi.spyOn(store.items, 'forTopicSince')
      const marks = vi.spyOn(store.items, 'briefedIdsBefore')
      const compare = run(b)
      expect(read).toHaveBeenCalledTimes(1)
      expect(marks).toHaveBeenCalledTimes(1)
      expect(run(b)).toEqual(compare)
      const { summary, materials } = compare
      const expected = (max: number) => Math.min(max, 12)
      expect(summary).toMatchObject({
        now: NOW, inputCount: 15, sourceCount: 2, since: NOW - 48 * 3600000,
        kept: expected(Math.min(a, b)), added: Math.max(0, expected(b) - expected(a)),
        removed: Math.max(0, expected(a) - expected(b))
      })
      for (const side of ['a', 'b'] as const) {
        const maxItems = side === 'a' ? a : b
        const selectionPolicy = { ...store.topics.get('ai')!.selectionPolicy, maxItems }
        const formal = prepareRecompose(store, { now: NOW, topicId: 'ai', selectionPolicy })
        expect(summary[side]).toEqual({
          merged: 1, previous: 1, excluded: 1, limited: 12 - expected(maxItems), selected: expected(maxItems), maxItems
        })
        const rows = materials.filter(row => row[side] === 'selected')
        expect(rows.map(r => [r.itemId, r.sourceId, r.score, r.alsoIn])).toEqual(
          formal.materials.items.map(i => [i.id, i.sourceId, i.score, i.alsoIn]))
      }
      expect(materials.filter(r => r.itemId === 'v02')).toMatchObject([
        { sourceId: 's1', rank: 2, alsoIn: ['s2'] },
        { sourceId: 's2', a: 'merged', b: 'merged', merge: { sourceName: 's1', itemId: 'v02', basis: 'url' } }
      ])
      expect(materials.find(r => r.itemId === 'v12')).toMatchObject(upgrade
        ? { rank: 10, boosted: ['撤回'], score: 21.5 } : { rank: 12, boosted: [], score: 20 })
      expect(materials.find(r => r.itemId === 'v10')).toMatchObject(upgrade
        ? { rank: 12, suppressed: ['预告'], score: 18.5 } : { rank: 10, suppressed: [], score: 21 })
      expect(materials.find(r => r.itemId === 'prev')?.a).toBe('previous')
      expect(materials.find(r => r.itemId === 'otherbucket')?.a).toBe('excluded')
      expect(new Set(materials.map(r => r.inputIndex)).size).toBe(15)
    } finally { store.close() }
  }
})

it('引用时间左闭右开，窗口含起点，今天与其他主题的引用不排除', () => {
  const { store, rows, run } = example()
  try {
    const since = NOW - 90 * 86400000
    store.items.markBriefed(['v03'], since, 'ai')
    store.items.markBriefed(['v04'], since - 1, 'ai')
    const edge = NOW - 48 * 3600000
    store.items.upsertMany(['in', 'out'].map((id, i) => ({
      ...rows[0]!, id, url: 'https://example.org/changelog#' + id, publishedAt: edge - i
    })))
    const { materials } = run(200)
    expect(briefDay(NOW).start).toBe(Date.parse('2026-12-26T16:00:00Z'))
    const ids = (reason: string) => materials.filter(r => r.b === reason).map(r => r.itemId)
    expect(ids('previous').sort()).toEqual(['prev', 'v03'])
    expect(ids('selected')).toEqual(expect.arrayContaining(['in', 'v01', 'v02', 'v04']))
    expect(materials.some(row => row.itemId === 'out')).toBe(false)
  } finally { store.close() }
})

it('同源同分遵循冻结输入，跨源同分按来源排序。低分转载保留原地址与补充原句', () => {
  const { store, rows, run } = example()
  try {
    const first = { ...rows[0]!, score: 8, title: '工程团队公开发布试用资格变动', url: 'https://example.org/first' }
    const copy = { ...first, id: 'copy', sourceId: 's2', score: 3, url: 'https://example.org/copy', summary: '次日暂停开放。' }
    const a = { ...rows[3]!, score: 21 }
    const input = [first, copy, a, rows[9]!, rows[10]!]
    vi.spyOn(store.items, 'forTopicSince').mockReturnValue(input)
    // Only the storage boundary varies the upstream order.
    const left = run(12)
    input.reverse()
    const right = run(12)
    expect(left.materials.slice(0, 3).map(r => r.itemId)).toEqual(['v04', 'v10', 'v11'])
    expect(right.materials.slice(0, 3).map(r => r.itemId)).toEqual(['v10', 'v04', 'v11'])
    for (const result of [left, right]) {
      expect(result.summary.a.selected).toBe(4)
      expect(result.materials.find(r => r.itemId === 'copy')).toMatchObject({
        merge: { itemId: 'v01', basis: 'title' }, a: 'merged', url: copy.url, summary: copy.summary
      })
    }
  } finally { store.close() }
})

it('跨日更正与不同版本独立定位，预告、开放、暂停和只有标题的条目仍可回查', () => {
  const { store, run, rows } = example()
  try {
    store.items.upsertMany([{
      ...rows[0]!, id: 'correction', score: 1, url: 'https://example.org/changelog#correction',
      title: '跨日更正', summary: '此前试用仅限特定平台。', publishedAt: NOW
    }])
    const { materials } = run(10)
    const find = (id: string) => materials.find(m => m.itemId === id)!
    expect(find('v10')).toMatchObject({ summary: '', a: 'selected', url: rows[9]!.url })
    expect(find('v11')).toMatchObject({ title: '新平台开放试用', a: 'limited', url: rows[10]!.url })
    expect(find('v12')).toMatchObject({ title: '撤回新平台试用资格', a: 'limited', url: rows[11]!.url })
    expect(find('correction')).toMatchObject({ summary: '此前试用仅限特定平台。', rank: 13, a: 'limited' })
  } finally { store.close() }
})

it('翻页固定原始输入，限定返回范围，筛选不改全局排序或计数', () => {
  const { store, run, rows } = example()
  try {
    store.items.upsertMany(Array.from({ length: 206 }, (_, i) => ({
      ...rows[0]!, id: 'extra' + i, score: 1, url: 'https://example.org/changelog#extra' + i, title: '额外素材 ' + i
    })))
    const { materials, summary } = run(200)
    const out = []
    for (let offset = 0; offset < 206; offset += 10) {
      const page = pageMaterials(materials, { offset, query: '额外素材' })
      expect(page.rows.length).toBe(Math.min(10, 206 - offset))
      expect(page.total).toBe(206)
      out.push(...page.rows)
    }
    expect(new Set(out.map(r => r.itemId)).size).toBe(206)
    expect(out.map(r => r.rank)).toEqual(Array.from({ length: 206 }, (_, i) => i + 13))
    expect(pageMaterials(materials, { offset: 206, query: '额外素材' }).rows).toEqual([])
    expect(pageMaterials(materials, { offset: 0, query: 'S2' }).total).toBe(2)
    expect(pageMaterials(materials, { offset: 0, filter: 'added' }).total).toBe(190)
    expect(pageMaterials(materials, { offset: 0, filter: 'merged' }).total).toBe(1)
    expect(summary.b).toMatchObject({ limited: 18, selected: 200 })
  } finally { store.close() }
})

it('主题、窗口和句柄隔离，刷新才重新读取，错误参数与过期关闭无效', () => {
  const { store } = example()
  try {
    seedHistory(store)
    vi.useFakeTimers({ now: NOW })
    const api = replaySessions(() => store)
    const sender = {}
    const start = { topicId: 'ai', maxItems: 12 }
    for (const maxItems of [-1, 9, 201, 11.5, Infinity, NaN, '10', null]) {
      expect(api.open(sender, { ...start, maxItems })).toBeNull()
    }
    expect(api.open(sender, { ...start, selectionPolicy: {} })).toBeNull()
    expect(api.open(sender, { ...start, topicId: 'missing' })).toBeNull()
    const summary = api.open(sender, start)!
    const ref = { topicId: 'ai', id: summary.id }
    const read = { ...ref, offset: 0 }
    expect(api.materials({}, read)).toBeNull()
    expect(api.history(sender, { ...read, topicId: 'other' })).toBeNull()
    for (const invalid of [{ offset: -1 }, { offset: 0.5 }, { query: 'a'.repeat(121) }, { filter: 'bad' }, { limit: 200 }]) {
      expect(api.materials(sender, { ...read, ...invalid })).toBeNull()
    }
    expect(api.history(sender, { ...read, itemId: '' })).toBeNull()
    store.topics.setSources('ai', [])
    const topic = store.topics.get('ai')!
    store.topics.upsert({ ...topic, selectionPolicy: resolveSelectionPolicy({ maxItems: 17 }) })
    expect(api.materials(sender, read)?.total).toBe(15)
    expect(api.history(sender, { ...read, itemId: 'v12' })?.total).toBe(1)
    const refreshed = api.open(sender, start)!
    expect(refreshed).toMatchObject({ sourceCount: 0, inputCount: 0, a: { maxItems: 17 } })
    api.close(sender, ref)
    expect(api.materials(sender, read)).toBeNull()
    const next = { ...read, id: refreshed.id }
    expect(api.materials(sender, next)?.total).toBe(0)
    api.close(sender, { ...ref, id: refreshed.id })
    expect(api.materials(sender, next)).toBeNull()
    vi.spyOn(store.items, 'forTopicSince').mockImplementationOnce(() => { throw new Error('私密路径') })
    expect(api.open(sender, start)).toBeNull()
    expect(api.open(sender, start)?.inputCount).toBe(0)
  } finally { store.close() }
})

it('同 ID 不同原文且未合并时拒绝错误归位，不给两份材料同一席位', () => {
  const { store, rows, run } = example()
  try {
    const conflict = { ...rows[2]!, sourceId: 's2', title: '其他条目', url: 'https://example.org/changelog#changed', score: 0 }
    store.items.recordCollection([conflict], [], NOW)
    expect(() => run(10)).toThrow('材料身份冲突')
  } finally { store.close() }
})

it('异常长文本仍按完整标题查询，分页限制显示长度且不暴露带凭据的网址', () => {
  const { store, rows, run } = example()
  try {
    const title = '示例'.repeat(5000) + '末尾标记'
    const report = { ...rows[0]!, title, summary: title, url: 'https://name:secret@example.org/abc' }
    store.items.upsertMany([{ ...report, id: 'long' }])
    const { materials } = run(10)
    const page = pageMaterials(materials, { query: '末尾标记', offset: 0 })
    expect(page.total).toBe(1)
    expect(page.rows[0]!.title).toHaveLength(500)
    expect(page.rows[0]!.summary).toHaveLength(900)
    expect(page.rows[0]!.summary.endsWith('…')).toBe(true)
    expect(page.rows[0]!.url).toBe('')
  } finally { store.close() }
})
