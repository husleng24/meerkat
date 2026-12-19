import { expect, it, vi } from 'vitest'
import { parseFeed } from '../src/adapters/sources/rss'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { citedItemIds, extractUrls, filterAlreadyBriefed } from '../src/app/brief-selection'
import { buildEntityEventClusters } from '../src/app/entity-events'
import { entityEvents } from '../src/app/event-identity'
import { bootstrapEntities } from '../src/app/entities'
import { mergeDuplicates } from '../src/app/event-timeline'
import { COLLECT_DEFAULTS, runCollect } from '../src/app/run-collect'
import type { RawItem, Source } from '../src/core/domain/types'
import { compareBriefs } from '../src/core/pipeline/compare'
import { buildCandidates } from '../src/core/pipeline/run'
import { canonicalUrl } from '../src/core/pipeline/text'
import { collectReusableItems } from '../src/main/daily'

vi.mock('electron', () => ({}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))

const source: Source = {
  id: 'notes', name: '更新日志', tier: 1, bucketHint: 'product', kind: 'rss',
  url: 'https://example.org/feed', enabled: true, failStreak: 0
}
const now = Date.UTC(2026, 11, 19)
const options = { ...COLLECT_DEFAULTS, now }
const platform = 'https://platform.claude.com/docs/en/release-notes/overview'
const title = 'Claude Platform release notes — December 18, 2026'
const releases = ['tool-images', 'admin-api'].map(key => ({
  title, summary: key, url: platform + '#' + key, publishedAt: now - 1000
}))

function candidates(items: RawItem[]) {
  return buildCandidates([{ source, items }], options)
}

function collect(store: ReturnType<typeof createMemoryStore>, items: RawItem[], time: number, sourceId = source.id) {
  return runCollect({
    store, clock: () => time, fetchSource: async () => ({ ok: true, items, ms: 1 })
  }, { ...options, now: time, sourceIds: [sourceId] })
}

it.each([
  ['https://openai.com/products/release-notes', 'CL-20261217-CHAT-680', 'CL-20261217-CHAT-681'],
  ['https://developers.openai.com/codex/changelog', 'github-release-123', 'codex-2026-12-14-chat'],
  [platform, 'mcp-tool-images-beta', 'p-384-tls-certificates']
])('同页同标题的不同发布项可独立引用和跨期比较 · %s', (page, first, second) => {
  const urls = [page + '#' + first, page + '#' + second]
  const xml = [page + '/?utm_source=x#' + first, ...urls].map(url =>
    `<item><title>${title}</title><link>${url}</link></item>`).join('')
  const raw = parseFeed(`<rss><channel>${xml}</channel></rss>`)
  const { observations, items } = candidates(raw)
  expect(observations.map(row => row.url)).toEqual([urls[0], ...urls])
  expect(items.map(row => row.url)).toEqual(urls)
  expect(new Set(items.map(row => row.id)).size).toBe(2)
  const cited = new Set(extractUrls(`[原文](${urls[1]})`))
  expect(citedItemIds(cited, items)).toEqual([items[1]!.id])
  const entry = (url: string) => ({ key: url, title, urls: [url], section: '产品' })
  const compared = compareBriefs([entry(urls[1]!)], [entry(urls[0]!)])
  expect(compared.added).toHaveLength(1)
  expect(compared.carried).toEqual([])
  const withContext = (url: string) => ({ ...entry(url), urls: [url, 'https://example.org/background'] })
  expect(compareBriefs([withContext(urls[1]!)], [withContext(urls[0]!)]).carried).toEqual([])
  expect(compareBriefs([entry(urls[0]!)], [entry(raw[0]!.url)]).carried).toHaveLength(1)
})

it('普通文章、页面导航和订阅地址仍忽略片段', () => {
  const url = 'https://example.org/article'
  expect(candidates([url + '#one', url + '#two'].map(url => ({ url, title }))).items).toHaveLength(1)
  expect(candidates(['#top', '#comments', '#:~:text=private', ''].map(suffix => ({
    url: platform + suffix, title
  }))).items.map(i => i.url)).toEqual([platform])
  expect(canonicalUrl(platform + '#one')).toBe(platform)
})

it('同一预发布系列的不同标签、不同仓库的相同版本均为独立发布项', () => {
  const items = ['one/releases/tag/v1.0.0-alpha.3', 'one/releases/tag/v1.0.0-alpha.4', 'two/releases/tag/v1.0.0-alpha.4']
    .map(path => ({ url: 'https://github.com/example/' + path, title: 'Example Agents SDK ' + path.split('/').at(-1) }))
  expect(candidates(items).items).toHaveLength(3)
})

it('独立日志页和版本标签在公司事件中可见，不把技术用语误识别为监管或融资', () => {
  const store = createMemoryStore()
  try {
    store.sources.upsert(source)
    bootstrapEntities(store)
    const entries = [
      { url: 'https://claude.com/changelog/sheets', title: 'Claude Sheets is now generally available' },
      { url: 'https://claude.com/changelog/slides', title: 'Claude Slides is now generally available' },
      { url: platform + '#fine-tune', title: 'Self-serve fine-tuning', summary: 'Fixed an issue' },
      { url: 'https://github.com/anthropics/claude-code/releases/tag/v2.0', title: 'v2.0', summary: 'New evaluation tools' }
    ]
    const { items, observations } = candidates(entries)
    expect(items).toHaveLength(4)
    store.items.recordCollection(observations, items, now)
    const events = entityEvents(store, 'anthropic')
    expect(events.map(c => c.event)).toEqual(Array(4).fill('product'))
  } finally {
    store.close()
  }
})

