/**
 * Source pack：把「源 + 主题归属」变成可导出的 JSON。
 *
 * 设计取舍：
 * - 不导出排程（开关与时间）——排程是个人习惯，导入时保留本机值；
 * - 不导出健康度/时间戳——那些是本机运行状态，不是配置；
 * - 源按 id、订阅地址或频道识别，允许不同订阅使用相同的名称；
 * - 导入只增不删：不碰包里没有的源/主题。
 */
import {
  BUCKET_LABEL,
  sourceFormat,
  type Bucket,
  type Domain,
  type Source,
  type SourceKind,
  type Tier,
  type Topic
} from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { DEFAULT_SCHEDULE } from './schedule'
import { MAX_SOURCE_ID_LENGTH, sourceAddressError, subscriptionKey } from './source-edit'
import { MAX_TOPIC_SOURCES, topicNameError } from './topics'

export const PACK_FORMAT = 'meerkat/source-pack'
export const PACK_VERSION = 1

export interface PackDomain {
  id: string
  name: string
}

export interface PackSource {
  id: string
  name: string
  kind: SourceKind
  url?: string
  channelId?: string
  tier: Tier
  bucketHint: Bucket
  parser?: string
  windowHours?: number
  alwaysKeep?: boolean
  insecure?: boolean
  enabled?: boolean
}

export interface PackTopic {
  id: string
  name: string
  domainId: string
  /** 主题的编辑重点；只影响选题与解读 */
  focus?: string
  /** 主题收录的源 id，顺序即导出时的顺序 */
  sources: string[]
}

export interface SourcePack {
  format: string
  version: number
  exportedAt: string
  domains: PackDomain[]
  topics: PackTopic[]
  sources: PackSource[]
}

const MAX_SOURCES = 500
const MAX_TOPICS = 100
const MAX_DOMAINS = 50

function fail(message: string): never {
  throw new Error(message)
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${label} 必须是对象`)
  return value as Record<string, unknown>
}

function list(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(`${label} 必须是数组`)
  if (value.length > max) fail(`${label} 超过上限 ${max}`)
  return value
}

function str(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || value.trim().length === 0) fail(`${label} 必须是非空字符串`)
  if (value.length > max) fail(`${label} 超过 ${max} 字符`)
  return value.trim()
}

function optStr(value: unknown, label: string, max = 500): string | undefined {
  if (value === undefined || value === null) return undefined
  return str(value, label, max)
}

function optBool(value: unknown, label: string): boolean | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'boolean') fail(`${label} 必须是布尔值`)
  return value
}

function optInt(value: unknown, label: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${label} 必须是 ${min}–${max} 的整数`)
  }
  return value
}


function parseSource(raw: unknown, index: number): PackSource {
  const r = record(raw, `sources[${index}]`)
  const kind = str(r['kind'], `sources[${index}].kind`, 30) as SourceKind
  const tier = optInt(r['tier'], `sources[${index}].tier`, 1, 3)
  if (tier === undefined) fail(`sources[${index}].tier 必须是 1–3`)
  const bucketHint = str(r['bucketHint'], `sources[${index}].bucketHint`, 30) as Bucket
  if (!Object.hasOwn(BUCKET_LABEL, bucketHint)) fail(`sources[${index}].bucketHint 未知：${bucketHint}`)
  const url = optStr(r['url'], `sources[${index}].url`)
  const channelId = optStr(r['channelId'], `sources[${index}].channelId`, 80)
  const error = sourceAddressError({ kind, url, channelId })
  if (error) fail(`sources[${index}].${error}`)
  const parser = optStr(r['parser'], `sources[${index}].parser`, 120)
  const windowHours = optInt(r['windowHours'], `sources[${index}].windowHours`, 1, 24 * 30)
  const alwaysKeep = optBool(r['alwaysKeep'], `sources[${index}].alwaysKeep`)
  const insecure = optBool(r['insecure'], `sources[${index}].insecure`)
  const enabled = optBool(r['enabled'], `sources[${index}].enabled`)
  return {
    id: str(r['id'], `sources[${index}].id`, MAX_SOURCE_ID_LENGTH),
    name: str(r['name'], `sources[${index}].name`, 80),
    kind,
    tier: tier as Tier,
    bucketHint,
    ...(url !== undefined ? { url } : {}),
    ...(channelId !== undefined ? { channelId } : {}),
    ...(parser !== undefined ? { parser } : {}),
    ...(windowHours !== undefined ? { windowHours } : {}),
    ...(alwaysKeep !== undefined ? { alwaysKeep } : {}),
    ...(insecure !== undefined ? { insecure } : {}),
    ...(enabled !== undefined ? { enabled } : {})
  }
}

