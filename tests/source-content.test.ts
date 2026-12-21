import { afterEach, expect, it, vi } from 'vitest'
import { httpGet, httpGetJson } from '../src/adapters/http/client'
import { fetchSource } from '../src/adapters/sources'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { COLLECT_DEFAULTS, probeSource, runCollect } from '../src/app/run-collect'
import { applyImport, buildPack, parsePack } from '../src/app/source-pack'
import type { Source } from '../src/core/domain/types'

vi.mock('../src/adapters/http/client', () => ({ httpGet: vi.fn(), httpGetJson: vi.fn() }))

const source: Source = {
  id: 'news', name: '新闻', url: 'https://example.org/rss', kind: 'rss',
  enabled: true, tier: 1, bucketHint: 'product', failStreak: 0, createdAt: 1
}
const now = Date.parse('2026-12-18T12:00:00Z')
const ctx = { now, windowHours: 48 }
const empty = '<rss><channel><title>新闻</title></channel></rss>'
const old = '<rss><channel><item><title>旧文章</title><link>https://example.org/1</link>' +
  '<pubDate>2026-01-01</pubDate></item></channel></rss>'
function respond(body: string) {
  vi.mocked(httpGet).mockResolvedValue({ status: 200, body, contentType: 'text/plain' })
}

afterEach(() => vi.resetAllMocks())

it('旧内容超出窗口仍证明列表可解析，采集与测试共享空结果判定，恢复后清除告警', async () => {
  const store = createMemoryStore()
  try {
    store.sources.upsert(source)
    let time = now
    const deps = { store, fetchSource, clock: () => time }
    const progress: boolean[] = []
    const collect = () => runCollect(deps, { ...COLLECT_DEFAULTS, now: time, onProgress: p => progress.push(p.ok) })
    respond(old)
    expect(await collect()).toMatchObject({ sourceStats: [{ n: 1 }], nFiltered: 1, nOk: 1, nKept: 0 })
    expect(store.sources.get(source.id)).toMatchObject({ lastContentAt: now, avgItems: 1 })
    respond(empty)
    time++
    expect((await collect()).sourceStats).toMatchObject([{ ok: true, n: 0, note: '' }])
    expect((await probeSource(deps, source, ++time)).ok).toBe(true)
    time++
    const warning = await collect()
    expect(warning).toMatchObject({ nOk: 0, sourceStats: [{ ok: false, n: 0, note: expect.stringContaining('连续 3 次') }] })
    expect(progress).toEqual([true, true, false])
    expect(store.sources.get(source.id)).toMatchObject({
      lastContentAt: now, lastOkAt: now + 2, emptyStreak: 3, failStreak: 1, lastError: warning.sourceStats[0]!.note
    })
    expect(store.runs.recent(1)[0]?.errorsJson).toContain('连续 3 次')
    expect(await probeSource(deps, source, ++time)).toMatchObject({ ok: false, error: expect.stringContaining('连续 4 次') })
    vi.mocked(httpGet).mockRejectedValueOnce(new Error('HTTP 503'))
    expect(await probeSource(deps, source, ++time)).toMatchObject({ ok: false, error: 'HTTP 503' })
    expect(store.sources.get(source.id)).toMatchObject({ lastContentAt: now, failStreak: 3 })
    respond(old)
    time++
    expect((await collect()).nOk).toBe(1)
    expect(store.sources.get(source.id)).toMatchObject({ lastContentAt: time, emptyStreak: 0, failStreak: 0 })
    expect(store.sources.get(source.id)?.lastError).toBeUndefined()
  } finally {
    store.close()
  }
})

it('未确认有内容的旧订阅不凭平均值告警，来源包不能重写本机观测', async () => {
  const store = createMemoryStore()
  try {
    store.sources.upsert({ ...source, lastOkAt: now - 1, avgItems: 5 })
    respond('<feed xmlns="http://www.w3.org/2005/Atom"/>')
    for (let i = 0; i < 4; i++) expect((await probeSource({ store, fetchSource }, source, now + i)).ok).toBe(true)
    expect(store.sources.get(source.id)?.lastContentAt).toBeUndefined()
    const pack = buildPack(store, { kind: 'all' })
    expect(pack.sources[0]).not.toHaveProperty('emptyStreak')
    applyImport(store, parsePack({ ...pack, sources: [{ ...pack.sources[0], lastContentAt: now, emptyStreak: 0 }] }))
    expect(store.sources.get(source.id)?.lastContentAt).toBeUndefined()
    expect(store.sources.get(source.id)?.emptyStreak).toBe(4)
  } finally {
    store.close()
  }
})

