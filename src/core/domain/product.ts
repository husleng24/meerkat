import type { Source } from './types'

export const PRODUCTS = {
  'claude-code': { name: 'Claude Code', repo: 'anthropics/claude-code' },
  'codex-cli': { name: 'Codex CLI', repo: 'openai/codex' }
} as const

export type ProductId = keyof typeof PRODUCTS
export const productIds = Object.keys(PRODUCTS) as ProductId[]

/** A local source ID can outlive a change of repository. */
export function productForSource(source: Pick<Source, 'kind' | 'url'>): ProductId | undefined {
  if (!source.url || (source.kind !== 'atom' && source.kind !== 'rss')) return
  if (!URL.canParse(source.url)) return
  const url = new URL(source.url)
  if (url.origin !== 'https://github.com' || url.username || url.password) return
  const path = url.pathname.toLowerCase().replace(/\/$/, '')
  return productIds.find(id => path === '/' + PRODUCTS[id].repo + '/releases.atom')
}

export function isProductTag(productId: ProductId, tag: string): boolean {
  const version = productId === 'codex-cli' ? tag.match(/^rust-v(.+)$/)?.[1] : tag.match(/^v(.+)$/)?.[1]
  return !!version && /^\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?$/.test(version)
}

/** Provider times describe the record. They do not date a later promotion to stable. */
export interface ReleaseRecord {
  releaseId: string
  tag: string
  phase: 'prerelease' | 'stable'
  publishedAt?: number
  revisedAt?: number
  title: string
  summary: string
  url: string
}

export interface ReleaseObservation extends ReleaseRecord {
  observedAt: number
  lastObservedAt: number
}

export function officialSource(product: ProductId, row: Pick<ReleaseRecord, 'tag' | 'url'>): boolean {
  return isProductTag(product, row.tag) &&
    row.url === 'https://github.com/' + PRODUCTS[product].repo + '/releases/tag/' + row.tag
}

/** A partial page can establish a correction without proving which release is latest. */
export interface ReleaseScan {
  records: ReleaseRecord[]
  warning?: string
  historyWarning?: string
  cursor?: string
}

export interface ProductHistoryEntry {
  tag: string
  title: string
  url: string
  publishedAt?: number
  observedAt: number
  explanation: string
  label: string
}

export interface ProductPreview {
  sourceName: string
  sourceUrl: string
  change?: string
  error?: string
  storyId?: string
  sample?: ProductHistoryEntry
  token: string
}

/** A public selection points at a location in one observed revision, never user-supplied text. */
export interface EvidenceRef { releaseId: string; anchor: number; stamp: string }
export interface EvidenceSearch {
  id: string
  query: string
  offset: number
  /** Resolve one historical tag without also matching nearby versions or mentions. */
  exactTag?: true
}
export interface EvidenceSelection { id: string; items: EvidenceRef[] }
export type EvidencePreview = { ok: true; text: string } | { ok: false; error: string }

export interface EvidencePage {
  gap: boolean
  verifiedAt?: number
  hasMore: boolean
  rows: Array<{
    tag: string
    url: string
    stage: string
    observedAt: number
    publishedAt?: number
    note: string
    match?: { index: number; length: number }
    previous?: string
    previousMatch?: { index: number; length: number }
    ref?: EvidenceRef
  }>
}
