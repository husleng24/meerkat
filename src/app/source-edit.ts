/**
 * 新增/编辑信息源的输入校验。
 *
 * 纯函数：界面与主进程两侧都能用同一份规则，避免"界面放行、主进程拒绝"的割裂。
 * 校验偏严，因为一个非法源会在每次采集时都失败一次，噪声很大。
 */
import { BUCKET_LABEL, SOURCE_KINDS, type Bucket, type Source, type SourceKind, type Tier } from '../core/domain/types'
import { canonicalUrl } from '../core/pipeline/text'

export const MAX_SOURCE_ID_LENGTH = 80

type SourceInput = {
  name: string
  url?: string
  tier: number
  bucketHint: string
} & ({ kind: string; id?: never } | { id: string; kind?: never })

export type ValidationResult = { ok: true; source: Source } | { ok: false; error: string }

/** 从 URL 生成稳定 id：可注册域名 + 路径首段，冲突时加序号 */
export function makeSourceId(url: string, existing: Set<string>): string {
  let base = 'custom'
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '').toLowerCase()
    // 取域名后两段：blog.example.com → example-com（可注册域名比子域更有辨识度）
    const hostPart = host.split('.').slice(-2).join('-').replace(/[^a-z0-9-]/g, '')
    const pathPart = (u.pathname.split('/').filter(Boolean)[0] ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase()
    base = [hostPart, pathPart].filter(Boolean).join('-') || 'custom'
  } catch {
    base = 'custom'
  }
  let id = base.slice(0, MAX_SOURCE_ID_LENGTH)
  let n = 2
  while (existing.has(id)) {
    const suffix = `-${n}`
    id = base.slice(0, MAX_SOURCE_ID_LENGTH - suffix.length) + suffix
    n += 1
  }
  return id
}

/** 从 YouTube 频道 URL 里抽 channelId（UC 开头 24 位） */
export function extractChannelId(url: string): string | undefined {
  const m = /\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(url)
  if (m) return m[1]
  const bare = /^(UC[A-Za-z0-9_-]{22})$/.exec(url.trim())
  return bare ? bare[1] : undefined
}

/** 频道按 ID，其他订阅按规范地址。无地址的内置源只按本地 id 匹配。 */
export function subscriptionKey(source: Pick<Source, 'kind' | 'url' | 'channelId'>): string | undefined {
  if (source.kind === 'youtube' && source.channelId) return `youtube:${source.channelId}`
  return source.url ? canonicalUrl(source.url) : undefined
}

/** 新增和编辑共用一套校验。编辑只改可配置字段，保留原 ID、类型、开关和健康记录。 */
export function validateSource(input: SourceInput, sources: readonly Source[]): ValidationResult {
  const current = input.id === undefined ? undefined : sources.find((s) => s.id === input.id)
  if (input.id !== undefined && !current) return { ok: false, error: '源不存在' }

  const name = (input.name ?? '').trim()
  if (name.length < 2) return { ok: false, error: '名称至少 2 个字' }
  if (name.length > 60) return { ok: false, error: '名称过长（最多 60 字）' }

  const kind = (current?.kind ?? input.kind) as SourceKind
  if (!SOURCE_KINDS.includes(kind)) {
    return { ok: false, error: `不支持的类型：${kind}` }
  }

  const tier = Number(input.tier)
  if (!Number.isInteger(tier) || tier < 1 || tier > 3) {
    return { ok: false, error: '层级只能是 1、2 或 3' }
  }

  const bucketHint = input.bucketHint as Bucket
  if (!(bucketHint in BUCKET_LABEL)) return { ok: false, error: `未知板块：${input.bucketHint}` }

  const rawUrl = (input.url ?? '').trim()

  const address: Pick<Source, 'channelId' | 'url'> = {}
  let idUrl = rawUrl
  if (kind === 'youtube') {
    const channelId = rawUrl ? extractChannelId(rawUrl) : current?.channelId
    if (!channelId) return { ok: false, error: 'YouTube 源需要频道地址（形如 …/channel/UC…）' }
    address.channelId = channelId
    idUrl = `https://youtube.com/${channelId}`
  } else if (kind === 'hn') {
    idUrl = 'https://news.ycombinator.com'
  } else {
    if (!/^https?:\/\//i.test(rawUrl)) return { ok: false, error: '地址必须以 http:// 或 https:// 开头' }
    try {
      new URL(rawUrl)
    } catch {
      return { ok: false, error: '地址格式不正确' }
    }
    address.url = rawUrl
  }

  const key = subscriptionKey({ kind, ...address })
  if (key) {
    const duplicate = sources.find((s) => s.id !== current?.id && subscriptionKey(s) === key)
    if (duplicate) return { ok: false, error: `该订阅已存在，请在主题中直接勾选「${duplicate.name}」` }
  }

  const base = current ?? {
    id: makeSourceId(idUrl, new Set(sources.map((s) => s.id))),
    enabled: true,
    failStreak: 0
  }
  return { ok: true, source: { ...base, ...address, name, kind, tier: tier as Tier, bucketHint } }
}
