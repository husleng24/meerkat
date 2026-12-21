import { afterEach, expect, it, vi } from 'vitest'
import { httpGet } from '../src/adapters/http/client'
import { fetchSource } from '../src/adapters/sources'
import { PRODUCTS, type ProductId } from '../src/core/domain/product'
import type { Source } from '../src/core/domain/types'
import type { FetchContext } from '../src/core/ports/fetcher'

vi.mock('../src/adapters/http/client', () => ({ httpGet: vi.fn() }))
const get = vi.mocked(httpGet)
afterEach(() => { get.mockReset() })

const now = Date.parse('2026-12-21T12:00:00Z')
const day = 86_400_000
const ctx: FetchContext = { now, windowHours: 48 }
const claude = 'claude-code'
const codex = 'codex-cli'

function feed(product: ProductId): Source {
  return { id: 'imported', name: '本地源', url: 'https://github.com/' + PRODUCTS[product].repo + '/releases.atom',
    kind: 'atom', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 }
}

function release(id: number, product: ProductId = claude, tag = 'v2.1.' + id) {
  return { id, tag_name: tag, name: tag, draft: false, prerelease: false,
    html_url: 'https://github.com/' + PRODUCTS[product].repo + '/releases/tag/' + tag,
    published_at: new Date(now - id * 3600_000).toISOString(), updated_at: new Date(now).toISOString(),
    body: 'Official notes' }
}

function json(value: unknown, more = false) {
  return { status: 200, body: JSON.stringify(value), contentType: 'application/json',
    ...(more && { link: '<https://api.github.com/repositories/1/releases?page=2>; rel="next"' }) }
}

async function scan(productId: ProductId = claude, options: Partial<NonNullable<FetchContext['releaseScan']>> = {}) {
  const response = await fetchSource(feed(productId), {
    ...ctx, releaseScan: { productId, since: now - 10 * day, revisit: [], ...options }
  })
  if (!response.ok || !response.releaseScan) throw new Error(response.ok ? '没有发布记录' : response.error)
  return { ...response.releaseScan, items: response.items }
}

it('只有正在跟踪的官方订阅走发布接口，普通订阅与预览探测仍使用原 URL', async () => {
  get.mockResolvedValue({ status: 200, contentType: 'text/xml', body: '<feed></feed>' })
  const source = feed(claude)
  const other = { ...source, url: 'https://example.org/releases.atom' }
  const request = { ...ctx, releaseScan: { productId: claude as ProductId, since: now, revisit: [] } }
  await fetchSource(source, ctx)
  await fetchSource(other, request)
  await fetchSource(feed(codex), request)
  expect(get.mock.calls.map(([url]) => url)).toEqual([source.url, other.url, feed(codex).url])
})

it('一次请求同时支持简报与跟踪，保留原文和官方阶段，旧版仅进入补查，草稿不入库', async () => {
  const summary = 'Text '.repeat(200) + 'This release has been withdrawn.'
  get.mockResolvedValueOnce(json([
    { ...release(1), name: null, body: summary },
    { ...release(2), prerelease: true },
    { ...release(3), draft: true },
    release(78)
  ]))
  const { items, records, warning } = await scan()
  expect(get).toHaveBeenCalledTimes(1)
  expect(get.mock.calls[0]![0]).toMatch(/^https:\/\/api\.github\.com\/repos\/anthropics\/claude-code\/releases\?/)
  expect(items.map(i => i.title)).toEqual(['v2.1.1', 'v2.1.2'])
  expect(records).toMatchObject([
    { releaseId: '1', tag: 'v2.1.1', phase: 'stable', publishedAt: now - 3600_000, revisedAt: now, summary },
    { releaseId: '2', phase: 'prerelease' }, { releaseId: '78', phase: 'stable' }
  ])
  expect(warning).toBeUndefined()
})

it('Codex CLI 使用仓库标签和正式标记，忽略同仓库其他工具', async () => {
  get.mockResolvedValueOnce(json([
    { ...release(1, codex, 'rust-v0.180.0-alpha.15'), name: '0.180.0-alpha.15', prerelease: true },
    release(2, codex, 'rust-v0.179.0'), release(3, codex, 'sdk-v0.1.0')
  ]))
  const { records, items } = await scan(codex)
  expect(records).toMatchObject([{ tag: 'rust-v0.180.0-alpha.15', phase: 'prerelease' },
    { tag: 'rust-v0.179.0', phase: 'stable' }])
  expect(items).toHaveLength(3)
})

it('一页有无效阶段、跨仓库 URL 或错误时间时，不能伪造正式发布，保留有效邻项', async () => {
  get.mockResolvedValueOnce(json([
    { ...release(1), prerelease: null },
    { ...release(2), html_url: release(2, codex).html_url },
    { ...release(3), published_at: 'not a date', updated_at: null },
    release(4)
  ]))
  const { records, warning } = await scan()
  expect(records.map(r => r.releaseId)).toEqual(['3', '4'])
  expect(records[0]?.publishedAt).toBeUndefined()
  expect(warning).toBeTruthy()
})

