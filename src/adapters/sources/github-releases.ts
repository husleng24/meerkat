import { z } from 'zod'
import { PRODUCTS, isProductTag, type ProductId, type ReleaseRecord, type ReleaseScan } from '../../core/domain/product'
import type { RawItem } from '../../core/domain/types'
import type { FetchContext, FetchResult } from '../../core/ports/fetcher'
import { httpGet } from '../http/client'

// A Codex release can carry hundreds of assets. Bound both page size and requests per collection.
const PAGE_SIZE = 10
const PAGE_LIMIT = 4
const REVISIT_LIMIT = 2
const MAX_UNVERIFIED = 8

type Request = NonNullable<FetchContext['releaseScan']>
const utc = z.iso.datetime()
const release = z.object({
  id: z.number().int().positive(), tag_name: z.string().min(1), html_url: z.string(),
  name: z.string().nullish(), body: z.string().nullish(), draft: z.boolean(), prerelease: z.boolean(),
  published_at: z.string().nullish(), updated_at: z.string().nullish()
})
const resume = z.object({
  since: z.number(), page: z.number().int().positive(), head: z.string(), edge: z.array(z.string()).max(PAGE_SIZE)
})
const cursor = z.object({
  resume: resume.optional(), after: z.string().optional(),
  unverified: z.array(z.string()).max(MAX_UNVERIFIED).optional()
})
type Cursor = z.infer<typeof cursor>

function readCursor(input?: string): Cursor {
  if (!input) return {}
  try {
    return cursor.parse(JSON.parse(input))
  } catch {
    // A missing or obsolete cursor can only force a rescan.
    return {}
  }
}

function timestamp(value?: string | null) {
  if (value && utc.safeParse(value).success) return Date.parse(value)
}

/** Validate the release against the exact repository and tag before attributing it. */
function publication(product: ProductId, value: unknown): ReleaseRecord | undefined {
  const parsed = release.safeParse(value)
  if (!parsed.success) return
  const row = parsed.data
  const tag = row.tag_name
  const url = row.html_url
  const prefix = 'https://github.com/' + PRODUCTS[product].repo + '/releases/tag/'
  if (row.draft || (url !== prefix + encodeURIComponent(tag) && url !== prefix + tag)) return
  return {
    releaseId: String(row.id), tag, phase: row.prerelease ? 'prerelease' : 'stable',
    title: row.name?.trim() || tag, summary: row.body ?? '', url,
    publishedAt: timestamp(row.published_at), revisedAt: timestamp(row.updated_at)
  }
}

async function request(repo: string, path: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const response = await httpGet('https://api.github.com/repos/' + repo + '/releases' + path, {
    signal, retries: 0, redirect: 'error', maxBytes: 12 * 1024 * 1024,
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Meerkat' }
  })
  signal?.throwIfAborted()
  try {
    const data: unknown = JSON.parse(response.body)
    return { data, more: /rel="next"/.test(response.link ?? '') }
  } catch {
    throw new Error('官方发布接口返回了无效数据')
  }
}

/** Rotate through older mutable releases independently of the forward scan. */
async function revisit(requested: Request, records: Map<string, ReleaseRecord>, state: Cursor, signal?: AbortSignal) {
  const outstanding = new Set(requested.revisit.filter(id => !records.has(id)))
  const gaps = new Set(state.unverified?.filter(id => outstanding.has(id)))
  // Allow ordinary rotation through an isolated failure. If a whole round could
  // overflow the cursor, retry known gaps first rather than discard an unresolved ID.
  const ids = gaps.size + REVISIT_LIMIT > MAX_UNVERIFIED ? [...gaps] : [...outstanding]
  const start = state.after ? ids.indexOf(state.after) + 1 : 0
  delete state.after
  delete state.unverified
  let failure: string | undefined
  for (let i = 0; i < Math.min(ids.length, REVISIT_LIMIT); i++) {
    const id = ids[(start + i) % ids.length]!
    if (ids.length > REVISIT_LIMIT) state.after = id
    try {
      if (!/^[1-9]\d*$/.test(id)) throw new Error('发布标识无效')
      const { data } = await request(PRODUCTS[requested.productId].repo, '/' + id, signal)
      const row = publication(requested.productId, data)
      if (row?.releaseId !== id || !isProductTag(requested.productId, row.tag)) throw new Error('发布信息不匹配')
      records.set(id, row)
      gaps.delete(id)
    } catch (error) {
      signal?.throwIfAborted()
      gaps.add(id)
      failure = error instanceof Error ? error.message : '请求失败'
    }
  }
  if (gaps.size) {
    state.unverified = [...gaps]
    return '仍有 ' + gaps.size + ' 条历史发布未完成复查' + (failure ? '，' + failure : '')
  }
}

