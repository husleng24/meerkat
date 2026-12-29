import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import { httpGet } from '../src/adapters/http/client'
import { fetchSource } from '../src/adapters/sources'
import { PRODUCTS, type ProductId } from '../src/core/domain/product'
import { previewProduct, productHistory, startProduct } from '../src/app/product-watch'
import { listStoryProgress, pendingProgressPage, progressHeadline } from '../src/app/story-progress'
import { applyImport, parsePack } from '../src/app/source-pack'
import { COLLECT_DEFAULTS, runCollect } from '../src/app/run-collect'
import { refreshStories, setStoryStatus } from '../src/app/story-tracking'
import { runDaily } from '../src/main/daily'
import { runStoriesAfterCollect } from '../src/main/story-runner'

const show = vi.hoisted(() => vi.fn())
const failures = vi.hoisted(() => [] as Array<() => void>)
const supported = vi.hoisted(() => vi.fn(() => true))
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  Notification: class {
    static isSupported = supported
    constructor(private options: { body: string }) {}
    on(event: string, fn: () => void) { if (event === 'failed') failures.push(fn) }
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
  failures.length = 0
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

it('共享产品记录先于本主题推进时，首页保留上次有效时间并指出缺口，不篡改原检查', async () => {
  const id = start()
  await run(2, official(1, 1))
  expect(listStoryProgress(store)[0]?.coverageWarning).toBeFalsy()
  store.stories.recordReleases('claude-code', { records: [] }, time(3), time(3))
  expect(listStoryProgress(store)[0]?.coverageWarning).toContain('本主题尚未核实')
  expect(store.stories.get(id)?.coverageWarning).toBeFalsy()
  expect(store.stories.get(id)?.check?.verifiedAt).toBe(time(2))
  await run(4, official(1, 1))
  expect(listStoryProgress(store)[0]?.coverageWarning).toBeFalsy()
})

it.each([
  ['This release has been withdrawn.', '已撤回'],
  ['Correction: The minimum runtime is Node 22.', '已更正']
])('只读修订后，原发布仍待看并带当前状态，原文及已读记录互不影响 · %s', async (body, state) => {
  const id = start()
  const original = official(1, 1)
  await run(2, original)
  const [first] = store.stories.pendingPage(id, 0)
  const revised = { ...original, body, updated_at: new Date(time(3)).toISOString() }
  await run(4, revised)
  const [correction] = store.stories.pendingPage(id, 0)
  expect(correction?.kind).toBe('correction')
  expect(store.stories.markUpdateRead(correction!)).toBe(true)
  await run(5, revised)
  const [story] = listStoryProgress(store)
  expect(story?.pendingCount).toBe(1)
  const remaining = story!.pending[0]!
  expect(progressHeadline(story!, remaining)).toBe('Claude Code v2.0.1 正式发布 · 后' + state)
  expect(remaining.evidence).toEqual(first!.evidence)
  expect(store.stories.pendingPage(id, 0)).toEqual([first])
  expect(show).toHaveBeenCalledTimes(2)
  expect(store.stories.markUpdateRead(remaining)).toBe(true)
  expect(listStoryProgress(store)[0]?.pendingCount).toBe(0)
})

it('新版公告撤回旧版只影响撤回对象，跨主题已知的修订不替代本主题的检查', async () => {
  const id = start()
  const original = official(1, 1)
  await run(2, original)
  const next = { ...official(2, 3), body: 'We withdrew v2.0.1.' }
  http.mockResolvedValue(json([next, original]))
  await runCollect({ store, fetchSource, clock: () => time(4) }, { ...COLLECT_DEFAULTS, now: time(4) })
  const [before] = listStoryProgress(store)
  expect(before?.coverageWarning).toContain('本主题尚未核实')
  expect(progressHeadline(before!, before!.pending[0]!)).toBe('Claude Code v2.0.1 正式发布 · 后已撤回')
  expect(store.stories.releaseUpdates(id)).toHaveLength(1)
  await run(5, next, original)
  const [after] = listStoryProgress(store)
  expect(after?.pendingCount).toBe(3)
  expect(after?.pending.map(update => progressHeadline(after, update))).toEqual([
    'Claude Code v2.0.2 正式发布', 'Claude Code v2.0.1 已被官方撤回', 'Claude Code v2.0.1 正式发布 · 后已撤回'
  ])
})

it('早期待看跨页仍能认出重建标签的撤回，当前历史缺失或截断时不宣称仍有效', async () => {
  const id = start()
  const releases = []
  for (let n = 1; n <= 6; n++) {
    releases.unshift(official(n, n))
    await run(n + 0.5, ...releases)
  }
  const recreated = { ...official(1, 1), id: 77, body: 'This release has been withdrawn.' }
  await run(8, recreated, ...releases.slice(0, 5))
  const [correction] = store.stories.pendingPage(id, 0)
  expect(correction?.kind).toBe('correction')
  store.stories.markUpdateRead(correction!)
  const story = store.stories.get(id)!
  const last = () => progressHeadline(story, pendingProgressPage(store, id, 5)[0]!)
  expect(last()).toBe('Claude Code v2.0.1 正式发布 · 后已撤回')
  const original = store.stories.releaseHistory('claude-code')[0]!
  const read = vi.spyOn(store.stories, 'releaseHistory').mockReturnValueOnce([]).mockReturnValueOnce(Array(2049).fill(original))
  expect(last()).toBe('Claude Code v2.0.1 正式发布 · 现状待核')
  expect(last()).toBe('Claude Code v2.0.1 正式发布 · 现状待核')
  expect(read).toHaveBeenCalledWith('claude-code', 2049)
})

it('版本现状按产品隔离，同一产品多条待看只读一次官方记录', async () => {
  const claude = start()
  const codex = start('codex-cli')
  for (const n of [1, 2]) {
    http.mockImplementation(async url => {
      const product = url.includes('anthropics') ? 'claude-code' : 'codex-cli'
      const first = official(1, 1, product)
      if (n === 1) return json([first])
      if (product === 'claude-code') first.body = 'This release has been withdrawn.'
      return json([official(2, 2, product), first])
    })
    await runDaily(store, { promptText: '', compose: null, refreshWatches: runStoriesAfterCollect }, { topicId: 'ai', now: time(n + 0.5) })
  }
  const read = vi.spyOn(store.stories, 'releaseHistory')
  const rows = listStoryProgress(store)
  const first = (id: string) => rows.find(row => row.id === id)!.pending.at(-1)!
  expect(first(claude)).toMatchObject({ targetId: '1', releaseChange: 'withdrawn' })
  expect(first(codex).targetId).toBe('1')
  expect(first(codex).releaseChange).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(2)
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
  expect(show.mock.calls[1]?.[0]).toContain('v2.0.3 正式发布')
  expect(show.mock.calls[1]?.[0]).toContain('v2.0.2 已被官方撤回')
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
  vi.spyOn(Date, 'now').mockReturnValue(time(3))
  setStoryStatus(store, id, 'paused')
  refreshStories(store, { topicId: 'ai', now: time(3), itemIds: [] })
  expect(store.stories.get(id)?.check).toBeUndefined()
  vi.mocked(Date.now).mockReturnValue(time(3) + 1)
  setStoryStatus(store, id, 'active')
  vi.mocked(Date.now).mockRestore()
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

it('投递抛错仍保留一条已产生的提醒，标为已看与重播不改写状态', async () => {
  const id = start()
  show.mockImplementationOnce(() => { throw Error('PRIVATE_FIXTURE') })
  await run(3, official(1, 2))
  const [progress] = store.stories.pendingPage(id, 0)
  expect(progress).toBeTruthy()
  store.stories.markUpdateRead(progress!)
  runStoriesAfterCollect(store, { topicId: 'ai', now: time(3), itemIds: [], sourceStats: [] })
  const events = store.checks.events(id)
  expect(events).toHaveLength(2)
  expect(events[1]?.check).toMatchObject({ pending: 0, reminded: true, delivery: 'failed' })
  expect(JSON.stringify(events)).not.toContain('PRIVATE_FIXTURE')
  await run(4, official(2, 4))
  expect(store.checks.events(id).at(-1)?.check?.delivery).toBe('system')
  expect(show).toHaveBeenCalledTimes(2)
})

it('跟踪已提交后简报失败，重启保留该批观察、提醒和待看，补查不会再提醒', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-committed-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'meerkat.db')
  store.close()
  store = createStore(file)
  const id = start()
  vi.spyOn(store.items, 'briefedIds').mockImplementationOnce(() => { throw Error('简报选材失败') })
  await expect(run(2, official(1, 1))).rejects.toThrow('简报选材失败')
  store.close()
  store = createStore(file)
  expect(store.checks.events(id).at(-1)?.check).toMatchObject({
    complete: true, verifiedAt: time(2), progress: 1, reminded: true, pending: 1, delivery: 'system'
  })
  expect(store.stories.releaseHistory('claude-code')).toHaveLength(1)
  await run(3, official(1, 1))
  expect(store.checks.events(id).at(-1)?.check).toMatchObject({ progress: 0, reminded: false })
  expect(store.stories.pendingPage(id, 0)).toHaveLength(1)
  expect(show).toHaveBeenCalledOnce()
})

it('覆盖 1/1 仍可能转正待核，来源移除后继续保留旧边界和当时材料', async () => {
  const id = start()
  const row = official(1, -3)
  await run(1, { ...row, prerelease: true })
  await run(3, row, official(2, 2))
  expect(store.stories.get(id)?.check).toMatchObject({ covered: 1, total: 1, outcome: 'insufficient' })
  const uncertain = store.checks.events(id).at(-1)?.check
  expect(uncertain).toMatchObject({ complete: false, verifiedAt: time(1), gap: expect.stringContaining('待核') })
  expect(uncertain?.references).toHaveLength(2)
  store.topics.setSources('ai', [])
  await expect(run(4)).rejects.toThrow('没有启用的信息源')
  expect(store.checks.events(id).at(-1)?.check).toMatchObject({
    complete: false, verifiedAt: time(1), gap: expect.stringContaining('移出主题'), references: []
  })
  expect(store.stories.releaseHistory('claude-code')).toHaveLength(3)
  expect(show).not.toHaveBeenCalled()
})

it('低版本的晚发补丁按发布时间提醒，写入投递状态失败不重复请求', async () => {
  const id = start()
  await run(3, official(11, 1), official(12, 2))
  expect(store.checks.events(id).at(-1)?.check?.references.map(r => r.tag)).toEqual(['v2.0.12', 'v2.0.11'])
  vi.spyOn(store.checks, 'reportDelivery').mockImplementationOnce(() => { throw Error('投递状态失败') })
  await run(5, official(10, 4))
  expect(store.stories.releaseUpdates(id).at(-1)?.targetId).toBe('10')
  const check = store.checks.events(id).at(-1)?.check
  expect(check?.reminded).toBe(true)
  expect(check?.delivery).toBeUndefined()
  expect(show).toHaveBeenCalledTimes(2)
  await run(6, official(10, 4))
  expect(show).toHaveBeenCalledTimes(2)
})

it.each(['unavailable', 'throws'])('没有可用投递渠道时保留已生成提醒和请求失败 · %s', async mode => {
  const id = start()
  supported.mockImplementationOnce(() => {
    if (mode === 'throws') throw Error('系统接口不可用')
    return false
  })
  await run(3, official(1, 2))
  expect(store.checks.events(id).at(-1)?.check).toMatchObject({ progress: 1, reminded: true, delivery: 'failed' })
  expect(show).not.toHaveBeenCalled()
})

it('系统晚报显示失败仅更正原批次的渠道状态，不触发第二次通知或影响下一批', async () => {
  const id = start()
  await run(3, official(1, 2))
  await run(5, official(2, 4))
  expect(failures).toHaveLength(2)
  const channels = () => store.checks.events(id).flatMap(e => e.check ? [e.check.delivery] : [])
  expect(channels()).toEqual(['system', 'system'])
  failures[0]!()
  failures[0]!()
  expect(channels()).toEqual(['failed', 'system'])
  expect(store.checks.events(id).filter(e => e.check?.reminded)).toHaveLength(2)
  expect(show).toHaveBeenCalledTimes(2)
})
