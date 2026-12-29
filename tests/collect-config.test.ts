import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import { COLLECT_DEFAULTS, latestCollection, runCollect } from '../src/app/run-collect'
import { RunCancelledError } from '../src/app/run-cancel'
import { validateSource } from '../src/app/source-edit'
import { applyImport, buildPack, parsePack } from '../src/app/source-pack'
import type { Source } from '../src/core/domain/types'
import type { FetchResult } from '../src/core/ports/fetcher'

const source: Source = {
  id: 's1', name: '原订阅', url: 'https://example.org/original', kind: 'rss',
  enabled: true, tier: 1, bucketHint: 'product', failStreak: 2
}
const success: FetchResult = { ok: true, items: [{ title: '原订阅文章', url: 'https://example.org/1' }], ms: 1 }
const options = { ...COLLECT_DEFAULTS, now: 1_766_000_000_000 }

it('最近采集只归属发起主题，重启后保留，删除主题后清除', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-coverage-'))
  const file = join(dir, 'test.db')
  let store = createStore(file)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const topic = store.topics.get('ai')!
  const other = { ...topic, id: 'other', name: '同源主题' }
  store.topics.upsert(other)
  store.sources.upsert(source)
  for (const id of [topic.id, other.id]) store.topics.setSources(id, [source.id])
  const clock = () => options.now + 5
  await runCollect({ store, clock, fetchSource: async () => success }, { ...options, topic })
  store.close()
  store = createStore(file)
  const snapshot = { startedAt: options.now, finishedAt: clock(), sourceCount: 1, failedSources: 0 }
  expect(latestCollection(store, topic.id)).toEqual(snapshot)
  expect(latestCollection(store, other.id)).toBeUndefined()
  const failed = async () => ({ ok: false, error: '超时', ms: 0 } as const)
  await runCollect({ store, clock, fetchSource: failed }, { ...options, now: options.now + 1 })
  expect(latestCollection(store, topic.id)).toEqual(snapshot)
  const pending = runCollect({ store, clock, fetchSource: failed }, { ...options, topic, now: options.now + 2 })
  store.topics.remove(topic.id)
  expect(latestCollection(store, topic.id)).toBeUndefined()
  store.topics.upsert({ ...topic, createdAt: topic.createdAt + 1 })
  await pending
  expect(latestCollection(store, topic.id)).toBeUndefined()
})

it('过迟的批次、取消及无来源都不会覆盖已完成检查', async () => {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const topic = store.topics.get('ai')!
  store.sources.upsert(source)
  store.topics.setSources(topic.id, [source.id])
  const slow = Promise.withResolvers<FetchResult>()
  const deps = { store, clock: () => options.now + 10, fetchSource: async () => success }
  const pending = runCollect({ ...deps, fetchSource: () => slow.promise }, { ...options, topic })
  await runCollect(deps, { ...options, topic, now: options.now + 1 })
  slow.resolve({ ok: false, error: '迟到', ms: 1 })
  await pending
  const snapshot = { startedAt: options.now + 1, finishedAt: deps.clock(), sourceCount: 1, failedSources: 0 }
  expect(latestCollection(store, topic.id)).toEqual(snapshot)
  const controller = new AbortController()
  await expect(runCollect(deps, {
    ...options, topic, now: options.now + 2, signal: controller.signal, onProgress: () => controller.abort()
  })).rejects.toThrow(RunCancelledError)
  store.topics.setSources(topic.id, [])
  await runCollect(deps, { ...options, topic, now: options.now + 3 })
  expect(latestCollection(store, topic.id)).toEqual(snapshot)
})

