import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { collectReusableItems, recomposeDaily } from '../src/main/daily'
import { composeTarget } from '../src/main/providers'
import { briefCards } from '../src/app/brief-cards'
import { resolveSelectionPolicy } from '../src/app/selection-policy'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import type { Store } from '../src/core/ports/store'
import type { Item, Source } from '../src/core/domain/types'

vi.mock('electron', () => ({}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))

const NOW = Date.parse('2026-11-01T15:00:00+08:00')
const HOUR = 3_600_000
const DAY = 24 * HOUR

function src(id: string): Source {
  return {
    id,
    name: id,
    kind: 'rss',
    url: `https://example.com/${id}.xml`,
    tier: 1,
    bucketHint: 'product',
    enabled: true,
    failStreak: 0
  }
}

function item(id: string, sourceId: string, ageHours: number): Item {
  return {
    id,
    sourceId,
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    summary: '',
    bucket: 'product',
    score: 10,
    formulaVersion: 1,
    alsoIn: [],
    publishedAt: NOW - ageHours * HOUR,
    fetchedAt: NOW - ageHours * HOUR
  }
}

function seeded(s = createMemoryStore()): Store {
  s.sources.upsertMany([src('s1'), src('s2')])
  s.topics.setSources('ai', ['s1'])
  s.items.upsertMany([
    item('fresh', 's1', 2), // 今天抓到、没推过 → 要
    item('other-topic', 's2', 2), // 源不属于这个主题 → 不要
    item('too-old', 's1', 60), // 超出 48 小时 → 不要
    item('briefed-yesterday', 's1', 3), // 昨天推过 → 不要
    item('briefed-today', 's1', 1) // 今天推过（就是没法覆盖掉的那一版）→ 要
  ])
  return s
}

it('重写只按当前主题有效的报道计算共同来源，忽略旧的展示快照', () => {
  const s = createMemoryStore()
  s.sources.upsertMany([src('s1'), src('s2')])
  const first = item('same', 's1', 2)
  const second = item('same', 's2', 2)
  s.items.recordCollection([first, second], [{ ...first, alsoIn: ['s2'] }], NOW)
  expect(s.items.get('same')?.alsoIn).toEqual([])
  s.items.upsertMany([{ ...item('legacy', 's1', 1), alsoIn: ['已删除来源'] }])
  s.topics.setSources('ai', ['s1', 's2'])
  const shared = () => collectReusableItems(s, 'ai', NOW).items.find(i => i.id === 'same')
  expect(shared()?.alsoIn).toEqual(['s2'])
  const snapshot = JSON.stringify({ cited: [shared()] })
  s.briefs.save({
    id: 'previous', date: '2026-11-01', topicId: 'ai', createdAt: NOW, markdown: '来自 s1、s2',
    irJson: snapshot, model: 'test', tokensIn: 0, tokensOut: 0
  })
  s.sources.upsert({ ...src('s2'), name: '新名称' })
  expect(shared()?.alsoIn).toEqual(['新名称'])
  s.topics.setSources('ai', ['s1'])
  expect(collectReusableItems(s, 'ai', NOW).items.map(i => i.alsoIn)).toEqual([[], []])
  s.sources.remove('s2')
  expect(shared()?.alsoIn).toEqual([])
  expect(s.briefs.latest('ai')).toMatchObject({ irJson: snapshot, markdown: '来自 s1、s2' })
  s.close()
})

