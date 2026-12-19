import type { Store } from '../core/ports/store'
import type { Source } from '../core/domain/types'
import { parseSourceList } from './source-pack'

export function parseSeedSources(raw: unknown): Source[] {
  const sources = parseSourceList(raw)
  if (!sources.length) throw new Error('源配置为空')
  return sources.map((source) => ({ ...source, enabled: source.enabled ?? true, failStreak: 0 }))
}

/** Never overwrite user settings. Validate every seed before inserting any of them. */
export function seedSources(store: Store, raw: unknown): number {
  if (store.sources.list().length > 0) return 0
  const sources = parseSeedSources(raw)
  store.sources.upsertMany(sources)
  return sources.length
}
