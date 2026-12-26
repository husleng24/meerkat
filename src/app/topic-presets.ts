/**
 * Declarative built-in topics.
 *
 * Presets are seeded once and never overwrite user data. They are deliberately
 * separate from source packs: a pack is imported by the user and may replace a
 * topic's membership, while a preset only creates what is missing.
 */
import type { Store } from '../core/ports/store'
import type { Source } from '../core/domain/types'
import { DEFAULT_SCHEDULE } from './schedule'
import { parseSourceList, type PackSource } from './source-pack'
import { subscriptionKey } from './source-edit'
import { topicNameError } from './topics'

export const TOPIC_PRESETS_FORMAT = 'meerkat/topic-presets'
export const TOPIC_PRESETS_VERSION = 1

const MAX_PRESETS = 100
const MAX_PRESET_SOURCES = 500

export interface TopicPreset {
  id: string
  name: string
  domainId: string
  enabled: boolean
  hour: number
  minute: number
  editorialFocus?: string
  seededKey: string
  sourceIds: string[]
  sources: PackSource[]
}

export interface TopicPresetFile {
  format: typeof TOPIC_PRESETS_FORMAT
  version: typeof TOPIC_PRESETS_VERSION
  presets: TopicPreset[]
}

export interface TopicPresetSeedResult {
  createdTopics: number
  createdSources: number
  /** Presets handled without creating a topic: existing id/name or no usable domain. */
  skipped: string[]
}