/** Read the head on every run. A continuation must overlap both the old head and the
 * last scanned page. Page numbers alone drift when a maintainer adds or removes a release. */
async function listReleases(requested: Request, state: Cursor, recent: number, signal?: AbortSignal) {
  const { productId, since } = requested
  const resumeAt = state.resume?.since === since ? state.resume : undefined
  delete state.resume
  const cutoff = Math.min(since, recent)
  const seen = new Map<string, ReleaseRecord>()
  let head = ''
  let page = 1
  let continuation: Cursor['resume']
  try {
    for (let attempt = 0; attempt < PAGE_LIMIT; attempt++) {
      const path = '?per_page=' + PAGE_SIZE + '&page=' + page
      const { data, more } = await request(PRODUCTS[productId].repo, path, signal)
      if (!Array.isArray(data) || data.length > PAGE_SIZE || (!data.length && more)) {
        throw new Error('无法核对官方发布列表')
      }
      const edge: string[] = []
      let invalid = false
      // A single old entry can be interspersed with recent promotions.
      let older = data.length === PAGE_SIZE
      for (const value of data) {
        if (value?.draft === true) continue
        const row = publication(productId, value)
        if (!row) {
          invalid = true
          continue
        }
        const { releaseId, publishedAt } = row
        edge.push(releaseId)
        if (publishedAt === undefined || publishedAt >= cutoff) older = false
        const previous = seen.get(releaseId)
        if (!previous || (previous.revisedAt ?? 0) < (row.revisedAt ?? 0)) seen.set(releaseId, row)
      }
      if (invalid) throw new Error('部分记录缺少有效的发布信息')
      if (page === 1) head = edge[0] ?? ''
      if (continuation && !continuation.edge.some(id => edge.includes(id))) {
        continuation = undefined
        page = 2
        continue
      }
      const atEnd = !more && data.length < PAGE_SIZE
      if (atEnd || (older && edge.length > 0)) {
        delete state.resume
        return { seen }
      }
      if (!edge.length) throw new Error('无法定位下一页发布记录')
      state.resume = { since, page, head, edge }
      continuation = page === 1 && resumeAt && resumeAt.page > 2 && edge.includes(resumeAt.head) ? resumeAt : undefined
      page = continuation?.page ?? page + 1
    }
    return { seen, warning: '本轮发布列表尚未查全，将在下次采集继续' }
  } catch (error) {
    if (!seen.size || signal?.aborted) throw error
    const message = error instanceof Error ? error.message : '查询官方发布失败'
    return { seen, warning: '官方发布列表尚未查全，' + message }
  }
}

/** One official listing supplies both the brief window and the watch's longer interval.
 * Older releases checked individually cannot re-enter the brief as new articles. */
export async function fetchReleases(ctx: FetchContext, requested: Request): Promise<FetchResult> {
  const started = Date.now()
  const state = readCursor(requested.cursor)
  const recent = ctx.now - ctx.windowHours * 3600_000
  try {
    const { seen, warning } = await listReleases(requested, state, recent, ctx.signal)
    const items: RawItem[] = []
    const records = new Map<string, ReleaseRecord>()
    for (const row of seen.values()) {
      const { releaseId, tag, title, summary, url, publishedAt } = row
      if (publishedAt === undefined || publishedAt >= recent) items.push({ title, summary, url, publishedAt })
      if (isProductTag(requested.productId, tag)) records.set(releaseId, row)
    }
    const historyWarning = await revisit(requested, records, state, ctx.signal)
    const releaseScan: ReleaseScan = { records: [...records.values()], warning, historyWarning }
    if (state.resume || state.after || state.unverified) releaseScan.cursor = JSON.stringify(state)
    return { ok: true, items, parsedCount: seen.size, releaseScan, ms: Date.now() - started }
  } catch (error) {
    const message = error instanceof Error ? error.message : '查询官方发布失败'
    return { ok: false, error: ctx.signal?.aborted ? '采集已取消' : message, ms: Date.now() - started }
  }
}
