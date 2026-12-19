import type { Entity, Item } from './types'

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

/** Use the same primary text for incremental links and historical rebuilds. */
export function entityMatcher(entities: Entity[]) {
  const rules = entities.map(({ id, aliases }) => ({ id, aliases: entityAliasPatterns(aliases) }))
  return (item: Pick<Item, 'title' | 'summary'>): string[] => {
    const text = `${item.title}\n${item.summary}`
    const ids: string[] = []
    for (const rule of rules) {
      if (rule.aliases.some((a) => a.test(text))) ids.push(rule.id)
    }
    return ids
  }
}