it('事件聚类和时间线保留不同发布项，重复链接不重复展示', () => {
  const { observations } = candidates(releases)
  const rows = [...observations, { ...observations[0]!, id: 'copy' }]
  expect(mergeDuplicates(rows).map(group => group.ids.length)).toEqual([2, 1])
  const timeline = rows.map(row => ({ ...row, at: now, sourceName: source.name, event: 'product' as const }))
  const clusters = buildEntityEventClusters('anthropic', timeline)
  expect(clusters.map(c => c.items.length)).toEqual([2, 1])
  expect(new Set(clusters.map(c => c.key)).size).toBe(2)
  const reversed = buildEntityEventClusters('anthropic', [timeline[1]!, timeline[0]!])
  expect(reversed.map(c => c.key)).toEqual(clusters.map(c => c.key).reverse())
})

it('重抓时仅将旧页代表稿的已推送状态交给唯一对应项，保留其他记录的首次观察时间', async () => {
  const store = createMemoryStore()
  try {
    store.sources.upsert(source)
    store.topics.setSources('ai', [source.id])
    const before = now - 500
    const old = candidates(releases.map(row => ({ ...row, url: platform }))).observations
      .map(item => ({ ...item, fetchedAt: before }))
    const oldId = old[0]!.id
    store.items.recordCollection(old, [old[0]!], before)
    store.items.markBriefed([oldId], before, 'ai')
    for (const time of [now, now + 1]) {
      const result = await collect(store, [...releases].reverse(), time)
      expect(result.items.find(i => i.url === releases[0]!.url)?.id).toBe(oldId)
      expect(store.items.count()).toBe(2)
      const fresh = filterAlreadyBriefed(result.items, store.items.briefedIds(before, 'ai'))
      expect(fresh.items.map(item => item.url)).toEqual([releases[1]!.url])
      expect(store.items.trackingCandidates(result.itemIds).map(i => i.changedAt)).toEqual([before, before])
      expect(collectReusableItems(store, 'ai', time).items).toHaveLength(2)
    }
    const revised = await collect(store, [{ ...releases[0]!, summary: 'revised' }], now + 2)
    expect(revised.itemIds).toEqual([oldId])
    expect(store.items.trackingCandidates([oldId])[0]?.changedAt).toBe(now + 2)
    expect(store.items.count()).toBe(2)
    const bare = await collect(store, [{ ...releases[1]!, url: platform }], now + 3)
    expect(bare.itemIds).not.toContain(oldId)
    expect(store.items.get(oldId)?.url).toBe(releases[0]!.url)
    const replay = await collect(store, [...releases].reverse(), now + 4)
    expect(replay.items.find(i => i.url === releases[0]!.url)?.id).toBe(oldId)
  } finally {
    store.close()
  }
})

it('同名同文且日期一致的多个条目不能认领旧判断，后续缺项也不改变已分配的身份', async () => {
  const store = createMemoryStore()
  try {
    store.sources.upsert(source)
    const original = candidates([{ ...releases[0]!, url: platform }]).items[0]!
    store.items.upsertMany([original])
    const rows = releases.map(row => ({ ...row, summary: original.summary }))
    const first = await collect(store, rows, now + 1)
    expect(first.itemIds).not.toContain(original.id)
    expect((await collect(store, rows.slice(0, 1), now + 2)).itemIds).toEqual([first.items[0]!.id])
    expect(store.items.get(original.id)?.url).toBe(platform)
  } finally {
    store.close()
  }
})

it('分批重抓不丢旧变体，修订后恢复原文仍是新变化', async () => {
  const store = createMemoryStore()
  try {
    store.sources.upsert(source)
    const old = candidates(releases.map(row => ({ ...row, url: platform }))).observations
    store.items.recordCollection(old, [old[0]!], now)
    const [first, second] = releases
    const timeOf = async (row: RawItem, time: number) => {
      const result = await collect(store, [row], time)
      return store.items.trackingCandidates(result.itemIds, [source.id], time)[0]?.changedAt
    }
    expect(await timeOf(first!, now + 1)).toBe(now)
    expect(await timeOf(second!, now + 2)).toBe(now)
    expect(await timeOf({ ...second!, summary: 'revised' }, now + 3)).toBe(now + 3)
    expect(await timeOf(second!, now + 4)).toBe(now + 4)
  } finally {
    store.close()
  }
})

it('主来源和副本分批补入不同锚点时不能共用同一份已推送状态', async () => {
  const store = createMemoryStore()
  try {
    const copy = { ...source, id: 'mirror', name: '转订' }
    store.sources.upsertMany([source, copy])
    const [a, b] = candidates(releases.map(row => ({ ...row, url: platform }))).observations
    store.items.recordCollection([a!, { ...b!, sourceId: copy.id }], [a!], now)
    store.items.markBriefed([a!.id], now, 'ai')
    const first = await collect(store, [releases[1]!], now + 1, copy.id)
    const second = await collect(store, [releases[0]!], now + 2)
    expect(first.itemIds).not.toContain(a!.id)
    expect(first.itemIds).not.toEqual(second.itemIds)
    expect(filterAlreadyBriefed(first.items, store.items.briefedIds(now, 'ai')).dropped).toBe(0)
  } finally {
    store.close()
  }
})
