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
