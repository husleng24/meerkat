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

// Publication and product ownership only affect timeline links. Watch actors keep their own aliases.
const openaiSites = new Set([
  'openai.com', 'www.openai.com', 'developers.openai.com', 'platform.openai.com', 'help.openai.com', 'learn.chatgpt.com'
])
const anthropicSites = new Set([
  'anthropic.com', 'www.anthropic.com', 'institute.anthropic.com', 'docs.anthropic.com',
  'claude.com', 'www.claude.com', 'platform.claude.com'
])

function publisher(link: string) {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return
  }
  if (url.protocol !== 'https:' || url.username || url.password) return
  if (openaiSites.has(url.host)) return 'openai'
  if (anthropicSites.has(url.host)) return 'anthropic'
  // Issue and discussion authors need not belong to the repository owner.
  if (url.host !== 'github.com') return
  const repo = /^\/(openai|anthropics)\/[\w.-]+(?:\/releases(?:\/.*)?|\/?)$/i.exec(url.pathname)
  if (repo) return repo[1]!.toLowerCase() === 'openai' ? 'openai' : 'anthropic'
}

function mentionsOpenAIProduct(text: string): boolean {
  // A bare codex can be a manuscript; GPT alone can refer to disk partitioning.
  return /\b(?:chat ?gpt|gpt-\d+(?:\.\d+)?o?)\b/i.test(text) ||
    /\bcodex\b[ -]*(?:(?:cli|sdk|ide|coding|agent|app|cloud|desktop)\b|编程|代码助手|桌面版|插件)/i.test(text)
}

/** Match the same primary report during collection and historical rebuilds. */
export function entityMatcher(entities: Entity[]) {
  const rules = entities.map(({ id, name, kind, aliases }) => ({
    id,
    aliases: entityAliasPatterns(aliases),
    builtInCompany: kind === 'company' && name.toLowerCase() === id
  }))
  return (item: Pick<Item, 'title' | 'summary' | 'url'>): string[] => {
    const owner = publisher(item.url)
    const text = `${item.title}\n${item.summary}`
    const ids: string[] = []
    for (const rule of rules) {
      const related = rule.builtInCompany && (rule.id === owner || (rule.id === 'openai' && mentionsOpenAIProduct(text)))
      if (related || rule.aliases.some((a) => a.test(text))) ids.push(rule.id)
    }
    return ids
  }
}