function parseTopic(raw: unknown, index: number): PackTopic {
  const r = record(raw, `topics[${index}]`)
  const sources = list(r['sources'], `topics[${index}].sources`, MAX_TOPIC_SOURCES).map((v, j) =>
    str(v, `topics[${index}].sources[${j}]`, MAX_SOURCE_ID_LENGTH)
  )
  return {
    id: str(r['id'], `topics[${index}].id`, 40),
    name: str(r['name'], `topics[${index}].name`, 60),
    domainId: str(r['domainId'], `topics[${index}].domainId`, 40),
    sources,
    ...(optStr(r['focus'], `topics[${index}].focus`, 200) !== undefined
      ? { focus: optStr(r['focus'], `topics[${index}].focus`, 200)! }
      : {})
  }
}

/** Seeds and imported packs use the same subscription format and identity rules. */
export function parseSourceList(raw: unknown): PackSource[] {
  const sources = list(raw, 'sources', MAX_SOURCES).map(parseSource)
  const sourceIds = new Set<string>()
  const subscriptions = new Map<string, PackSource>()
  for (const s of sources) {
    if (sourceIds.has(s.id)) fail(`源 id 重复：${s.id}`)
    const key = subscriptionKey(s)
    if (key) {
      const other = subscriptions.get(key)
      if (other) {
        const reason = s.kind === 'youtube' ? '频道重复' : '源 URL 重复'
        fail(`${reason}：「${other.name}」（${other.id}）与「${s.name}」（${s.id}）。请让相关主题共用一条订阅，或按主题分别导出。`)
      }
      subscriptions.set(key, s)
    }
    sourceIds.add(s.id)
  }
  return sources
}

/** Validate and normalize the entire pack before planning any writes. */
export function parsePack(raw: unknown): SourcePack {
  const root = record(raw, '包')
  const format = str(root['format'], 'format', 40)
  if (format !== PACK_FORMAT) fail(`不是 Meerkat source pack（format=${format}）`)
  if (root['version'] !== PACK_VERSION) fail(`不支持的包版本：${String(root['version'])}`)

  const domains = list(root['domains'] ?? [], 'domains', MAX_DOMAINS).map((v, i) => {
    const r = record(v, `domains[${i}]`)
    return { id: str(r['id'], `domains[${i}].id`, 40), name: str(r['name'], `domains[${i}].name`, 60) }
  })
  const sources = parseSourceList(root['sources'] ?? [])
  const topics = list(root['topics'] ?? [], 'topics', MAX_TOPICS).map(parseTopic)

  const domainIds = new Set<string>()
  for (const d of domains) {
    if (domainIds.has(d.id)) fail(`领域 id 重复：${d.id}`)
    domainIds.add(d.id)
  }
  const sourceIds = new Set(sources.map((s) => s.id))
  const topicIds = new Set<string>()
  const topicNames = new Set<string>()
  for (const t of topics) {
    if (topicIds.has(t.id)) fail(`主题 id 重复：${t.id}`)
    if (topicNames.has(t.name)) fail(`主题名称重复：${t.name}`)
    topicIds.add(t.id)
    topicNames.add(t.name)
    for (const sid of t.sources) {
      if (!sourceIds.has(sid)) fail(`主题「${t.name}」引用了不存在的源：${sid}`)
    }
  }

  return {
    format,
    version: PACK_VERSION,
    exportedAt: typeof root['exportedAt'] === 'string' ? root['exportedAt'] : new Date(0).toISOString(),
    domains,
    topics,
    sources
  }
}

export type PackScope = { kind: 'all' } | { kind: 'topic'; topicId: string }

function packSource(s: Source): PackSource {
  return {
    id: s.id,
    name: s.name,
    kind: s.kind,
    tier: s.tier,
    bucketHint: s.bucketHint,
    enabled: s.enabled,
    ...(s.url !== undefined ? { url: s.url } : {}),
    ...(s.channelId !== undefined ? { channelId: s.channelId } : {}),
    ...(s.parser !== undefined ? { parser: s.parser } : {}),
    ...(s.windowHours !== undefined ? { windowHours: s.windowHours } : {}),
    ...(s.alwaysKeep ? { alwaysKeep: true } : {}),
    ...(s.insecure ? { insecure: true } : {})
  }
}