it.each([
  { initial: false, valid: false },
  { initial: false, valid: true },
  { initial: true, valid: true }
])('另一连接已发布时，迟到成稿不得覆盖、补标或投递（有旧稿 $initial、有效 $valid）', async ({ initial, valid }) => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-publication-'))
  const file = join(dir, 'shared.db')
  const first = seeded(createStore(file))
  const second = createStore(file)
  const pending = Promise.withResolvers<Response>()
  const reply = (id: string) => Response.json({
    choices: [{ message: { content: `- **Title ${id}**\n  [来源](https://example.com/${id})` } }]
  })
  const deps = { compose: composeTarget({ openai: 'test' }), promptText: '{topic}' }
  const rewrite = (store: Store, now: number) => recomposeDaily(store, deps, { topicId: 'ai', now })
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => reply('fresh'))
  try {
    // Equal timestamps do not guarantee the same edition.
    if (initial) await rewrite(first, NOW)
    fetch.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(reply('briefed-today'))
    const late = rewrite(first, NOW)
    const winner = await rewrite(second, initial ? NOW : NOW + 1)
    const saved = second.briefs.latest('ai')!
    const marked = second.items.briefedIds(0, 'ai')
    expect(winner.delivery?.markdown).toBe(saved.markdown)
    expect(saved.markdown).toContain('https://example.com/briefed-today')
    expect(marked).toEqual(new Set(initial ? ['fresh', 'briefed-today'] : ['briefed-today']))

    pending.resolve(valid ? reply('briefed-yesterday') : Response.json(null))
    const result = await late
    expect(result.save).toMatchObject({ write: false, reason: 'kept-existing' })
    expect(result.markedBriefed).toBe(0)
    expect(result.delivery).toBeUndefined()
    expect(first.briefs.latest('ai')).toEqual(saved)
    expect(first.items.briefedIds(0, 'ai')).toEqual(marked)
  } finally {
    fetch.mockRestore()
    first.close()
    second.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('重新成稿的素材池', () => {
  it('简讯回读的完整地址与证据、已推送条目一一对应', async () => {
    const s = seeded()
    try {
      s.topics.setSources('ai', ['s2'])
      const url = 'https://example.org/wiki/Software_(2026_(GA))'
      s.items.upsertMany([{ ...item('paren', 's2', 1), url }])
      const result = await recomposeDaily(s, { compose: null, promptText: '' }, { topicId: 'ai', now: NOW })
      const { parsed, urlToIds, trace } = briefCards(s, s.briefs.latest('ai')!)
      const links = parsed.sections.flatMap(section => section.items.flatMap(card => card.links))
      expect(result.markedBriefed).toBe(2)
      expect(urlToIds[url]).toEqual(['paren'])
      expect(new Set(links.flatMap(link => urlToIds[link.url]))).toEqual(s.items.briefedIds(0, 'ai'))
      expect(links.map(link => link.url).sort()).toEqual(trace!.cited.map(entry => entry.url).sort())
    } finally {
      s.close()
    }
  })

  it('重写只报告本地素材贡献，历史失败和不同批次的素材均不能证明本次采集覆盖', async () => {
    const s = seeded()
    try {
      s.sources.upsert({ ...src('s2'), failStreak: 1 })
      const rewrite = async (ids: string[], count: number, sources: number) => {
        s.topics.setSources('ai', ids)
        const result = await recomposeDaily(s, { compose: null, promptText: '' }, { topicId: 'ai', now: NOW })
        const saved = s.briefs.latest('ai')!
        const { trace } = briefCards(s, saved)
        expect(result).not.toHaveProperty('collect')
        expect(result.reuse.items).toHaveLength(count)
        expect(trace).toMatchObject({ reusedSources: sources, candidates: count, notice: result.notice })
        expect(trace).not.toHaveProperty('sourceCount')
        expect(trace).not.toHaveProperty('failedSources')
        expect(result.notice).toContain(`复用 ${sources} 个来源的 ${count} 条本地素材`)
        expect(result.notice).toContain('未重新抓取')
        expect(saved.markdown).toContain(result.notice!)
        expect(saved.markdown).toContain('> 回看最近')
        expect(saved.markdown).not.toMatch(/成功|采集耗时|新增|健康度/)
      }
      s.items.markBriefed(['other-topic'], NOW - DAY, 'ai')
      await rewrite(['s1', 's2'], 3, 1)
      s.items.upsertMany([item('second-batch', 's2', 0)])
      await rewrite(['s1', 's2'], 4, 2)
      s.sources.upsert(src('s3'))
      s.items.upsertMany([{ ...item('excluded', 's3', 1), bucket: 'policy' }])
      s.topics.upsert({ ...s.topics.get('ai')!, selectionPolicy: resolveSelectionPolicy({ buckets: ['product'] }) })
      await rewrite(['s1', 's2', 's3'], 4, 2)
      await rewrite(['s2'], 1, 1)
    } finally {
      s.close()
    }
  })

  it('成稿期间移除主题，迟到的预览不能重新写回', async () => {
    const store = seeded()
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      store.topics.remove('ai')
      return Response.json(null)
    })
    try {
      const deps = { compose: composeTarget({ openai: 'test' }), promptText: '{topic}' }
      await expect(recomposeDaily(store, deps, { topicId: 'ai', now: NOW })).rejects.toThrow('主题已删除')
      expect(store.briefs.latest('ai')).toBeUndefined()
      expect(store.items.briefedIds(0, 'ai')).toEqual(new Set())
    } finally {
      fetch.mockRestore()
      store.close()
    }
  })

  it('以北京时间零点分隔昨日和当日标记，标题和落库日同时切换', async () => {
    const s = seeded()
    const midnight = Date.parse('2026-11-01T16:00:00Z')
    try {
      s.items.markBriefed(['briefed-yesterday'], midnight - 1, 'ai')
      expect(collectReusableItems(s, 'ai', midnight - 1).items.map((i) => i.id)).toContain('briefed-yesterday')
      s.items.markBriefed(['briefed-today'], midnight, 'ai')
      const result = await recomposeDaily(s, { compose: null, promptText: '' }, { topicId: 'ai', now: midnight })
      expect(result.reuse.items.map((i) => i.id).sort()).toEqual(['briefed-today', 'fresh'])
      expect(result.title).toBe('AI 综合 简报 · 2026-11-02（周一）')
      expect(s.briefs.byDate('2026-11-02', 'ai')?.markdown.split('\n')[0]).toBe(`# ${result.title}`)
    } finally {
      s.close()
    }
  })

  it('重写不推进跟踪游标，也不累计无进展', async () => {
    const s = seeded()
    s.stories.create({
      id: 'watch', topicId: 'ai', title: '无人机', query: '无人机', aliases: ['无人机'],
      status: 'active', missCount: 1, createdAt: NOW - DAY, updatedAt: NOW - DAY
    })
    await recomposeDaily(s, { compose: null, promptText: '' }, { topicId: 'ai', now: NOW })
    expect(s.stories.get('watch')?.missCount).toBe(1)
    expect(s.stories.get('watch')?.lastMatchAt).toBeUndefined()
  })

  it('其他主题的高分新闻占满全库前 500 名时，本主题素材仍可选', () => {
    const s = seeded()
    s.items.upsertMany(Array.from({ length: 500 }, (_, i) => ({ ...item('hot-' + i, 's2', 1), score: 100 })))
    expect(collectReusableItems(s, 'ai', NOW).items).toHaveLength(3)
  })

  it('只取本主题的源、48 小时以内、且不是今天之前推过的', () => {
    const s = seeded()
    s.items.markBriefed(['briefed-yesterday'], NOW - DAY, 'ai')
    s.items.markBriefed(['briefed-today'], NOW - 2 * HOUR, 'ai')

    const pool = collectReusableItems(s, 'ai', NOW)

    expect(pool.items.map((i) => i.id).sort()).toEqual(['briefed-today', 'fresh'])
    // 每条素材都带上源名，成稿模板要用
    expect(pool.items.every((i) => i.sourceName === 's1')).toBe(true)
  })

  it('源统计只列真正有素材的源', () => {
    const s = seeded()
    const pool = collectReusableItems(s, 'ai', NOW)
    // s2 的条目不属于这个主题，所以源统计里只该有 s1（窗口内有 3 条）
    expect(pool.contributors).toEqual([{ name: 's1', n: 3 }])
  })

  it('别的主题推过的不影响这个主题', () => {
    const s = seeded()
    s.sources.upsertMany([src('s3')])
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
    s.topics.setSources('chip', ['s2'])
    s.items.markBriefed(['fresh'], NOW - DAY, 'chip')

    const pool = collectReusableItems(s, 'ai', NOW)
    expect(pool.items.map((i) => i.id)).toContain('fresh')
  })

  it('窗口内没有素材时返回空池（调用方据此报错而不是交白卷）', () => {
    const s = createMemoryStore()
    s.sources.upsertMany([src('s1')])
    s.topics.setSources('ai', ['s1'])

    const pool = collectReusableItems(s, 'ai', NOW)
    expect(pool.items).toEqual([])
    expect(pool.contributors).toEqual([])
  })
})
