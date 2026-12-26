import { expect, it, vi } from 'vitest'
import { checkedAt, recheckCases, startedAt } from '../scripts/evaluate-rechecks'
import { httpGet } from '../src/adapters/http/client'
import { fetchSource } from '../src/adapters/sources'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { recheckEvidence } from '../src/app/product-recheck'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { COLLECT_DEFAULTS, runCollect } from '../src/app/run-collect'
import { refreshStories } from '../src/app/story-tracking'
import { PRODUCTS, type ReleaseRecord } from '../src/core/domain/product'
import { defaultPreference } from '../src/core/domain/recheck'

vi.mock('../src/adapters/http/client', () => ({ httpGet: vi.fn() }))

function githubRelease(row: ReleaseRecord) {
  return {
    id: Number(row.releaseId), tag_name: row.tag, html_url: row.url, name: row.title, body: row.summary,
    prerelease: row.phase === 'prerelease', draft: false,
    published_at: row.publishedAt === undefined ? null : new Date(row.publishedAt).toISOString(),
    updated_at: row.revisedAt === undefined ? null : new Date(row.revisedAt).toISOString()
  }
}

async function replay(sample: (typeof recheckCases)[number]) {
  const { label, product = 'claude-code', records, missing } = sample
  const store = createMemoryStore()
  try {
    const target = { topicId: 'ai', productId: product }
    const { token } = previewProduct(store, target, startedAt)
    const started = startProduct(store, { ...target, token }, startedAt)
    if (!started.ok) throw new Error(started.error)
    const id = started.storyId
    store.rechecks.configure(id, {
      ...defaultPreference, condition: sample.condition ?? 'mcp-skills', version: sample.version ?? '',
      environment: sample.environment ?? '', requirement: sample.requirement ?? ''
    })

    const page = 'https://api.github.com/repos/' + PRODUCTS[product].repo + '/releases?per_page=10&page='
    const collect = async (now: number) => {
      // Preserve the valid first page. The adapter itself must discover the gap.
      const get = vi.mocked(httpGet).mockReset().mockResolvedValueOnce({
        status: 200, contentType: 'application/json', body: JSON.stringify(records.map(githubRelease)),
        link: missing ? '<' + page + '2>; rel="next"' : undefined
      })
      if (missing) get.mockRejectedValueOnce(new Error('HTTP 503'))
      const batch = await runCollect({ store, fetchSource, clock: () => now }, { ...COLLECT_DEFAULTS, now })
      expect(get.mock.calls.map(([url]) => url), label).toEqual(missing ? [page + '1', page + '2'] : [page + '1'])
      expect(batch.sourceStats, label).toMatchObject([{ ok: true }])
      const status = store.stories.releaseStatus(product)
      expect(status?.batchId, label).toBe(now)
      if (missing) expect(status?.warning, label).toContain('HTTP 503')
      else expect(status?.warning, label).toBeFalsy()
      const refreshed = refreshStories(store, { ...batch, now, topicId: target.topicId })
      expect(refreshed, label).toHaveLength(1)
      const view = recheckEvidence(store, id)!
      if (missing) {
        expect(view.gap, label).toBe(true)
        expect(view.verifiedAt, label).toBeUndefined()
        expect(store.stories.releaseHistory(product), label).toMatchObject(records)
      }
      const { state, evidence } = view.assessment
      expect(state, label).toBe(sample.expected)
      if (sample.cited) expect(evidence?.tag, label).toBe(sample.cited)
      if (sample.quote) expect(evidence?.quote, label).toContain(sample.quote)
      if (state === 'met') {
        const cited = records.find(row => row.url === evidence?.url && row.tag === evidence.tag)
        expect(evidence?.quote, label).toBeTruthy()
        expect(cited?.summary, label).toContain(evidence!.quote)
      }
      const { reminder, updates } = refreshed[0]!
      const alerted = !!reminder
      expect(updates.map(u => u.kind), label).toEqual(alerted ? ['progress'] : [])
      if (reminder) expect(reminder.notice, label).toMatchObject({ storyId: id, batchId: now })
      return { assessment: view.assessment, alerted }
    }
    const first = await collect(checkedAt)
    const replayed = await collect(checkedAt + 1)
    expect(first.alerted, label).toBe(!sample.silent)
    expect(replayed.alerted, label).toBe(false)
    expect(replayed.assessment, label).toEqual(first.assessment)
    expect(store.stories.releaseUpdates(id), label).toHaveLength(sample.silent ? 0 : 1)
    return { expected: !sample.silent, alerted: first.alerted, duplicate: replayed.alerted }
  } finally {
    store.close()
  }
}

it('固定 56 例经两轮官方源采集、持久化、提醒和条件复核，逐例核对结论及总体提醒数量', async () => {
  const results = []
  for (const sample of recheckCases) results.push(await replay(sample))
  const expected = results.filter(row => row.expected)
  const silent = results.filter(row => !row.expected)
  expect({
    total: results.length, expected: expected.length, silent: silent.length,
    hits: expected.filter(row => row.alerted).length, extra: silent.filter(row => row.alerted).length,
    duplicates: results.filter(row => row.duplicate).length
  }).toEqual({ total: 56, expected: 50, silent: 6, hits: 50, extra: 0, duplicates: 0 })
})
