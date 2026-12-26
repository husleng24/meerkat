import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import { httpGet } from '../src/adapters/http/client'
import { fetchSource } from '../src/adapters/sources'
import { PRODUCTS, type ProductId } from '../src/core/domain/product'
import { previewProduct, productHistory, startProduct } from '../src/app/product-watch'
import { applyImport, parsePack } from '../src/app/source-pack'
import { COLLECT_DEFAULTS, runCollect } from '../src/app/run-collect'
import { refreshStories, setStoryStatus } from '../src/app/story-tracking'
import { runDaily } from '../src/main/daily'
import { runStoriesAfterCollect } from '../src/main/story-runner'

const show = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  Notification: class {
    static isSupported() { return true }
    constructor(private options: { body: string }) {}
    on() {}
    show() { show(this.options.body) }
  }
}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))
vi.mock('../src/main/paths', () => ({}))
vi.mock('../src/main/export', () => ({}))
vi.mock('../src/main/email-secret', () => ({}))
vi.mock('../src/adapters/http/client', () => ({ httpGet: vi.fn() }))

const http = vi.mocked(httpGet)
const now = Date.parse('2026-11-01T04:00:00Z')
const hour = 3_600_000
const time = (hours: number) => now + hours * hour
let store: ReturnType<typeof createMemoryStore>

function official(id: number, hours: number, product: ProductId = 'claude-code') {
  const tag = (product === 'codex-cli' ? 'rust-' : '') + 'v2.0.' + id
  return { id, name: tag, tag_name: tag, draft: false, prerelease: false, body: 'Official notes',
    html_url: 'https://github.com/' + PRODUCTS[product].repo + '/releases/tag/' + tag,
    published_at: new Date(time(hours)).toISOString(), updated_at: new Date(time(hours)).toISOString() }
}
function json(rows: unknown) {
  return { status: 200, body: JSON.stringify(rows), contentType: 'application/json' }
}

function start(productId: ProductId = 'claude-code') {
  const target = { topicId: 'ai', productId }
  const preview = previewProduct(store, target, now)
  const result = startProduct(store, { ...target, token: preview.token }, now)
  if (!result.ok) throw new Error(result.error)
  return result.storyId
}

function run(hours: number, ...records: unknown[]) {
  http.mockResolvedValue(json(records))
  return runDaily(store, { promptText: '', compose: null, refreshWatches: runStoriesAfterCollect }, { topicId: 'ai', now: time(hours) })
}

beforeEach(() => {
  store = createMemoryStore()
  http.mockReset()
  show.mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
  store.close()
})

it.each(['claude-code', 'codex-cli'] as const)('自定义导入、开启、跨窗补查只选一版，重放不重复 · %s', async product => {
  const url = 'https://github.com/' + PRODUCTS[product].repo + '/releases.atom'
  applyImport(store, parsePack({ format: 'meerkat/source-pack', version: 1,
    sources: [{ id: 'local', name: '我的订阅', kind: 'atom', url, tier: 1, bucketHint: 'product' }],
    topics: [{ ...store.topics.get('ai')!, sources: ['local'] }]
  }), time(-2))
  const id = start(product)
  expect(store.topics.sourceIds('ai')).toEqual(['local'])
  const rows = [official(3, 1, product), official(2, 2, product), official(1, -1, product)]
  const result = await run(90, ...rows)
  expect(result.collect.items).toHaveLength(0)
  expect(http).toHaveBeenCalledOnce()
  expect(show).toHaveBeenCalledOnce()
  expect(store.stories.pendingPage(id, 0)).toMatchObject([{ evidence: { sourceId: 'local', release: { releaseId: '2' } } }])
  expect(productHistory(store, id, 0).entries.map(e => e.label)).toEqual(['已提醒', '仅历史', '仅历史'])
  await run(91, ...rows.reverse())
  expect(show).toHaveBeenCalledOnce()
  expect(store.stories.get(id)?.check).toMatchObject({ verifiedAt: time(91), outcome: 'unchanged' })
})