it('后页失败时可见前页证据，下次先查页首并补齐缺页', async () => {
  get.mockResolvedValueOnce(json([release(1)], true)).mockRejectedValueOnce(new Error('HTTP 503'))
  const partial = await scan()
  expect(partial.records.map(r => r.releaseId)).toEqual(['1'])
  expect(partial.warning).toContain('503')
  get.mockResolvedValueOnce(json([release(1)], true)).mockResolvedValueOnce(json([release(2)]))
  const again = await scan(claude, { cursor: partial.cursor })
  expect(again.records.map(r => r.releaseId)).toEqual(['1', '2'])
  expect(again.warning).toBeUndefined()
  expect(get.mock.calls.map(([url]) => new URL(url).searchParams.get('page'))).toEqual(['1', '2', '1', '2'])
})

it('大量历史回查持续失败时限制未决记录数，恢复后仍可继续轮转', async () => {
  const revisit = Array.from({ length: 20 }, (_, i) => String(i + 1))
  let unavailable = true
  const tried = new Set<string>()
  get.mockImplementation(async url => {
    const endpoint = new URL(url).pathname.split('/').at(-1)!
    if (endpoint === 'releases') return json([release(100)])
    tried.add(endpoint)
    if (unavailable) throw new Error('HTTP 503')
    return json(release(Number(endpoint)))
  })
  let cursor: string | undefined
  for (let n = 0; n < 8; n++) {
    const result = await scan(claude, { revisit, cursor })
    expect(result.warning).toBeUndefined()
    expect(result.historyWarning).toBeTruthy()
    cursor = result.cursor
  }
  expect(tried.size).toBe(8)
  unavailable = false
  for (let n = 0; n < 10; n++) {
    const result = await scan(claude, { revisit, cursor })
    if (n < 3) expect(result.historyWarning).toBeTruthy()
    else expect(result.historyWarning).toBeUndefined()
    cursor = result.cursor
  }
  expect(tried.size).toBe(revisit.length)
})

it('未复查的旧发布跨轮保留缺口，跳过该条的成功轮次不能清除，确认后才恢复', async () => {
  const revisit = ['1', '2', '3', '4']
  let unavailable = true
  get.mockImplementation(async url => {
    const endpoint = new URL(url).pathname.split('/').at(-1)!
    if (endpoint === 'releases') return json([release(100)])
    if (unavailable && endpoint === '1') throw new Error('HTTP 503')
    return json(release(Number(endpoint)))
  })
  const failed = await scan(claude, { revisit })
  expect(failed.warning).toBeUndefined()
  expect(failed.historyWarning).toContain('503')
  const skipped = await scan(claude, { revisit, cursor: failed.cursor })
  expect(skipped.records.map(row => row.releaseId)).toEqual(['100', '3', '4'])
  expect(skipped.historyWarning).toBeTruthy()
  expect(skipped.warning).toBeUndefined()
  unavailable = false
  const recovered = await scan(claude, { revisit, cursor: skipped.cursor })
  expect(recovered.records.map(row => row.releaseId)).toContain('1')
  expect(recovered.historyWarning).toBeUndefined()
})

it.each(['退出复查集合', '列表中已核实'])('历史缺口对应的发布%s后无需再单独复查', async mode => {
  get.mockResolvedValueOnce(json([release(1)])).mockRejectedValueOnce(new Error('HTTP 404'))
  const failed = await scan(claude, { revisit: ['2'] })
  expect(failed.historyWarning).toBeTruthy()
  expect(failed.cursor).toBeTruthy()
  get.mockResolvedValueOnce(json([release(mode === '退出复查集合' ? 1 : 2)]))
  const cleared = await scan(claude, {
    cursor: failed.cursor, revisit: mode === '退出复查集合' ? [] : ['2']
  })
  expect(cleared.historyWarning).toBeUndefined()
  expect(cleared.cursor).toBeUndefined()
  expect(get).toHaveBeenCalledTimes(3)
})

it('单条旧记录不截断补查，翻到整页早于边界后才停止，分页链接不能改变请求仓库', async () => {
  const old = Array.from({ length: 10 }, (_, n) => release(n + 250))
  get.mockResolvedValueOnce({ ...json([release(1), release(245)]), link: '<https://example.org/page>; rel="next"' })
    .mockResolvedValueOnce(json([release(75)], true))
    .mockResolvedValueOnce(json(old, true))
  const { records, warning, items } = await scan(claude, { cursor: 'unknown format' })
  expect(records.some(row => row.releaseId === '75')).toBe(true)
  expect(items.map(row => row.title)).toEqual(['v2.1.1'])
  expect(warning).toBeUndefined()
  expect(get).toHaveBeenCalledTimes(3)
  for (const [url, options] of get.mock.calls) {
    expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\/anthropics\/claude-code\/releases\?/)
    expect(options?.redirect).toBe('error')
  }
})