function fail(message: string): never {
  throw new Error(message)
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${label} 必须是对象`)
  return value as Record<string, unknown>
}

function str(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || value.trim().length === 0) fail(`${label} 必须是非空字符串`)
  if (value.length > max) fail(`${label} 超过 ${max} 字符`)
  return value
}

function optStr(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined) return undefined
  return str(value, label, max)
}

function optBool(value: unknown, label: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') fail(`${label} 必须是布尔值`)
  return value
}

function optInt(value: unknown, label: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    fail(`${label} 必须是 ${min}–${max} 的整数`)
  }
  return value as number
}

export function parseTopicPresets(raw: unknown): TopicPresetFile {
  const root = record(raw, '预置主题文件')
  if (root['format'] !== TOPIC_PRESETS_FORMAT) fail('不是 Meerkat topic presets 文件')
  if (root['version'] !== TOPIC_PRESETS_VERSION) {
    fail(`不支持的预置主题版本：${String(root['version'])}`)
  }
  if (!Array.isArray(root['presets']) || root['presets'].length > MAX_PRESETS) {
    fail(`presets 必须是数组且不超过 ${MAX_PRESETS} 项`)
  }

  const seenIds = new Set<string>()
  const seenNames = new Set<string>()
  const seenKeys = new Set<string>()
  const presets = (root['presets'] as unknown[]).map((value, i): TopicPreset => {
    const r = record(value, `presets[${i}]`)
    const id = str(r['id'], `presets[${i}].id`, 40)
    const name = str(r['name'], `presets[${i}].name`, 30)
    if (seenIds.has(id)) fail(`预置主题 id 重复：${id}`)
    if (seenNames.has(name)) fail(`预置主题名称重复：${name}`)
    seenIds.add(id)
    seenNames.add(name)

    if (!Array.isArray(r['sourceIds']) || r['sourceIds'].length === 0 || r['sourceIds'].length > MAX_PRESET_SOURCES) {
      fail(`presets[${i}].sourceIds 必须是非空数组且不超过 ${MAX_PRESET_SOURCES} 项`)
    }
    const sourceIds = (r['sourceIds'] as unknown[]).map((v, j) =>
      str(v, `presets[${i}].sourceIds[${j}]`, 80)
    )
    if (new Set(sourceIds).size !== sourceIds.length) fail(`presets[${i}].sourceIds 有重复`)

    const sources = parseSourceList(r['sources'] ?? [])
    const defined = new Set(sources.map((s) => s.id))
    for (const sid of sourceIds) {
      if (!defined.has(sid)) fail(`预置主题「${name}」引用了未定义的源：${sid}`)
    }

    const seededKey = optStr(r['seededKey'], `presets[${i}].seededKey`, 100) ?? `topics.presetSeeded.${id}`
    if (seenKeys.has(seededKey)) fail(`预置主题 seededKey 重复：${seededKey}`)
    seenKeys.add(seededKey)

    const editorialFocus = optStr(r['editorialFocus'], `presets[${i}].editorialFocus`, 200)
    return {
      id,
      name,
      domainId: optStr(r['domainId'], `presets[${i}].domainId`, 40) ?? 'ai',
      enabled: optBool(r['enabled'], `presets[${i}].enabled`) ?? true,
      hour: optInt(r['hour'], `presets[${i}].hour`, 0, 23) ?? DEFAULT_SCHEDULE.hour,
      minute: optInt(r['minute'], `presets[${i}].minute`, 0, 59) ?? DEFAULT_SCHEDULE.minute,
      ...(editorialFocus !== undefined ? { editorialFocus } : {}),
      seededKey,
      sourceIds,
      sources
    }
  })

  return { format: TOPIC_PRESETS_FORMAT, version: TOPIC_PRESETS_VERSION, presets }
}

/**
 * Seed each preset at most once.
 *
 * Source definitions reuse an existing source by subscription first (channel
 * or URL), then by id. Existing source settings are never changed. A topic
 * whose id or name already exists is left alone, and its preset is marked as
 * handled so later launches do not keep trying.
 */
export function seedTopicPresets(store: Store, file: TopicPresetFile, now = Date.now()): TopicPresetSeedResult {
  let createdTopics = 0
  let createdSources = 0
  const skipped: string[] = []

  for (const preset of file.presets) {
    if (store.settings.get<boolean>(preset.seededKey) === true) continue

    if (store.topics.get(preset.id) || topicNameError(preset, store.topics.list())) {
      store.settings.set(preset.seededKey, true)
      skipped.push(preset.id)
      continue
    }

    const domainId = store.domains.get(preset.domainId)?.id ??
      store.domains.get('ai')?.id ??
      store.domains.list()[0]?.id
    if (!domainId) {
      skipped.push(preset.id)
      continue
    }

    const addedSources = store.transaction(() => {
      const bySubscription = new Map<string, string>()
      for (const existing of store.sources.list()) {
        const key = subscriptionKey(existing)
        if (key && !bySubscription.has(key)) bySubscription.set(key, existing.id)
      }

      const actualIds = new Map<string, string>()
      let made = 0
      for (const def of preset.sources) {
        const key = subscriptionKey(def)
        const hit = (key ? bySubscription.get(key) : undefined) ?? (store.sources.get(def.id) ? def.id : undefined)
        if (hit) {
          actualIds.set(def.id, hit)
          continue
        }
        const source: Source = {
          ...def,
          enabled: def.enabled ?? true,
          failStreak: 0,
          createdAt: now,
          updatedAt: now
        }
        store.sources.upsert(source)
        actualIds.set(def.id, source.id)
        made++
      }

      const ids = [...new Set(preset.sourceIds.map((id) => actualIds.get(id)))]
      if (ids.some((id) => id === undefined)) {
        throw new Error(`预置主题「${preset.name}」缺少源定义`)
      }

      store.topics.upsert({
        id: preset.id,
        name: preset.name,
        domainId,
        enabled: preset.enabled,
        hour: preset.hour,
        minute: preset.minute,
        ...(preset.editorialFocus ? { editorialFocus: preset.editorialFocus } : {}),
        createdAt: now,
        updatedAt: now
      })
      store.topics.setSources(preset.id, ids as string[])
      store.settings.set(preset.seededKey, true)
      return made
    })

    createdTopics += 1
    createdSources += addedSources
  }

  return { createdTopics, createdSources, skipped }
}
