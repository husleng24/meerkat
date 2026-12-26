import { isProductTag, PRODUCTS, type ProductId, type ReleaseObservation } from './product'

export const conditions = {
  versions: '仅合并版本',
  'mcp-skills': 'MCP 服务器技能正式开放',
  'mcp-events': 'MCP 服务器事件订阅正式开放',
  custom: '自定义条件（手工核对）'
}
export const dispositions = { retest: '安排重测', wait: '继续等', dismiss: '无需处理' }
export type Disposition = keyof typeof dispositions

export interface Preference {
  version: string
  environment: string
  condition: keyof typeof conditions
  requirement: string
}
export const defaultPreference: Preference = { version: '', environment: '', condition: 'versions', requirement: '' }

export interface Assessment {
  state: 'met' | 'unknown' | 'counter' | 'manual' | 'none'
  reason: string
  evidence?: { tag: string; url: string; quote: string }
}

export interface BasisChange {
  tag: string
  url: string
  kind: 'edited' | 'withdrawn' | 'corrected' | 'unavailable'
  quote: string
  observedAt?: number
  truncated?: boolean
}

export interface ProductAction {
  storyId: string
  productId: ProductId
  at: number
  disposition: Disposition
  note: string
  preference: Preference
  assessment: Assessment
  /** Older snapshots may only have the rule's excerpt or links. */
  basis?: { releaseId: string; tag: string; url: string; quote: string; observedAt: number; publishedAt?: number; truncated?: boolean; manual: boolean }
  throughBatchId?: number
  sources: { tag: string; url: string }[]
}

export interface RecheckStore {
  /** Changes on each successful preference or action write, including identical content. */
  revision(id: string): string
  preference(id: string): Preference | undefined
  configure(id: string, preference: Preference): void
  record(action: ProductAction): void
  latest(id: string): ProductAction | undefined
  /** First use of each public reference, excluding private preferences and notes. */
  citations(id: string): Array<{ url: string; at: number }>
  between(start: number, until: number): ProductAction[]
}

export function official(product: ProductId, row: ReleaseObservation): boolean {
  return row.phase === 'stable' && isProductTag(product, row.tag) &&
    row.url === 'https://github.com/' + PRODUCTS[product].repo + '/releases/tag/' + row.tag
}

const skills = /\b(?:skills? from MCP servers?|MCP server skills?)\b|(?:(?:来自|由)\s*)?MCP\s*服务器(?:提供的|的)?技能/i
const events = /\b(?:(?:subscribing to |subscriptions? to )?events? from MCP servers?|MCP server event subscriptions?|event subscriptions? (?:for|to) MCP servers?)\b|MCP\s*服务器事件订阅/i
const restriction = /\b(?:only|beta|preview|experimental|limited|except|restricted|not|withdrawn|retracted|deprecated|correction|erratum)\b|仅限|测试|内测|部分|实验|预览|更正|勘误|撤回|下架/i

/** Validate the whole assertion around the named feature. Never discard a scope
 * qualifier unless it explicitly includes every plan or user. */
function declaresAvailability(quote: string, subject: RegExp): boolean {
  const line = quote.replace(/\s+/g, ' ').replace(/[。.!！]$/, '')
  const match = subject.exec(line)
  if (!match) return false
  const before = line.slice(0, match.index).trim()
  const after = line.slice(match.index + match[0].length).trim()
  if (match[0].includes('服务器')) {
    if (!after) return /^(?:自本版起[，,])?(?:全体|所有)用户均可正式使用$/.test(before)
    return !before && /^(?:现已|已)?正式(?:开放|可用|上线)(?:[，,](?:面向(?:全体|所有)用户开放|(?:全体|所有)用户均可使用))?$/.test(after)
  }
  // Availability of the event stream does not prove subscriptions are supported.
  if (before || /^events? from /i.test(match[0])) return false
  const announcement = after.replace(/ (?:on (?:all plans|every plan)|(?:for|to) all users)$/i, '')
  return /^(?:(?:are|is) (?:now )?generally available|(?:have|has) reached general availability)$/i.test(announcement)
}

