/** Profile resolution and template rendering are shared by preview and composition. */
import type { Store } from '../core/ports/store'
import type { PromptEvaluation, PromptTrial, SelectionPolicy, Topic } from '../core/domain/types'

export const BUILTIN_PROMPT_ID = 'builtin'

export const PROMPT_VARIABLES = ['{topic}', '{date}', '{weekday}', '{editorialFocus}'] as const

export interface PromptVars {
  topic: string
  date: string
  weekday: string
  editorialFocus?: string
}

export function promptTextForTopic(store: Store, topic: Topic, fallback: string): string {
  if (!topic.promptProfileId) return fallback
  return store.prompts.get(topic.promptProfileId)?.systemMd ?? fallback
}

/** Preview leaves selection placeholders intact. Inserted values are always literal. */
export function renderPromptTemplate(
  md: string,
  vars: PromptVars,
  selection?: { targetMin: number; targetMax: number; bucketList: string }
): string {
  const values: Record<string, string> = {
    '{topic}': vars.topic,
    '{date}': vars.date,
    '{weekday}': vars.weekday,
    '{editorialFocus}': vars.editorialFocus?.trim() || '（未设置，按通用编辑标准）'
  }
  if (selection) {
    values['{targetMin}'] = String(selection.targetMin)
    values['{targetMax}'] = String(selection.targetMax)
    values['{bucketList}'] = selection.bucketList
  }
  return md.replace(/\{[a-zA-Z]+\}/g, (placeholder) => values[placeholder] ?? placeholder)
}

/** Advisory checks only. */
export function promptWarnings(md: string): string[] {
  const out: string[] = []
  if (!md.trim()) out.push('提示词不能为空')
  if (!md.includes('{topic}')) out.push('缺少 {topic}，标题不会带主题名')
  if (!md.includes('{editorialFocus}')) out.push('缺少 {editorialFocus}，主题的编辑重点不会生效')
  if (!/三句话速览/.test(md)) out.push('没有要求「三句话速览」，简报结构可能不完整')
  if (!/链接/.test(md)) out.push('没有链接约束，模型可能编造 URL（代码仍会校验）')
  return out
}

export interface PromptTrialInput {
  topicId: string
  systemMd?: string
  profileId: string
  profileVersion: number
  selectionPolicy?: SelectionPolicy
}

export interface PromptTrialResult extends Pick<PromptEvaluation, 'topicId' | 'profileId' | 'profileName' | 'profileVersion' | 'metrics'> {
  trialId: string
  trial: PromptTrial
  markdown: string
  model: string
  degraded: boolean
  issues: string[]
}

export interface TrialRating {
  trialId: string
  rating: number
  notes?: string
}
