/**
 * 实体记忆：公司/人物词表 + 本地倒排，不靠模型自由抽取。
 *
 * 第一版刻意用「固定词表 + 别名」：
 * - 可解释：为什么这条内容归到 OpenAI，能指到具体别名；
 * - 可重复：同样的输入永远得到同样的实体，不会每次模型编一个；
 * - 可扩展：以后可以由用户加实体，而不是只依赖内置名单。
 */
import type { Entity, EntityKind, Item } from '../core/domain/types'
import type { Store } from '../core/ports/store'

const SEEDED_KEY = 'entities.seeded.v1'
const INDEXED_KEY = 'entities.fullIndex.v1'

interface SeedEntity {
  id: string
  name: string
  kind: EntityKind
  aliases: string[]
}

export const SEED_ENTITIES: SeedEntity[] = [
  { id: 'openai', name: 'OpenAI', kind: 'company', aliases: ['OpenAI', 'Open AI'] },
  { id: 'anthropic', name: 'Anthropic', kind: 'company', aliases: ['Anthropic', 'Claude'] },
  { id: 'google-deepmind', name: 'Google DeepMind', kind: 'company', aliases: ['Google DeepMind', 'DeepMind'] },
  { id: 'google', name: 'Google', kind: 'company', aliases: ['Google', 'Gemini'] },
  { id: 'microsoft', name: 'Microsoft', kind: 'company', aliases: ['Microsoft', 'Azure'] },
  { id: 'nvidia', name: 'NVIDIA', kind: 'company', aliases: ['NVIDIA', 'Nvidia'] },
  { id: 'meta', name: 'Meta', kind: 'company', aliases: ['Meta', 'Llama'] },
  { id: 'xai', name: 'xAI', kind: 'company', aliases: ['xAI', 'Grok'] },
  { id: 'mistral', name: 'Mistral AI', kind: 'company', aliases: ['Mistral', 'Mistral AI'] },
  { id: 'cohere', name: 'Cohere', kind: 'company', aliases: ['Cohere'] },
  { id: 'deepseek', name: 'DeepSeek', kind: 'company', aliases: ['DeepSeek'] },
  { id: 'alibaba', name: 'Alibaba', kind: 'company', aliases: ['Alibaba', 'Qwen', '通义'] },
  { id: 'moonshot', name: 'Moonshot AI', kind: 'company', aliases: ['Moonshot', 'Kimi'] },
  { id: 'minimax', name: 'MiniMax', kind: 'company', aliases: ['MiniMax'] },
  { id: 'perplexity', name: 'Perplexity', kind: 'company', aliases: ['Perplexity'] },
  { id: 'huggingface', name: 'Hugging Face', kind: 'company', aliases: ['Hugging Face', 'HuggingFace'] },
  { id: 'figure', name: 'Figure AI', kind: 'company', aliases: ['Figure AI'] },
  { id: 'tesla', name: 'Tesla', kind: 'company', aliases: ['Tesla'] },
  { id: 'waymo', name: 'Waymo', kind: 'company', aliases: ['Waymo'] },
  { id: 'unitree', name: 'Unitree', kind: 'company', aliases: ['Unitree', '宇树'] },
  { id: 'physical-intelligence', name: 'Physical Intelligence', kind: 'company', aliases: ['Physical Intelligence', 'π0'] },
  { id: 'scale-ai', name: 'Scale AI', kind: 'company', aliases: ['Scale AI'] },
  { id: 'databricks', name: 'Databricks', kind: 'company', aliases: ['Databricks'] },
  { id: 'amazon', name: 'Amazon', kind: 'company', aliases: ['Amazon', 'AWS'] },
  { id: 'sam-altman', name: 'Sam Altman', kind: 'person', aliases: ['Sam Altman'] },
  { id: 'dario-amodei', name: 'Dario Amodei', kind: 'person', aliases: ['Dario Amodei'] },
  { id: 'demis-hassabis', name: 'Demis Hassabis', kind: 'person', aliases: ['Demis Hassabis'] },
  { id: 'jensen-huang', name: 'Jensen Huang', kind: 'person', aliases: ['Jensen Huang', '黄仁勋'] },
  { id: 'elon-musk', name: 'Elon Musk', kind: 'person', aliases: ['Elon Musk', '马斯克'] },
  { id: 'lex-fridman', name: 'Lex Fridman', kind: 'person', aliases: ['Lex Fridman'] },
  { id: 'dwarkesh-patel', name: 'Dwarkesh Patel', kind: 'person', aliases: ['Dwarkesh Patel', 'Dwarkesh'] },
  { id: 'andrej-karpathy', name: 'Andrej Karpathy', kind: 'person', aliases: ['Andrej Karpathy', 'Karpathy'] },
  { id: 'yann-lecun', name: 'Yann LeCun', kind: 'person', aliases: ['Yann LeCun', 'LeCun'] },
  { id: 'ilya-sutskever', name: 'Ilya Sutskever', kind: 'person', aliases: ['Ilya Sutskever'] },
  { id: 'mira-murati', name: 'Mira Murati', kind: 'person', aliases: ['Mira Murati'] },
  { id: 'satya-nadella', name: 'Satya Nadella', kind: 'person', aliases: ['Satya Nadella'] },
  { id: 'mark-zuckerberg', name: 'Mark Zuckerberg', kind: 'person', aliases: ['Mark Zuckerberg'] },
  { id: 'sundar-pichai', name: 'Sundar Pichai', kind: 'person', aliases: ['Sundar Pichai'] },
  { id: 'fei-fei-li', name: 'Fei-Fei Li', kind: 'person', aliases: ['Fei-Fei Li', '李飞飞'] },
  { id: 'andrew-ng', name: 'Andrew Ng', kind: 'person', aliases: ['Andrew Ng', '吴恩达'] }
]

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Entity indexing and watch targets share the same ASCII word boundaries. */
export function entityAliasPatterns(aliases: string[]): RegExp[] {
  return aliases.map((a) => a.trim()).filter(Boolean).map((alias) =>
    /^[A-Za-z0-9 .+-]+$/.test(alias)
      ? new RegExp(`(?<![A-Za-z0-9])${escapeRe(alias)}(?![A-Za-z0-9])`, 'i')
      : new RegExp(escapeRe(alias))
  )
}