/** Only a standalone, explicit declaration can satisfy a supported condition.
 * Conflicting statements in the same release require manual verification. */
export function assessCondition(
  product: ProductId, records: ReleaseObservation[], preference: Preference, gap: boolean
): Assessment {
  const { condition, environment, requirement } = preference
  if (condition === 'versions') return { state: 'none', reason: '只汇总版本，不推断个人影响。' }
  if (gap) return { state: 'unknown', reason: '官方资料不完整，条件尚未证实。请在检查恢复后复核。' }
  if (condition === 'custom' || product !== 'claude-code') {
    return { state: 'manual', reason: '请对照官方原文手工核实条件。' }
  }
  const subject = condition === 'mcp-skills' ? skills : events
  const candidates = records.filter(row => official(product, row)).sort((a, b) =>
    (b.publishedAt ?? b.observedAt) - (a.publishedAt ?? a.observedAt))
  for (const row of candidates) {
    // Keep paragraphs and sub-list qualifications with the announcement they scope.
    const claims: string[] = []
    let heading = ''
    let limited = false
    let precedingSubject = false
    for (const raw of row.summary.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line) continue
      if (/^#+\s/.test(line)) {
        heading = line
        precedingSubject = false
      } else if (subject.test(line)) {
        claims.push(line.replace(/^[-*•]\s+/, ''))
        limited ||= restriction.test(heading)
        precedingSubject = true
      } else if (skills.test(line) || events.test(line)) {
        precedingSubject = false
      } else if (!precedingSubject && restriction.test(line) && !/^[-*•]\s+/.test(line)) {
        heading = line
      } else if (precedingSubject) {
        const nested = /^\s+[-*•]\s/.test(raw)
        if (nested || restriction.test(line) || /^(?:this feature|此功能)/i.test(line)) limited = true
        const separate = /^[-*•]\s+/.test(line) || /^(?:read|see) .*(?:guide|docs|documentation)\b/i.test(line)
        if (!separate) limited = true
        if (separate && !nested) precedingSubject = false
      }
    }
    if (!claims.length) continue
    const counter = claims.find(s => /withdrawn|no longer available|retracted|撤回|停止提供|下架/i.test(s))
    const quote = counter ?? claims[0]!
    const evidence = { tag: row.tag, url: row.url, quote: quote.slice(0, 500) }
    if (counter) {
      return { state: 'counter', evidence, reason: '发现可能的反证，请核对原文和之前的选择。' }
    }
    if (limited || claims.length !== 1 || !declaresAvailability(quote, subject) || restriction.test(row.title)) {
      return { state: 'unknown', evidence, reason: '已发版，尚不能确认该功能正式开放。' }
    }
    if (environment.trim() || requirement.trim()) {
      return { state: 'unknown', evidence, reason: '官方已宣布正式可用。指定环境或额外要求尚未证实。' }
    }
    return { state: 'met', evidence, reason: '官方已宣布正式可用，值得重测。实际部署仍需验证。' }
  }
  return { state: 'unknown', reason: '尚未找到该功能的正式开放声明。' }
}

/** Release chronology drives alerts. Numeric comparison is for the user's reference only. */
export function numericVersion(value: string): number[] | undefined {
  const version = value.trim().replace(/^(?:rust-)?v/i, '')
  return /^\d{1,8}\.\d{1,8}(?:\.\d{1,8})?$/.test(version) ? version.split('.').map(Number) : undefined
}

export function aboveVersion(row: ReleaseObservation, version: string): boolean {
  const target = numericVersion(version)
  const current = numericVersion(row.tag)
  if (!target || !current) return false
  for (let i = 0; i < 3; ++i) {
    const diff = (current[i] ?? 0) - (target[i] ?? 0)
    if (diff) return diff > 0
  }
  return false
}
