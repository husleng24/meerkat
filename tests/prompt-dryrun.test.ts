import { describe, it, expect, vi } from 'vitest'

// main/daily -> log -> electron；测试里必须 mock，否则 Electron 44 会触发二进制下载
vi.mock('electron', () => ({ app: { getPath: () => '/tmp/meerkat-test' } }))
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { dryRunPrompt } from '../src/main/prompt-eval'
import { recomposeDaily } from '../src/main/daily'
import { createProviderInstance } from '../src/main/providers'
import type { ChatRequest } from '../src/core/ports/chat'
vi.mock('../src/main/providers', () => ({ createProviderInstance: vi.fn() }))
import type { Item } from '../src/core/domain/types'

const NOW = Date.now()

function item(id: string, title: string): Item {
  return {
    id,
    sourceId: 's1',
    title,
    url: `https://example.com/${id}`,
    summary: title,
    bucket: 'product',
    score: 10,
    formulaVersion: 1,
    alsoIn: [],
    publishedAt: NOW,
    fetchedAt: NOW
  }
}

function seed() {
  const store = createMemoryStore()
  store.sources.upsertMany([
    { id: 's1', name: '官方博客', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 }
  ])
  store.topics.setSources('ai', ['s1'])
  store.items.upsertMany([item('i1', '新模型发布'), item('i2', '产品更新')])
  return store
}

describe('提示词试跑', () => {
  const deps = { compose: { provider: 'deepseek' as const, model: 'test-model', key: '' }, promptText: '默认' }
  const input = { topicId: 'ai', profileId: 'p1', profileName: '定制', profileVersion: 2 }

  it('同一 v2 基准的两个草稿可区分，重写与试跑共用候选、预算和校验', async () => {
    const store = seed()
    store.items.upsertMany([item('i3', '新硬件')])
    store.prompts.create({ id: 'p1', name: '定制', version: 1, systemMd: '旧版', createdAt: NOW, updatedAt: NOW })
    store.prompts.update('p1', { systemMd: '发布版' })
    store.topics.upsert({ ...store.topics.get('ai')!, promptProfileId: 'p1' })
    const chat = vi.fn(async (_request: ChatRequest) => ({
      ok: true as const, text: '- **新模型发布** [来源](https://example.com/i1)', model: '实际模型', usage: { input: 4, output: 5 }
    }))
    vi.mocked(createProviderInstance).mockReturnValue({ id: 'test', chat, listModels: () => [] })
    const trial = async (systemMd: string) => {
      const result = await dryRunPrompt(store, deps, { ...input, systemMd })
      if (!result.ok) throw new Error(result.error)
      return result.result
    }
    const a = await trial('草稿甲')
    const b = await trial('草稿乙')
    const original = await trial('发布版')
    expect(a.trial).toMatchObject({ draft: true, model: '实际模型', maxTokens: 32000 })
    expect(a.trial.fingerprint).not.toBe(b.trial.fingerprint)
    expect(original.trial.draft).toBe(false)
    expect(original.degraded).toBe(false)
    expect(original.metrics.cited).toBe(1)
    expect(original.trial.itemIds.slice().sort()).toEqual(['i1', 'i2', 'i3'])
    expect(store.items.briefedIds(0, 'ai').size).toBe(0)
    expect(store.briefs.latest('ai')).toBeUndefined()
    await recomposeDaily(store, deps, { topicId: 'ai' })
    expect(chat.mock.calls[2]![0]).toEqual(chat.mock.calls[3]![0])
    store.prompts.addEvaluation({
      ...input, trial: a.trial, metrics: a.metrics, rating: 4, id: 'e1', createdAt: NOW
    })
    expect(store.prompts.evaluations('ai')[0]?.trial).toEqual(a.trial)
    expect(store.prompts.get('p1')?.systemMd).toBe('发布版')
  })

  it('1–2 个候选直接生成本地简讯，试跑不会调用供应商', async () => {
    vi.mocked(createProviderInstance).mockClear()
    const res = await dryRunPrompt(seed(), deps, {
      topicId: 'ai', profileId: 'builtin', profileVersion: 0
    })
    expect(res).toMatchObject({ ok: true, result: { model: 'short', degraded: false, trial: { maxTokens: 0 } } })
    expect(createProviderInstance).not.toHaveBeenCalled()
  })

  it('不合格试跑保留实际模型和诊断，不将本地回退素材计为模型引用', async () => {
    const store = seed()
    store.items.upsertMany([item('i3', '新硬件')])
    vi.mocked(createProviderInstance).mockReturnValue({
      id: 'test', listModels: () => [],
      chat: async () => ({ ok: true, text: '[失配](https://example.com/missing)', model: '实际模型', usage: { input: 5, output: 9 } })
    })
    const res = await dryRunPrompt(store, deps, { topicId: 'ai', profileId: 'builtin', profileVersion: 0 })
    expect(res).toMatchObject({
      ok: true, result: {
        trial: { model: '实际模型', maxTokens: 32000 }, degraded: true,
        metrics: { linkRate: 0, links: 1, cited: 0 }
      }
    })
    expect(store.briefs.latest('ai')).toBeUndefined()
  })

  it('没有模型时也能返回降级稿和指标，且不落库', async () => {
    const store = seed()
    store.items.upsertMany([item('i3', '新硬件')])
    const before = store.briefs.list(10, 'ai').length
    const res = await dryRunPrompt(store, { compose: null, promptText: 'PROMPT' }, {
      topicId: 'ai',
      profileId: 'builtin',
      profileVersion: 0
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.result.degraded).toBe(true)
    expect(res.result.metrics.items).toBe(3)
    expect(res.result.metrics.cited).toBeGreaterThan(0)
    expect(store.briefs.list(10, 'ai').length).toBe(before)
  })

  it('主题不存在时返回错误', async () => {
    const store = seed()
    const res = await dryRunPrompt(store, { compose: null, promptText: 'PROMPT' }, {
      topicId: 'nope',
      profileId: 'builtin',
      profileVersion: 0
    })
    expect(res.ok).toBe(false)
  })
})

describe('评测记录', () => {
  it('保存后能按主题读出', () => {
    const store = seed()
    store.prompts.addEvaluation({
      id: 'pe-1',
      topicId: 'ai',
      profileId: 'pp-1',
      profileName: '时装',
      profileVersion: 2,
      rating: 4,
      notes: '结构更清楚',
      metrics: { cited: 12, linkRate: 100 },
      createdAt: NOW
    })
    const list = store.prompts.evaluations('ai')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ rating: 4, metrics: { cited: 12, linkRate: 100 } })
  })
})