function matcher(entities: Entity[]) {
  const rules = entities.map(({ id, aliases }) => ({ id, aliases: entityAliasPatterns(aliases) }))
  return (text: string): string[] => {
    const ids: string[] = []
    for (const rule of rules) {
      if (rule.aliases.some((a) => a.test(text))) ids.push(rule.id)
    }
    return ids
  }
}

export function matchEntityIds(text: string, entities: Entity[]): string[] {
  return matcher(entities)(text)
}

export function seedEntities(store: Store): number {
  if (store.settings.get<boolean>(SEEDED_KEY) === true) return 0
  const now = Date.now()
  for (const def of SEED_ENTITIES) {
    store.entities.upsert({
      id: def.id,
      name: def.name,
      kind: def.kind,
      aliases: def.aliases,
      createdAt: now,
      updatedAt: now
    })
  }
  store.settings.set(SEEDED_KEY, true)
  return SEED_ENTITIES.length
}

function indexBatches(
  store: Store,
  entities: Entity[],
  batches: Iterable<Array<Pick<Item, 'id' | 'title' | 'summary'>>>
): number {
  if (entities.length === 0) return 0
  const match = matcher(entities)
  let linked = 0
  for (const batch of batches) {
    const groups = new Map<string, string[]>()
    for (const item of batch) {
      for (const id of match(`${item.title}\n${item.summary}`)) {
        const ids = groups.get(id) ?? []
        ids.push(item.id)
        groups.set(id, ids)
      }
    }
    for (const [entityId, ids] of groups) {
      store.entities.link(entityId, ids)
      linked += ids.length
    }
  }
  return linked
}

/** 增量补充本轮采集的条目。 */
export function indexEntityItems(store: Store, itemIds: string[]): number {
  const items = itemIds.map((id) => store.items.get(id)).filter((x): x is Item => Boolean(x))
  return indexBatches(store, store.entities.list(), [items])
}

export function rebuildEntityIndex(store: Store): number {
  return store.transaction(() => {
    store.entities.clearLinks()
    const linked = indexBatches(store, store.entities.list(), store.items.textBatches())
    store.settings.set(INDEXED_KEY, true)
    return linked
  })
}

/** 旧库即使已有倒排也可能只覆盖最近 5000 条，升级后只补一次。 */
export function bootstrapEntities(store: Store): number {
  const added = seedEntities(store)
  if (added > 0 || !store.settings.get<boolean>(INDEXED_KEY)) rebuildEntityIndex(store)
  return added
}

function saveEntity(store: Store, entity: Entity): void {
  store.transaction(() => {
    store.entities.upsert(entity)
    store.entities.clearLinks(entity.id)
    indexBatches(store, [entity], store.items.textBatches())
  })
}

export interface EntityInput {
  name: string
  kind: EntityKind
  aliases: string[]
}

function cleanAliases(name: string, aliases: string[]): string[] {
  return [...new Set([name, ...aliases.map((a) => a.trim()).filter(Boolean)])].slice(0, 30)
}

function makeEntityId(store: Store, name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  let id = `custom-${base || Date.now().toString(36)}`
  let n = 2
  while (store.entities.get(id)) id = `custom-${base || 'entity'}-${n++}`
  return id
}

export function createEntity(store: Store, input: EntityInput): { ok: boolean; entity?: Entity; error?: string } {
  const name = input.name.trim()
  if (name.length < 2 || name.length > 60) return { ok: false, error: '实体名需要 2–60 个字符' }
  if (store.entities.list().some((e) => e.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: '同名实体已存在' }
  }
  const now = Date.now()
  const entity: Entity = {
    id: makeEntityId(store, name),
    name,
    kind: input.kind,
    aliases: cleanAliases(name, input.aliases),
    createdAt: now,
    updatedAt: now
  }
  saveEntity(store, entity)
  return { ok: true, entity }
}

export function updateEntity(store: Store, id: string, input: EntityInput): { ok: boolean; entity?: Entity; error?: string } {
  const old = store.entities.get(id)
  if (!old) return { ok: false, error: '实体不存在' }
  const name = input.name.trim()
  if (name.length < 2 || name.length > 60) return { ok: false, error: '实体名需要 2–60 个字符' }
  if (store.entities.list().some((e) => e.id !== id && e.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: '同名实体已存在' }
  }
  const entity: Entity = {
    ...old,
    name,
    kind: input.kind,
    aliases: cleanAliases(name, input.aliases),
    updatedAt: Date.now()
  }
  saveEntity(store, entity)
  return { ok: true, entity }
}

