import {
  BUCKET_LABEL, DEFAULT_HF_PAPERS_URL, SOURCE_KINDS, arxivCategories, sourceFormat,
  type Bucket, type Source, type SourceKind, type Tier
} from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { canonicalUrl } from '../core/pipeline/text'
import { MAX_TOPIC_SOURCES } from './topics'

export const MAX_SOURCE_ID_LENGTH = 80

interface SourceFields {
  name: string
  url?: string
  tier: number
  bucketHint: string
}

export interface NewSourceInput extends SourceFields {
  kind: string
  topicIds?: string[]
}

type SourceInput = SourceFields & ({ kind: string; id?: never } | { id: string; kind?: never })

export type ValidationResult = { ok: true; source: Source } | { ok: false; error: string }

/** Generate a readable local ID and reserve room for a collision suffix. */
export function makeSourceId(url: string, existing: Set<string>): string {
  let base = 'custom'
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '').toLowerCase()
    const hostPart = host.split('.').slice(-2).join('-').replace(/[^a-z0-9-]/g, '')
    const pathPart = (u.pathname.split('/').filter(Boolean)[0] ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase()
    base = [hostPart, pathPart].filter(Boolean).join('-') || 'custom'
  } catch {
    base = 'custom'
  }
  return availableId(base, existing)
}

function availableId(base: string, existing: Set<string>): string {
  let id = base.slice(0, MAX_SOURCE_ID_LENGTH)
  let n = 2
  while (existing.has(id)) {
    const suffix = `-${n}`
    id = base.slice(0, MAX_SOURCE_ID_LENGTH - suffix.length) + suffix
    n += 1
  }
  return id
}

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/

export function extractChannelId(input: string): string | undefined {
  const id = /\/channel\/([^/?#]+)/.exec(input.trim())?.[1] ?? input.trim()
  return CHANNEL_ID.test(id) ? id : undefined
}

export function requiresSourceUrl(kind: SourceKind): boolean {
  return kind === 'rss' || kind === 'atom' || sourceFormat(kind) === 'html'
}

/** Validate the adapter's required fields before storing any subscription. */
export function sourceAddressError({ kind, url, channelId }: Pick<Source, 'kind' | 'url' | 'channelId'>): string | undefined {
  if (!SOURCE_KINDS.includes(kind)) return `kind 不支持的类型：${kind}`
  if (kind === 'youtube' && !CHANNEL_ID.test(channelId ?? '')) {
    return 'YouTube 需要有效的 channelId（UC 开头的 24 位频道 ID）'
  }
  if (!url && !requiresSourceUrl(kind)) return
  if (!url || !/^https?:\/\//i.test(url) || !URL.canParse(url)) return 'url 必须是有效的 http:// 或 https:// 地址'
}

/** Channels match by ID and feeds by canonical URL. Built-ins without URLs match by local ID only. */
export function subscriptionKey(source: Pick<Source, 'kind' | 'url' | 'channelId'>): string | undefined {
  if (source.kind === 'youtube' && source.channelId) return `youtube:${source.channelId}`
  return source.url ? canonicalUrl(source.url) : undefined
}

// The add form has no local ID yet. Compare the feed it would actually subscribe to.
function isSameBuiltIn(source: Source, kind: SourceKind, url?: string): boolean {
  if (source.kind !== kind) return false
  if (kind === 'arxiv') return arxivCategories(source.parser).sort().join() === arxivCategories().sort().join()
  if (kind === 'hfpapers') return canonicalUrl(source.url ?? DEFAULT_HF_PAPERS_URL) === canonicalUrl(url ?? DEFAULT_HF_PAPERS_URL)
  return kind === 'hn' || kind === 'github-trending'
}

/** Edits preserve identity, kind, enabled status and local health history. */
export function validateSource(input: SourceInput, sources: readonly Source[]): ValidationResult {
  const current = input.id === undefined ? undefined : sources.find((s) => s.id === input.id)
  if (input.id !== undefined && !current) return { ok: false, error: '源不存在' }

  const name = (input.name ?? '').trim()
  if (name.length < 2) return { ok: false, error: '名称至少 2 个字' }
  if (name.length > 60) return { ok: false, error: '名称过长（最多 60 字）' }

  const kind = (current?.kind ?? input.kind) as SourceKind

  const tier = Number(input.tier)
  if (!Number.isInteger(tier) || tier < 1 || tier > 3) {
    return { ok: false, error: '层级只能是 1、2 或 3' }
  }

  const bucketHint = input.bucketHint as Bucket
  if (!Object.hasOwn(BUCKET_LABEL, bucketHint)) return { ok: false, error: `未知板块：${input.bucketHint}` }

  const rawUrl = input.url?.trim()
  const address = kind === 'youtube'
    ? { channelId: rawUrl ? extractChannelId(rawUrl) : current?.channelId }
    : { url: rawUrl || undefined }
  const error = sourceAddressError({ kind, ...address })
  if (error) return { ok: false, error }

  const key = subscriptionKey({ kind, ...address })
  const duplicate = sources.find((s) =>
    s.id !== current?.id && ((key && subscriptionKey(s) === key) || (!current && isSameBuiltIn(s, kind, address.url)))
  )
  if (duplicate) return { ok: false, error: `该订阅已存在，请在主题中直接勾选「${duplicate.name}」` }

  const idUrl = address.channelId ? `https://youtube.com/${address.channelId}` : rawUrl
  const ids = new Set(sources.map((s) => s.id))
  const base = current ?? {
    id: idUrl ? makeSourceId(idUrl, ids) : availableId(kind, ids),
    enabled: true,
    failStreak: 0
  }
  return { ok: true, source: { ...base, ...address, name, kind, tier: tier as Tier, bucketHint } }
}

export type AddSourceResult = { ok: true; id: string } | { ok: false; error: string }

/** A successful add includes every selected membership. Any failed write rolls them all back. */
export function addSource(store: Store, input: NewSourceInput): AddSourceResult {
  try {
    return store.transaction(() => {
      const result = validateSource(input, store.sources.list())
      if (!result.ok) return result
      const topics = new Set(input.topicIds)
      for (const id of topics) {
        const topic = store.topics.get(id)
        if (!topic) return { ok: false, error: '所选主题不存在，请重新选择' }
        if (store.topics.sourceIds(id).length >= MAX_TOPIC_SOURCES) {
          return { ok: false, error: `主题「${topic.name}」已达到 ${MAX_TOPIC_SOURCES} 个源的上限` }
        }
      }
      store.sources.upsert(result.source)
      for (const id of topics) store.topics.addSource(id, result.source.id)
      return { ok: true, id: result.source.id }
    })
  } catch (err) {
    return { ok: false, error: `保存来源和主题归属失败：${err instanceof Error ? err.message : String(err)}` }
  }
}