it('已读版本的官方撤回和新版独立待看，历史版只修正历史，同批只提示一次', async () => {
  const id = start()
  // A pre-watch release stays history-only. A same-batch release is now shown with the reminder.
  const a = official(1, -1)
  const b = official(2, 2)
  await run(3, a, b)
  const [original] = store.stories.pendingPage(id, 0)
  expect(store.stories.markUpdateRead(original!)).toBe(true)
  const withdrawn = (row: typeof a) => ({ ...row, body: 'This release has been withdrawn.', updated_at: new Date(time(4)).toISOString() })
  const rows = [withdrawn(a), withdrawn(b), official(3, 4)]
  await run(5, ...rows)
  expect(show).toHaveBeenCalledTimes(2)
  expect(show.mock.calls[1]?.[0]).toContain('2 条进展')
  expect(store.stories.pendingPage(id, 0).map(row => row.kind).sort()).toEqual(['correction', 'progress'])
  expect(productHistory(store, id, 0).entries.map(e => e.label)).toEqual(['已提醒', '已撤回', '已撤回'])
  await run(6, ...rows)
  expect(store.stories.releaseUpdates(id)).toHaveLength(3)
  expect(show).toHaveBeenCalledTimes(2)
})

it('同一仓库在主题里存在多个本地订阅时，只采一次，保留各来源的健康记录', async () => {
  const id = start()
  const source = store.sources.list()[0]!
  store.sources.upsert({ ...source, id: 'alias', kind: 'rss', url: source.url + '?via=import' })
  store.topics.addSource('ai', 'alias')
  const { collect } = await run(2, official(1, 1))
  expect(http).toHaveBeenCalledOnce()
  expect(collect.nOk).toBe(2)
  expect(store.stories.pendingPage(id, 0)).toHaveLength(1)
  expect(store.stories.releaseHistory('claude-code')).toHaveLength(1)
})

it('只改变预发布阶段也能识别转正，自定义 ID 换到其他仓库不会伪造覆盖', async () => {
  const id = start()
  const row = official(1, -5)
  await run(1, { ...row, prerelease: true })
  expect(show).not.toHaveBeenCalled()
  const source = store.sources.list()[0]!
  store.sources.upsert({ ...source, url: 'https://github.com/openai/codex/releases.atom' })
  const batch = { now: time(2), sourceStats: [{ sourceId: source.id, name: source.name, ok: true }], itemIds: [], topicId: 'ai' }
  refreshStories(store, batch)
  expect(store.stories.get(id)?.check).toMatchObject({ verifiedAt: time(1), outcome: 'unverified' })
  store.sources.upsert(source)
  await run(3, row)
  expect(store.stories.get(id)?.coverageWarning).toBeUndefined()
  expect(store.stories.pendingPage(id, 0)).toMatchObject([{ reason: '本轮确认转为正式版' }])
  await run(4, row)
  expect(show).toHaveBeenCalledOnce()
})

it('缺页或写入失败保留已核实记录，重跑时重新选版，旧检查不推进', async () => {
  const id = start()
  await run(1, official(1, -1))
  const row = official(3, 3)
  await run(4, row, { id: 'invalid' })
  expect(store.stories.get(id)?.check).toMatchObject({ verifiedAt: time(1), outcome: 'unverified' })
  expect(store.stories.get(id)?.coverageWarning).toBeTruthy()
  expect(show).not.toHaveBeenCalled()
  expect(productHistory(store, id, 0).entries[0]?.tag).toBe('v2.0.3')
  const write = vi.spyOn(store.stories, 'addUpdate').mockImplementation(() => { throw new Error('无法写入') })
  await run(5, official(2, 2))
  expect(write).toHaveBeenCalledTimes(2)
  expect(store.stories.get(id)?.check?.verifiedAt).toBe(time(1))
  expect(store.stories.get(id)?.coverageWarning).toContain('保存')
  expect(show).not.toHaveBeenCalled()
  write.mockRestore()
  await run(6, official(2, 2))
  expect(store.stories.get(id)?.coverageWarning).toBeUndefined()
  expect(store.stories.pendingPage(id, 0)).toMatchObject([{ evidence: { release: { releaseId: '3' } } }])
  expect(show).toHaveBeenCalledOnce()
})