/** 导出：只带配置，不带健康度、时间戳和排程 */
export function buildPack(store: Store, scope: PackScope, now = Date.now()): SourcePack {
  let topics: Topic[]
  let sources: Source[]
  let domains: Domain[]

  if (scope.kind === 'all') {
    topics = store.topics.list()
    sources = store.sources.list()
    domains = store.domains.list()
  } else {
    const topic = store.topics.get(scope.topicId)
    if (!topic) fail(`主题不存在：${scope.topicId}`)
    const error = topicNameError(topic, store.topics.list())
    if (error) fail(error)
    topics = [topic]
    const ids = store.topics.sourceIds(topic.id)
    sources = ids.map((id) => store.sources.get(id)).filter((s): s is Source => s !== undefined)
    const domain = store.domains.get(topic.domainId)
    domains = domain ? [domain] : []
  }

  const sourceIdSet = new Set(sources.map((s) => s.id))
  // 在选择保存路径前按导入规则检查，避免写出无法恢复的文件。
  return parsePack({
    format: PACK_FORMAT,
    version: PACK_VERSION,
    exportedAt: new Date(now).toISOString(),
    domains: domains.map((d) => ({ id: d.id, name: d.name })),
    topics: topics.map((t) => ({
      id: t.id,
      name: t.name,
      domainId: t.domainId,
      ...(t.editorialFocus ? { focus: t.editorialFocus } : {}),
      sources: store.topics.sourceIds(t.id).filter((id) => sourceIdSet.has(id))
    })),
    sources: sources.map(packSource)
  })
}

export type PlanAction = 'create' | 'update'

export interface PlanEntry {
  kind: 'domain' | 'source' | 'topic'
  action: PlanAction
  label: string
  detail?: string
}

export interface ImportPlan {
  entries: PlanEntry[]
  domains: Array<{ action: PlanAction; domain: Domain }>
  sources: Array<{ action: PlanAction; source: Source }>
  topics: Array<{ action: PlanAction; topic: Topic; sourceIds: string[] }>
  counts: {
    domains: { create: number; update: number }
    sources: { create: number; update: number }
    topics: { create: number; update: number }
  }
}

const count = (entries: PlanEntry[], kind: PlanEntry['kind']): { create: number; update: number } => ({
  create: entries.filter((e) => e.kind === kind && e.action === 'create').length,
  update: entries.filter((e) => e.kind === kind && e.action === 'update').length
})

