/**
 * YouTube 抓取器。
 *
 * 重要背景：YouTube 在 2026 年 10 月下线了频道 Atom feed
 * （feeds/videos.xml 全部 404），所以这里改为解析频道页内嵌的 ytInitialData。
 * 页面结构在 2026 年已是 lockupViewModel，不再是 videoRenderer。
 */
import type { RawItem, Source } from '../../core/domain/types'
import type { FetchContext, FetchResult, Fetcher } from '../../core/ports/fetcher'
import { httpGet } from '../http/client'
import { parseRelAge } from '../../core/pipeline/dates'

interface Lockup {
  contentId?: string
  metadata?: {
    lockupMetadataViewModel?: {
      title?: { content?: string }
      metadata?: {
        contentMetadataViewModel?: { metadataRows?: Array<{ metadataParts?: Array<{ text?: { content?: string } }> }> }
      }
    }
  }
}

/** 递归找所有 lockupViewModel（页面结构经常变，按形状找比按路径找稳） */
function collectLockups(node: unknown, out: Lockup[]): void {
  if (Array.isArray(node)) {
    for (const n of node) collectLockups(n, out)
    return
  }
  if (!node || typeof node !== 'object') return
  const obj = node as Record<string, unknown>
  if (obj['lockupViewModel'] && typeof obj['lockupViewModel'] === 'object') {
    out.push(obj['lockupViewModel'] as Lockup)
  }
  for (const v of Object.values(obj)) collectLockups(v, out)
}

export function parseViews(s: string): number {
  const m = /([\d.]+)\s*([KMB])/i.exec(s.replace(/,/g, ''))
  if (!m) {
    const plain = /^(\d+)$/.exec(s.trim())
    return plain ? Number(plain[1]) : 0
  }
  const mult = m[2]!.toUpperCase() === 'K' ? 1_000 : m[2]!.toUpperCase() === 'M' ? 1_000_000 : 1_000_000_000
  return Math.round(Number(m[1]) * mult)
}

export interface YoutubePageOptions {
  /** 频道页默认只取 3 条给日报；博主视频页取 12 条 */
  limit?: number
  /** 默认按 AI 关键词过滤；博主视频列表需要看全部 */
  aiFilter?: boolean
}

export function parseYoutubePage(html: string, source: Source, now: number, opts: YoutubePageOptions = {}) {
  const m = /var ytInitialData = (\{[\s\S]*?\});<\/script>/.exec(html)
  if (!m) throw new Error('已连接，未找到 YouTube 频道数据')
  let data: unknown
  try {
    data = JSON.parse(m[1]!)
  } catch {
    throw new Error('已连接，未能解析 YouTube 频道数据')
  }

  const lockups: Lockup[] = []
  collectLockups(data, lockups)

  const out: RawItem[] = []
  let parsedCount = 0
  for (const lu of lockups) {
    const title = lu.metadata?.lockupMetadataViewModel?.title?.content ?? ''
    const videoId = lu.contentId ?? ''
    if (!title || !videoId) continue

    const rows = lu.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows ?? []
    const parts: string[] = []
    for (const row of rows) for (const p of row.metadataParts ?? []) if (p.text?.content) parts.push(p.text.content)

    const agePart = parts.find((p) => p.toLowerCase().includes('ago'))
    const publishedAt = agePart ? parseRelAge(agePart, now) : undefined
    if (publishedAt === undefined) continue // 时间解析不出来就不收，避免把老视频当新内容

    parsedCount++
    if (opts.aiFilter !== false && !source.alwaysKeep && !/ai|llm|gpt|claude|gemini|model|agent|neural|robot/i.test(title)) continue

    const views = parts.map(parseViews).reduce((a, b) => Math.max(a, b), 0)
    out.push({
      title,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      publishedAt,
      summary: `观看 ${views.toLocaleString('en-US')} · ${source.name}`,
      type: 'video',
      points: 0
    })
  }

  if (lockups.length && !parsedCount) throw new Error('已连接，未能解析 YouTube 视频或发布时间')
  out.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
  return { items: out.slice(0, opts.limit ?? 3), parsedCount }
}

export const youtubeFetcher: Fetcher = {
  kinds: ['youtube'],
  async fetch(source: Source, ctx: FetchContext): Promise<FetchResult> {
    const started = Date.now()
    if (!source.channelId) return { ok: false, error: '缺少 channelId', ms: 0 }
    try {
      const res = await httpGet(`https://www.youtube.com/channel/${source.channelId}/videos`, {
        ...(ctx.signal ? { signal: ctx.signal } : {})
      })
      const page = parseYoutubePage(res.body, source, ctx.now)
      return { ok: true, ...page, ms: Date.now() - started }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - started }
    }
  }
}