it('上次最后一页移位且失去重叠时，先从头补足中间的缺口', async () => {
  const data = Array.from({ length: 73 }, (_, n) => release(n + 1))
  get.mockImplementation(async url => {
    const page = Number(new URL(url).searchParams.get('page'))
    return json(data.slice((page - 1) * 10, page * 10), page * 10 < data.length)
  })
  const partial = await scan()
  data.splice(10, 0, ...Array.from({ length: 12 }, (_, i) => release(150 + i)))
  const followup = await scan(claude, { cursor: partial.cursor })
  expect(followup.records.filter(r => Number(r.releaseId) >= 150)).toHaveLength(12)
  expect(followup.warning).toBeTruthy()
})

it.each([1, 14])('有界分页在插入 %i 条新发布后能从首页继续且不漏项', async (inserted) => {
  const rows = Array.from({ length: 76 }, (_, i) => release(i + 1))
  const pages: number[] = []
  get.mockImplementation(async url => {
    const params = new URL(url).searchParams
    const size = Number(params.get('per_page'))
    const page = Number(params.get('page'))
    pages.push(page)
    return json(rows.slice((page - 1) * size, page * size), page * size < rows.length)
  })
  let result = await scan()
  expect(result.warning).toBeTruthy()
  expect(result.cursor).toBeTruthy()
  expect(pages.length).toBeLessThanOrEqual(4)
  const seen = new Set(result.records.map(r => r.releaseId))
  rows.unshift(...Array.from({ length: inserted }, (_, i) => release(101 + i)))
  for (let attempt = 0; attempt < 6 && result.warning; attempt++) {
    pages.length = 0
    result = await scan(claude, { cursor: result.cursor })
    expect(pages[0]).toBe(1)
    expect(pages.length).toBeLessThanOrEqual(4)
    for (const row of result.records) seen.add(row.releaseId)
  }
  expect(result.warning).toBeUndefined()
  expect(result.cursor).toBeUndefined()
  expect(seen).toEqual(new Set(rows.map(r => String(r.id))))
})

it('跨页重复的旧修订不能覆盖更正，时间相同保留先核实的记录', async () => {
  const latest = { ...release(2), body: 'This release has been withdrawn.' }
  get.mockResolvedValueOnce(json([release(1), latest], true))
    .mockResolvedValueOnce(json([{ ...release(2), updated_at: release(2).published_at }, release(3)], true))
    .mockResolvedValueOnce(json([release(2), release(4)]))
  const { records, items } = await scan()
  expect(records.filter(r => r.releaseId === '2')).toMatchObject([{ summary: latest.body }])
  expect(items.find(i => i.title === latest.name)?.summary).toBe(latest.body)
})

it('已知旧版和预发布轮流复查，列表外的状态变化不受简报窗口限制', async () => {
  const revisit = ['1', '110', '111', '112', '113']
  get.mockImplementation(async url => {
    const endpoint = new URL(url).pathname.split('/').at(-1)!
    if (endpoint === 'releases') return json([release(1)])
    return json({ ...release(Number(endpoint)), body: 'Corrected', prerelease: endpoint === '112' })
  })
  const first = await scan(claude, { revisit })
  const next = await scan(claude, { revisit, cursor: first.cursor })
  expect(first.items).toHaveLength(1)
  expect(first.records.map(r => r.releaseId)).toEqual(['1', '110', '111'])
  expect(next.records.map(r => r.releaseId)).toEqual(['1', '112', '113'])
  expect(next.records[1]?.phase).toBe('prerelease')
  expect(first.warning ?? next.warning).toBeUndefined()
  expect(get).toHaveBeenCalledTimes(6)
})

it('历史页缺失或错配要单独提示，不能据此撤回发布或阻止最新一版的选择', async () => {
  get.mockResolvedValueOnce(json([release(1)])).mockRejectedValueOnce(new Error('HTTP 404'))
    .mockResolvedValueOnce(json(release(5)))
  const result = await scan(claude, { revisit: ['2', '3'] })
  expect(result.records.map(r => r.releaseId)).toEqual(['1'])
  expect(result.historyWarning).toBeTruthy()
  expect(result.warning).toBeUndefined()
})

it('首页失败不把空结果当成完整检查，取消不发布部分成功', async () => {
  const request = { ...ctx, releaseScan: { productId: claude as ProductId, since: now, revisit: [] } }
  get.mockRejectedValueOnce(new Error('HTTP 403'))
  await expect(fetchSource(feed(claude), request)).resolves.toMatchObject({ ok: false, error: 'HTTP 403' })
  const controller = new AbortController()
  get.mockResolvedValueOnce(json([release(1)], true)).mockImplementationOnce(async () => {
    controller.abort()
    return json([release(2)])
  })
  await expect(fetchSource(feed(claude), { ...request, signal: controller.signal })).resolves.toMatchObject({ ok: false })
  expect(get).toHaveBeenCalledTimes(3)
})