/** Resolve against the current store without writing. Each local record may have only one incoming owner. */
export function planImport(store: Store, pack: SourcePack, now = Date.now()): ImportPlan {
  const entries: PlanEntry[] = []
  const domainIdMap = new Map<string, string>()
  const sourceIdMap = new Map<string, string>()
  const claimedBy = new Map<string, string>()

  function claimTarget(kind: '领域' | '源' | '主题', incoming: { id: string; name: string }, targetId: string): void {
    const key = `${kind}:${targetId}`
    const first = claimedBy.get(key)
    const label = `「${incoming.name}」（${incoming.id}）`
    if (first) fail(`${kind}归属冲突：${first} 与 ${label} 指向同一个本机${kind}（${targetId}）`)
    claimedBy.set(key, label)
  }

  const existingDomains = store.domains.list()
  const domainPlans: ImportPlan['domains'] = []
  for (const pd of pack.domains) {
    const existing = store.domains.get(pd.id) ?? existingDomains.find((d) => d.name === pd.name)
    const id = existing?.id ?? pd.id
    claimTarget('领域', pd, id)
    domainIdMap.set(pd.id, id)
    const action: PlanAction = existing ? 'update' : 'create'
    const domain: Domain = existing
      ? { ...existing, name: pd.name }
      : { id: pd.id, name: pd.name, createdAt: now }
    domainPlans.push({ action, domain })
    entries.push({
      kind: 'domain',
      action,
      label: pd.name,
      ...(existing ? { detail: existing.id === pd.id ? '更新名称' : '按名称匹配现有领域' } : {})
    })
  }

  const subscriptions = new Map<string, Source | null>()
  for (const source of store.sources.list()) {
    const key = subscriptionKey(source)
    if (key) subscriptions.set(key, subscriptions.has(key) ? null : source)
  }
  const sourcePlans: ImportPlan['sources'] = []
  for (const ps of pack.sources) {
    const byId = store.sources.get(ps.id)
    const key = subscriptionKey(ps)
    const bySubscription = key ? subscriptions.get(key) : undefined
    if (bySubscription === null || (byId && bySubscription && byId.id !== bySubscription.id)) {
      fail(`源「${ps.name}」的订阅与本机记录冲突，请核对源 id、地址或频道`)
    }
    const existing = byId ?? bySubscription
    const id = existing?.id ?? ps.id
    if (existing && sourceFormat(existing.kind) !== sourceFormat(ps.kind)) {
      fail(`源「${ps.name}」与本机源类型冲突：${id}`)
    }
    claimTarget('源', ps, id)
    sourceIdMap.set(ps.id, id)
    const action: PlanAction = existing ? 'update' : 'create'
    // parseSource omits health data and absent options so the local values survive.
    const source: Source = {
      ...existing,
      ...ps,
      id,
      enabled: ps.enabled ?? existing?.enabled ?? true,
      failStreak: existing?.failStreak ?? 0
    }
    sourcePlans.push({ action, source })
    entries.push({
      kind: 'source',
      action,
      label: ps.name,
      ...(existing
        ? { detail: byId ? '按 id 覆盖元数据' : ps.kind === 'youtube' ? '按频道覆盖元数据' : '按 URL 覆盖元数据' }
        : {})
    })
  }

  const existingTopics = store.topics.list()
  const topicPlans: ImportPlan['topics'] = []
  for (const pt of pack.topics) {
    const byId = store.topics.get(pt.id)
    const matches = byId ? [] : existingTopics.filter((t) => t.name.trim() === pt.name)
    if (matches.length > 1) fail(`主题名称重复：「${pt.name}」，无法按名称匹配，请先改名`)
    const existing = byId ?? matches[0]
    claimTarget('主题', pt, existing?.id ?? pt.id)
    const action: PlanAction = existing ? 'update' : 'create'
    const domainId = domainIdMap.get(pt.domainId) ?? store.domains.get(pt.domainId)?.id
    if (!domainId) fail(`主题「${pt.name}」引用了不存在的领域：${pt.domainId}`)
    const sourceIds = pt.sources.map((sid) => {
      const mapped = sourceIdMap.get(sid) ?? store.sources.get(sid)?.id
      if (!mapped) fail(`主题「${pt.name}」引用了不存在的源：${sid}`)
      return mapped
    })
    const topic: Topic = existing
      ? {
          ...existing,
          name: pt.name,
          domainId,
          ...(pt.focus !== undefined ? { editorialFocus: pt.focus } : {}),
          updatedAt: now
        }
      : {
          id: pt.id,
          name: pt.name,
          domainId,
          ...DEFAULT_SCHEDULE,
          ...(pt.focus !== undefined ? { editorialFocus: pt.focus } : {}),
          createdAt: now,
          updatedAt: now
        }
    topicPlans.push({ action, topic, sourceIds })
    entries.push({
      kind: 'topic',
      action,
      label: pt.name,
      ...(existing
        ? { detail: existing.id === pt.id ? '覆盖源归属，保留本机排程' : '按名称匹配现有主题，保留本机排程' }
        : { detail: '使用默认排程 08:30' })
    })
  }

  // Check final names, not transient ones during an ID-preserving swap.
  const changed = new Set(topicPlans.map(({ topic }) => topic.id))
  const untouched = existingTopics.filter((t) => !changed.has(t.id))
  for (const { topic } of topicPlans) {
    const error = topicNameError(topic, untouched)
    if (error) fail(error)
  }

  return {
    entries,
    domains: domainPlans,
    sources: sourcePlans,
    topics: topicPlans,
    counts: {
      domains: count(entries, 'domain'),
      sources: count(entries, 'source'),
      topics: count(entries, 'topic')
    }
  }
}

/** Plan against the same snapshot used to commit all configuration changes. */
export function applyImport(store: Store, pack: SourcePack, now = Date.now()): ImportPlan {
  return store.transaction(() => {
    const plan = planImport(store, pack, now)
    for (const d of plan.domains) store.domains.upsert(d.domain)
    for (const s of plan.sources) store.sources.upsert(s.source)
    for (const t of plan.topics) {
      store.topics.upsert(t.topic)
      store.topics.setSources(t.topic.id, t.sourceIds)
    }
    return plan
  })
}
