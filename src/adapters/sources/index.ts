/**
 * Route by source format. Only an active watch on a matching official feed
 * requests structured releases. Ordinary feeds and probes keep their own URL.
 */
import { sourceFormat, type Source } from '../../core/domain/types'
import { productForSource } from '../../core/domain/product'
import type { FetchContext, FetchResult, Fetcher } from '../../core/ports/fetcher'
import { fetchReleases } from './github-releases'
import { rssFetcher } from './rss'
import { youtubeFetcher } from './youtube'
import { arxivFetcher, githubTrendingFetcher, hnFetcher } from './feeds'
import { anthropicFetcher, hfPapersFetcher } from './html'

const ALL: Fetcher[] = [
  rssFetcher,
  youtubeFetcher,
  arxivFetcher,
  hnFetcher,
  githubTrendingFetcher,
  anthropicFetcher,
  hfPapersFetcher
]

export function fetcherFor(source: Source): Fetcher | undefined {
  const format = sourceFormat(source.kind)
  return ALL.find((f) => f.kinds.includes(format))
}

export async function fetchSource(source: Source, ctx: FetchContext): Promise<FetchResult> {
  if (ctx.releaseScan && productForSource(source) === ctx.releaseScan.productId) {
    return fetchReleases(ctx, ctx.releaseScan)
  }
  const fetcher = fetcherFor(source)
  if (!fetcher) {
    return { ok: false, error: `没有处理 kind=${source.kind} 的抓取器`, ms: 0 }
  }
  return fetcher.fetch(source, ctx)
}