it.each([success, { ok: false, error: '旧地址失败', ms: 1 } as const])(
  '采集期间改址后，旧响应不写入素材或健康度（成功 $ok）',
  async response => {
    const store = createMemoryStore()
    store.sources.upsert(source)
    const pending = runCollect({ store, fetchSource: async () => response }, options)
    const edit = validateSource({
      id: source.id, name: '新订阅', url: 'https://example.org/new', tier: 1, bucketHint: 'product'
    }, store.sources.list())
    if (!edit.ok) throw new Error(edit.error)
    store.sources.upsert(edit.source)
    const result = await pending
    expect(result).toMatchObject({ nSources: 1, nOk: 0, nRaw: 0, nKept: 0, items: [], itemIds: [] })
    expect(result.sourceStats[0]).toMatchObject({ ok: false, n: 0, note: expect.stringContaining('变更') })
    expect(store.sources.get(source.id)).toMatchObject({ failStreak: 2 })
    expect(store.items.count()).toBe(0)
    store.close()
  }
)

it('导入替换地址或抓取参数后，拒收旧响应并保留历史数据和健康度', async () => {
  const store = createMemoryStore()
  store.sources.upsertMany([source, { ...source, id: 's2', name: '另一个源', url: 'https://example.org/second' }])
  const previous = await runCollect({ store, fetchSource: async () => success }, options)
  const pack = buildPack(store, { kind: 'all' })
  const pending = runCollect({ store, fetchSource: async () => ({ ok: false, error: '旧请求失败', ms: 1 }) },
    { ...options, now: options.now + 1 })
  applyImport(store, parsePack({
    ...pack,
    sources: pack.sources.map(s => s.id === 's1' ? { ...s, url: 'https://example.org/changed' } : { ...s, windowHours: 12 })
  }))
  const result = await pending
  expect(result.sourceStats.map(s => s.sourceId).sort()).toEqual(['s1', 's2'])
  for (const stat of result.sourceStats) {
    expect(stat).toMatchObject({ ok: false, n: 0, note: expect.stringContaining('变更') })
    expect(store.sources.get(stat.sourceId!)).toMatchObject({ failStreak: 0, avgItems: 1 })
  }
  expect(store.items.get(previous.itemIds[0]!)?.title).toBe('原订阅文章')
  store.close()
})

it('响应后、整批提交前删除来源不影响其他来源入库', async () => {
  const store = createMemoryStore()
  store.sources.upsertMany([source, { ...source, id: 's2', name: '保留', url: 'https://example.org/other' }])
  const result = await runCollect({
    store,
    fetchSource: async s => s.id === 's1' ? success : {
      ok: true, items: [{ title: '有效文章', url: 'https://example.org/2' }], ms: 1
    }
  }, { ...options, onProgress: p => { if (p.name === source.name) store.sources.remove(source.id) } })
  expect(result).toMatchObject({ nSources: 2, nOk: 1, nRaw: 1, nKept: 1, items: [{ sourceId: 's2' }] })
  expect(store.sources.get('s2')?.failStreak).toBe(0)
  expect(store.items.count()).toBe(1)
  store.close()
})

it('仅改名沿用同一订阅，使用当前名称和已确认的统计', async () => {
  const store = createMemoryStore()
  store.sources.upsert(source)
  const pending = runCollect({ store, fetchSource: async () => success }, options)
  store.sources.upsert({ ...source, name: '当前名称' })
  expect(await pending).toMatchObject({
    nOk: 1, items: [{ sourceName: '当前名称' }], sourceStats: [{ ok: true, name: '当前名称' }]
  })
  expect(store.sources.get(source.id)?.failStreak).toBe(0)
  store.close()
})

it('首个来源已响应后取消，整批素材和健康度均不发布', async () => {
  const store = createMemoryStore()
  store.sources.upsertMany([source, { ...source, id: 's2', name: '第二个源', url: 'https://example.org/second' }])
  const controller = new AbortController()
  await expect(runCollect({ store, fetchSource: async () => success }, {
    ...options, signal: controller.signal, concurrency: 1, onProgress: () => controller.abort()
  })).rejects.toThrow(RunCancelledError)
  expect(store.sources.list().map(s => s.failStreak)).toEqual([2, 2])
  expect(store.items.count()).toBe(0)
  expect(store.runs.recent(1)[0]).toMatchObject({ nRaw: 0, nKept: 0, errorsJson: '["cancelled"]' })
  store.close()
})
