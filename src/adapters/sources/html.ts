/** HTML catalogs always contain historical entries, even outside the collection window. */
import { DEFAULT_HF_PAPERS_URL, type RawItem, type Source } from '../../core/domain/types'
import type { FetchContext, FetchResult, Fetcher } from '../../core/ports/fetcher'
import { httpGet } from '../http/client'
import { cleanHtml } from '../../core/pipeline/text'
import { parseDateLoose } from '../../core/pipeline/dates'
import { parseFeed } from './rss'

const HOUR = 3_600_000

/** Both featured cards and list rows repeat the linked headline after the date. */
export function parseAnthropicNews(html: string): RawItem[] {
  const out: RawItem[] = []
  const seen = new Set<string>()
  for (const card of html.split(/(?=<time\b)|<\/(?:article|li)>/i)) {
    const date = /^<time\b[^>]*>([^<]{4,30})<\/time>/i.exec(card)
    const publishedAt = parseDateLoose(date?.[1])
    if (publishedAt === undefined) continue
    const link = /<a\b[^>]*\shref=["'](\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)["'][^>]*>\s*<h[23]\b[^>]*>([\s\S]{1,600}?)<\/h[23]>/i.exec(card)
      ?? /<a\b[^>]*\shref="(\/news\/[a-z0-9-]+)"[^>]*>\s*<img\b[^>]*\salt="([^"]{3,200})"/i.exec(card)
    if (!link) continue
    const path = link[1]!
    const title = cleanHtml(link[2])
    if (!title || seen.has(path)) continue
    seen.add(path)
    const rest = card.slice(link.index + link[0].length)
    const body = /^\s*(?:<\/a>\s*<a\b[^>]*\shref=["']([^"']+)["'][^>]*>\s*)?<p\b[^>]*>([\s\S]{1,2000}?)<\/p>/i.exec(rest)
    const summary = !body?.[1] || body[1] === path ? cleanHtml(body?.[2]) : ''
    out.push({ title, url: `https://www.anthropic.com${path}`, publishedAt, ...(summary ? { summary } : {}) })
  }
  return out
}

/** Next.js 把内嵌 JSON 的引号转义成 &quot;，不先还原就切不出块 */
function unescapeHtml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** HF 热榜：切块解析，按榜位给分（页面没有 upvotes 字段，实测只有 numComments） */
export function parseHfPapers(raw: string, now: number, keep: number): RawItem[] {
  const text = unescapeHtml(raw)
  const out: RawItem[] = []
  const chunks = text.split(/\{"id":"(2\d{3}\.\d{4,5})"/)
  for (let i = 1; i < chunks.length - 1; i += 2) {
    const pid = chunks[i]!
    const body = (chunks[i + 1] ?? '').slice(0, 1400)
    const mt = /"title":"((?:[^"\\]|\\.){5,400})"/.exec(body)
    if (!mt) continue
    const title = mt[1]!.replace(/\\"/g, '"').replace(/\\u0026/g, '&')
    const mc = /"numComments":(\d+)/.exec(body)
    const comments = mc ? Number(mc[1]) : 0
    const rank = out.length + 1
    out.push({
      title,
      url: `https://huggingface.co/papers/${pid}`,
      // Daily chart placement carries less recency weight than a new publication.
      selectionAt: now - 18 * HOUR,
      summary: `HF 热榜第 ${rank} 位 · ${comments} 条评论`,
      type: 'hfpapers',
      points: Math.max(1, 60 - rank * 8),
      comments
    })
    if (out.length >= keep) break
  }
  return out
}

/** 用 arXiv 批量接口给 HF 论文补摘要（一次请求，明显提升简报可用性） */
async function enrichWithAbstracts(items: RawItem[], signal?: AbortSignal): Promise<void> {
  const ids = items.map((i) => i.url.split('/').pop() ?? '').filter(Boolean)
  if (ids.length === 0) return
  const url = `http://export.arxiv.org/api/query?id_list=${ids.join(',')}&max_results=${ids.length}`
  try {
    const res = await httpGet(url, { timeoutMs: 40_000, retries: 1, ...(signal ? { signal } : {}) })
    const entries = parseFeed(res.body, ids.length)
    const byId = new Map<string, string>()
    for (const e of entries) {
      const id = (e.url.split('/').pop() ?? '').replace(/v\d+$/, '')
      if (e.summary) byId.set(id, e.summary)
    }
    for (const it of items) {
      const id = (it.url.split('/').pop() ?? '').replace(/v\d+$/, '')
      const extra = byId.get(id)
      if (extra) it.summary = `${it.summary ?? ''}｜${extra.slice(0, 600)}`
    }
  } catch {
    // 补摘要失败不影响主流程
  }
}

export const anthropicFetcher: Fetcher = {
  kinds: ['html'],
  async fetch(source: Source, ctx: FetchContext): Promise<FetchResult> {
    const started = Date.now()
    if (!source.url) return { ok: false, error: '缺少 url', ms: 0 }
    try {
      const res = await httpGet(source.url, { ...(ctx.signal ? { signal: ctx.signal } : {}) })
      const items = parseAnthropicNews(res.body)
      if (!items.length) return { ok: false, error: '已连接，未能解析 Anthropic 新闻列表', ms: Date.now() - started }
      return { ok: true, items, ms: Date.now() - started }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - started }
    }
  }
}

export const hfPapersFetcher: Fetcher = {
  kinds: ['hfpapers'],
  async fetch(source: Source, ctx: FetchContext): Promise<FetchResult> {
    const started = Date.now()
    try {
      const res = await httpGet(source.url ?? DEFAULT_HF_PAPERS_URL, {
        ...(ctx.signal ? { signal: ctx.signal } : {})
      })
      const items = parseHfPapers(res.body, ctx.now, 8)
      if (!items.length) return { ok: false, error: '已连接，未能解析 Hugging Face 论文列表', ms: Date.now() - started }
      await enrichWithAbstracts(items, ctx.signal)
      return { ok: true, items, ms: Date.now() - started }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - started }
    }
  }
}