it('采集提交后中断，保留原证据并从完整检查边界继续，暂停时不推进', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-recover-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'meerkat.db')
  store.close()
  store = createStore(file)
  const id = start()
  http.mockResolvedValue(json([official(1, 1)]))
  await runCollect({ store, fetchSource, clock: () => time(2) }, { now: time(2), ...COLLECT_DEFAULTS })
  store.close()
  store = createStore(file)
  expect(store.stories.get(id)?.check).toBeUndefined()
  setStoryStatus(store, id, 'paused')
  refreshStories(store, { topicId: 'ai', now: time(3), itemIds: [] })
  expect(store.stories.get(id)?.check).toBeUndefined()
  setStoryStatus(store, id, 'active')
  await run(4, official(9, -1))
  expect(store.stories.releaseUpdates(id)).toMatchObject([{ evidence: { release: { releaseId: '1' } } }])
  store.close()
  store = createStore(file)
  await run(5, official(1, 1))
  expect(store.stories.pendingPage(id, 0)).toHaveLength(1)
  expect(show).toHaveBeenCalledOnce()
})

it('原始证据按仓库隔离，相同发布 ID 互不影响，单个来源故障不阻断其他产品', async () => {
  const claude = start()
  const codex = start('codex-cli')
  http.mockImplementation(async url => {
    if (url.includes('anthropics')) throw new Error('HTTP 503')
    return json([official(4, 1, 'codex-cli')])
  })
  await runDaily(store, { promptText: '', compose: null, refreshWatches: runStoriesAfterCollect }, { topicId: 'ai', now: time(2) })
  expect(store.stories.get(claude)?.coverageWarning).toContain('503')
  expect(store.stories.get(claude)?.check?.verifiedAt).toBeUndefined()
  expect(store.stories.pendingPage(codex, 0)).toHaveLength(1)
  http.mockImplementation(async url => json([official(4, 1, url.includes('anthropics') ? 'claude-code' : 'codex-cli')]))
  await runDaily(store, { promptText: '', compose: null, refreshWatches: runStoriesAfterCollect }, { topicId: 'ai', now: time(3) })
  expect(store.stories.pendingPage(claude, 0)).toMatchObject([{ evidence: { release: { tag: 'v2.0.4' } } }])
  expect(store.stories.get(claude)?.coverageWarning).toBeUndefined()
  expect(store.stories.pendingPage(codex, 0)).toMatchObject([{ evidence: { release: { tag: 'rust-v2.0.4' } } }])
  expect(show).toHaveBeenCalledTimes(2)
})

it('补查起点保留请求开始边界，不受批次稍后结束的影响，取消不入库', async () => {
  const id = start()
  http.mockResolvedValue(json([official(1, 1)]))
  const result = await runCollect({ store, fetchSource, clock: () => time(5) }, { now: time(2), ...COLLECT_DEFAULTS })
  refreshStories(store, { topicId: 'ai', now: time(2), ...result })
  expect(store.stories.get(id)?.check).toMatchObject({ at: time(5), verifiedAt: time(2) })
  const controller = new AbortController()
  http.mockImplementationOnce(async () => {
    controller.abort()
    return json([official(2, 3)])
  })
  await expect(runCollect({ store, fetchSource }, { now: time(6), signal: controller.signal, ...COLLECT_DEFAULTS })).rejects.toThrow()
  expect(store.stories.releaseStatus('claude-code')?.batchId).toBe(time(2))
  expect(store.stories.releaseHistory('claude-code')).toHaveLength(1)
  await run(7, official(2, 3), official(1, 1))
  expect(store.stories.pendingPage(id, 0)).toHaveLength(2)
})