it('Anthropic 按条目提取时间、站内链接、标题与摘要，跳过栏目、重复和损坏的卡片', async () => {
  respond(`
    <article><time>Dec 16, 2026</time><a href="/news/c"><img alt="封面"/></a></article>
    <li><time>Dec 17, 2026</time><a href="/news/announcements">Announcements</a>
      <a tabindex="-1" href="/news/a"><h3>New &amp; <em>improved</em></h3></a>
      <a href="/news/a"><p>Updates &amp; examples</p></a></li>
    <article><time class="date">Dec 18, 2026</time></header>
      <a href="/research/example"><h2 class="title">Research</h2><p>Summary</p></a></article>
    <article><time>Dec 19, 2026</time><a href="/news/a"><h3>Dubious</h3></a></article>
    <article><time>Dec 20, 2026</time><a href="//example.org"><h3>External</h3></a></article>`)
  const result = await fetchSource({ ...source, kind: 'anthropic' }, ctx)
  expect(result).toMatchObject({ ok: true, items: [
    { title: 'New & improved', summary: 'Updates & examples', url: 'https://www.anthropic.com/news/a', publishedAt: Date.parse('Dec 17, 2026') },
    { title: 'Research', summary: 'Summary', url: 'https://www.anthropic.com/research/example', publishedAt: Date.parse('Dec 18, 2026') }
  ] })
})

it.each(['rss', 'arxiv', 'html', 'hfpapers', 'youtube', 'github-trending'] as const)(
  '%s 连接成功但返回替代页面时不能报成功', async kind => {
    respond('<html><title>Please wait</title></html>')
    expect(await fetchSource({ ...source, kind, channelId: 'abc' }, ctx))
      .toMatchObject({ ok: false, error: expect.stringContaining('已连接') })
  }
)

it.each(['<rss><channel><item><title>无地址</title></item></channel></rss>', '<rss><channel>'])(
  '缺少有效条目或响应截断的订阅不能冒充空列表', async body => {
    respond(body)
    expect(await fetchSource(source, ctx)).toMatchObject({ ok: false, error: expect.stringContaining('已连接') })
  }
)

it('筛选前有内容与不存在列表字段可区分，搜索窗口没有匹配时无需告警', async () => {
  const hn = { ...source, kind: 'hn' as const, lastContentAt: now - 1 }
  vi.mocked(httpGetJson).mockResolvedValueOnce({}).mockResolvedValueOnce({ hits: [{ title: 'Travel', objectID: '1' }] })
  expect(await fetchSource(hn, ctx)).toMatchObject({ ok: false, error: expect.stringContaining('已连接') })
  expect(await fetchSource(hn, ctx)).toMatchObject({ ok: true, items: [], parsedCount: 1 })
  const store = createMemoryStore()
  try {
    store.sources.upsert(hn)
    vi.mocked(httpGetJson).mockResolvedValue({ hits: [] })
    for (let i = 0; i < 4; i++) expect((await probeSource({ store, fetchSource }, hn, now + i)).ok).toBe(true)
  } finally {
    store.close()
  }
})

it('连续采集被时间或关键词排除的条目仍能确认有内容', async () => {
  const store = createMemoryStore()
  try {
    const gh = { ...source, id: 'gh', kind: 'github-trending' as const }
    const yt = { ...source, id: 'yt', kind: 'youtube' as const, channelId: 'abc' }
    store.sources.upsertMany([source, gh, yt])
    const video = {
      contentId: 'video',
      metadata: { lockupMetadataViewModel: {
        title: { content: 'Travel' },
        metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: '6h ago' } }] }] } }
      } }
    }
    vi.mocked(httpGet).mockImplementation(async url => {
      let body = old
      if (url.includes('github.com')) body = '<article class="Box-row"><h2><a href="/org/photography">Photos</a></h2></article>'
      if (url.includes('youtube.com')) body = `<script>var ytInitialData = ${JSON.stringify({ lockupViewModel: video })};</script>`
      return { status: 200, body, contentType: 'text/plain' }
    })
    for (let i = 0; i < 4; i++) {
      const time = now + i
      const result = await runCollect({ store, fetchSource, clock: () => time }, { ...COLLECT_DEFAULTS, now: time })
      expect(result).toMatchObject({ nOk: 3, nKept: 0, nFiltered: 1 })
      for (const s of store.sources.list()) {
        expect(s).toMatchObject({ emptyStreak: 0, lastContentAt: time, avgItems: 1 })
      }
    }
  } finally {
    store.close()
  }
})

it.each([true, false])('整批提交前的探测结果（通过 %s）不会被旧响应覆盖，采集仍保留有效证据', async passed => {
  const store = createMemoryStore()
  try {
    store.sources.upsertMany([source, { ...source, id: 'second' }])
    let time = now
    if (passed) respond(old)
    else vi.mocked(httpGet).mockRejectedValueOnce(new Error('HTTP 503'))
    const result = await runCollect({
      store, clock: () => time, fetchSource: async s => {
        if (s.id === source.id) return { ok: true, items: [{ title: '有效记录', url: 'https://example.org/new' }], ms: 1 }
        time++
        await probeSource({ store, fetchSource, clock: () => time }, source, time)
        return { ok: true, items: [], ms: 1 }
      }
    }, { ...COLLECT_DEFAULTS, now, concurrency: 1 })
    expect(result).toMatchObject({ nOk: 2, nKept: 1 })
    expect(store.sources.get(source.id)).toMatchObject(passed
      ? { lastContentAt: now + 1, lastOkAt: now + 1 }
      : { failStreak: 1, lastError: 'HTTP 503' })
  } finally {
    store.close()
  }
})
