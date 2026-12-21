/** Profile resolution and template rendering are shared by preview and composition. */
import type { Store } from '../core/ports/store'
import type { PromptEvaluation, PromptProfile, PromptTrial, SelectionPolicy, Topic } from '../core/domain/types'

export const BUILTIN_PROMPT_ID = 'builtin'
export const MAX_PROMPT_NAME_LENGTH = 40

export const PROMPT_VARIABLES = ['{topic}', '{date}', '{weekday}', '{editorialFocus}'] as const

export interface PromptVars {
  topic: string
  date: string
  weekday: string
  editorialFocus?: string
}

export function builtinPrompt(systemMd: string): PromptProfile {
  return { id: BUILTIN_PROMPT_ID, name: '内置 · 通用', version: 0, systemMd, createdAt: 0, updatedAt: 0 }
}

function boundPrompt(store: Store, topic: Topic): PromptProfile | undefined {
  return topic.promptProfileId ? store.prompts.get(topic.promptProfileId) : undefined
}

export function promptTextForTopic(store: Store, topic: Topic, fallback: string): string {
  return boundPrompt(store, topic)?.systemMd ?? fallback
}

interface PromptBase {
  topicId: string
  profileId: string
  profileVersion: number
}

export interface PromptSaveInput extends PromptBase {
  systemMd: string
  name?: string
  saveAs?: 'copy'
}

/** Textareas normalize Windows line breaks even when the user undoes an edit. */
export function samePromptText(a: string, b: string): boolean {
  return a === b || a.replace(/\r\n?/g, '\n') === b.replace(/\r\n?/g, '\n')
}

function availablePromptName(store: Store, base: string, label: string): string {
  const taken = new Set(store.prompts.list().map(p => p.name))
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? label : `${label} ${index}`
    // Imported topic names can exceed the editor limit. Keep the suffix and whole code points.
    const prefix = base.slice(0, MAX_PROMPT_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/, '')
    const name = prefix.trimEnd() + suffix
    if (!taken.has(name)) return name
  }
}

/** Save against the binding and revision the editor opened. A new profile and its binding commit together. */
export function saveTopicPrompt(
  store: Store, input: PromptSaveInput, builtin: string
): { ok: true; profile: PromptProfile } | { ok: false; error: string } {
  const { topicId, systemMd } = input
  if (!systemMd.trim()) return { ok: false, error: '提示词不能为空' }
  return store.transaction(() => {
    const topic = store.topics.get(topicId)
    if (!topic) return { ok: false, error: '主题不存在' }
    const current = boundPrompt(store, topic)
    const base = current ?? builtinPrompt(builtin)
    if (base.id !== input.profileId || base.version !== input.profileVersion) {
      return { ok: false, error: '主题风格已变更，请重新打开设置后再保存' }
    }
    const name = input.name?.trim() || current?.name
    if (current && input.saveAs !== 'copy') {
      if (current.name === name && samePromptText(current.systemMd, systemMd)) return { ok: true, profile: current }
      const profile = store.prompts.update(current.id, { name, systemMd })
      return profile ? { ok: true, profile } : { ok: false, error: '提示词不存在' }
    }
    if (!current && samePromptText(systemMd, builtin)) return { ok: false, error: '内置模板尚未修改' }

    const now = Date.now()
    const profile = {
      id: `pp-${crypto.randomUUID()}`,
      name: name && name !== current?.name
        ? name
        : availablePromptName(store, current?.name ?? topic.name, current ? ' 副本' : ' 风格'),
      version: 1, systemMd, createdAt: now, updatedAt: now
    }
    store.prompts.create(profile)
    store.topics.upsert({ ...topic, promptProfileId: profile.id, updatedAt: now })
    return { ok: true, profile }
  })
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

export interface PromptTrialInput extends PromptBase {
  systemMd?: string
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
