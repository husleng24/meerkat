export interface ChatContextSource {
  kind: 'brief' | 'previous' | 'items'
  label: string
  text: string
  structured?: boolean
}

export interface KeptSource {
  label: string
  /** Original body retained, excluding headings and markers. Empty bodies are complete. */
  ratio: number
}

export interface ChatContextResult {
  text: string
  sources: KeptSource[]
  estimatedTokens: number
  truncated: boolean
}

export const CONTEXT_BUDGET_TOKENS = 24_000
const CHARS_PER_TOKEN = 1.6

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

function omission(count: number): string {
  return `\n\n…（此处省略 ${count} 字，已按预算裁剪）…\n\n`
}

function clip(text: string, maxChars: number): { text: string; retained: number } {
  if (text.length <= maxChars) return { text, retained: text.length }
  const limit = Math.max(0, Math.floor(maxChars))
  if (limit <= 80) {
    const prefix = text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
    return { text: prefix, retained: prefix.length }
  }

  // Reserve the widest possible marker before splitting the remaining budget.
  const available = limit - omission(text.length).length
  const head = Math.floor(available * 0.7)
  const tail = available - head
  const prefix = text.slice(0, head).replace(/[\uD800-\uDBFF]$/, '')
  const suffix = text.slice(-tail).replace(/^[\uDC00-\uDFFF]/, '')
  const retained = prefix.length + suffix.length
  return { text: prefix + omission(text.length - retained) + suffix, retained }
}

export function clipText(text: string, maxChars: number): string {
  return clip(text, maxChars).text
}

/** The token estimate covers the entire message, including headings and separators. */
export function buildChatContext(
  sources: ChatContextSource[],
  budgetTokens = CONTEXT_BUDGET_TOKENS
): ChatContextResult {
  const total = Math.max(0, Math.floor(budgetTokens * CHARS_PER_TOKEN))
  const briefs = sources.filter((s) => s.kind === 'brief')
  const items = sources.filter((s) => s.kind === 'items')
  const previous = sources.filter((s) => s.kind === 'previous')
  const kept: KeptSource[] = []
  const parts: string[] = []

  function appendGroup(group: ChatContextSource[], budget: number): void {
    if (!group.length) return
    const perSource = Math.floor(budget / group.length)
    for (const { label, text } of group) {
      const heading = `${parts.length ? '\n\n' : ''}## ${label}\n`
      const clipped = clip(text, perSource - heading.length)
      if (heading.length <= perSource) parts.push(heading + clipped.text)
      kept.push({ label, ratio: text.length ? clipped.retained / text.length : 1 })
    }
  }

  // Absent groups leave their shares to the current brief.
  const previousBudget = previous.length ? Math.floor(total * 0.3) : 0
  const itemsBudget = items.length ? Math.floor(total * 0.15) : 0
  appendGroup(briefs, total - previousBudget - itemsBudget)
  appendGroup(items, itemsBudget)
  appendGroup(previous, previousBudget)

  const text = parts.join('')
  return { text, sources: kept, estimatedTokens: estimateTokens(text), truncated: kept.some((s) => s.ratio < 1) }
}
