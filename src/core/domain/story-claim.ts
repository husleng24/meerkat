import type { Story, StoryEvidence, StoryWatch } from './types'
import { changePhase, clauses, phases, version, deployment, normalize, negative } from '../pipeline/change'
import { titleKey } from '../pipeline/text'
import { overlap, tokenize } from '../pipeline/text-match'
import { classifyClaim } from '../pipeline/claim'

const pending = /[?？]|计划|打算|拟于|准备|未经确认|将|预告|传出|传言|据悉|消息称|教程|解读|指南|回顾|\b(plans?|planning|upcoming|will|soon|to launch|to release|how to)\b/
const historical = /此前|先前|曾经|原先|过去仅|之前|\b(previously|formerly)\b/
const withdrawal = /撤回|撤销|下架|停止支持|不再支持|\b(retracts?|retracted|withdraws?|withdrawn|discontinued|no longer supports?)\b/
const selfWithdrawal = /(?:撤回|撤销)(?:了)?(?:本|这)(?:篇|条|份)?(?:文|公告|报道|消息|声明|通知)|(?:本文|本公告|本报道)(?:已|已被|现已)?(?:撤回|撤销)|\b(?:retracts?|withdraws?) this (?:article|report|announcement|statement)\b/
const restricted = /仅|只限|限于|限[内公]测|\b(?:only|limited to)\b/
const support = /支持|新增|可用|\b(supports?|supported|available)\b/
const release = /上线|发布|推出|\b(releases?|released|launch(?:es|ed)?)\b/
const actions = { completed: phases.completed, support, release }
const verbs = Object.keys(actions) as Array<keyof typeof actions>

function predicate(text: string) {
  return verbs.find((action) => actions[action].test(text))
}

function subjectParts(text: string) {
  return text.replace(selfWithdrawal, ' ').replace(version, ' ').replace(deployment, ' ').replace(negative, ' ')
    .replace(/\b(?:but |currently )?(?:only(?: in| for)?|limited to)\b/g, ' ')
    .replace(/快讯|计划|支持|正式版?|上线|推出|发布|版本|暂缓|提醒我|告诉我|我认为|公告|测试版?|公测|内测|进入|开放|试用|官方|登录|已经|目前|暂时|等待|如果|不再|停止|撤回|撤销|更正|完成|新增|增加|添加|重新|恢复|现已|可用|开源|灰度|下架|取消|修正|否认|确认/g, ' ')
    .replace(/\b(plans?|planning|will|upcoming|launch(?:es|ed)?|releases?|released|unveils?|now|available|officially|supports?|supported|version|is|it|to|not|yet|when|beta|preview|trial|stable|ga|no longer|withdraws?|withdrawn|completed?|already|does|has|the)\b/g, ' ')
    .match(/[a-z0-9]+|[\u4e00-\u9fff]+/g) ?? []
}

function subjects(parts: string[]) {
  const tokens = new Set<string>()
  // A leading brand can be a single letter. Keep the general search tokenizer unchanged.
  if (parts[0] && /^[a-z]$/.test(parts[0])) tokens.add(parts[0])
  for (const part of parts) for (const token of tokenize(part)) tokens.add(token)
  return tokens
}

function target(text: string) {
  const parts = subjectParts(text)
  return {
    actor: subjects(parts.slice(0, 1)), terms: subjects(parts),
    version: text.match(version)?.[1], scope: text.match(deployment)?.[0]
  }
}

function current(text: string) {
  return !historical.test(text) && !pending.test(text) && classifyClaim(text) === 'fact'
}

/** A product may precede the verb while its newly supported feature follows it. */
function actionObject(claim: string, subject: ReturnType<typeof target>, action: ReturnType<typeof predicate>) {
  const verb = action === 'support' && support.exec(claim)
  if (verb) {
    const after = claim.slice(verb.index + verb[0].length)
    const parts = subjectParts(after)
    const feature = parts.find(part => /^[a-z]/.test(part)) ?? parts.find(part => tokenize(part).size > 0)
    if (feature) return feature
  }
  // In constructions like "SAML support" the feature precedes the verb.
  const terms = [...subject.terms].filter(term => /^[a-z]/.test(term) && !subject.actor.has(term))
  return action === 'support' ? terms.at(-1) : terms[0]
}

/** A qualifier about another product, version or deployment cannot overturn the headline. */
function aboutHeadline(part: string, lead: ReturnType<typeof target>, revises: boolean) {
  const scope = part.match(deployment)?.[0]
  const partVersion = part.match(version)?.[1]
  if (scope && lead.scope && scope !== lead.scope) return false
  if (partVersion && lead.version && partVersion !== lead.version) return false
  if (revises) return subjectParts(part).every((word) => !/^[a-z]/.test(word) || lead.terms.has(word))
  const actor = part.match(/^[a-z][a-z0-9]*/)?.[0]
  return !actor || lead.terms.has(actor)
}

/** Only attach an explicit feature statement or a status to the headline.
 * A past trial, roadmap or separate milestone cannot lend the headline a phase. */
export function inspect(row: Pick<StoryEvidence, 'itemId' | 'title' | 'summary'>) {
  const headline = normalize(row.title)
  const [lead, ...others] = clauses(headline)
  if (!lead || !current(lead)) return
  let phase = changePhase(lead)
  if (phase === 'deferred' || (phase === 'negative' && phases.correction.test(lead))) return

  const subject = target(lead)
  let currentTarget = subject
  let claim = lead
  if (!phase || phase === 'release' || phase === 'restored') {
    for (const part of [...others, ...clauses(normalize(row.summary))]) {
      if (!current(part)) continue
      const next = changePhase(part)
      const revises = next === 'negative' || next === 'deferred' || next === 'correction' ||
        (next === 'trial' && restricted.test(part))
      const addsSupport = !support.test(claim) && support.test(part) && (!next || next === 'release')
      if (phase && !revises && !addsSupport) continue
      if (!phase && !next && !(support.test(part) && lead.includes('正式版'))) continue
      if (!aboutHeadline(part, currentTarget, !!phase && revises)) continue
      if (next === 'deferred' || (next === 'negative' && phases.correction.test(part))) return
      claim += ' ' + part
      currentTarget = target(claim)
      phase = revises ? next : phase ?? next ?? 'release'
      // A feature statement can itself be qualified by the following clause.
      if (phase !== 'release' && phase !== 'restored') break
    }
  }
  if (!phase || (claim.includes('自托管') && claim.includes('云端'))) return
  const action = predicate(claim)
  if (phase === 'negative' && (!action || phases.trial.test(claim))) return
  const retractsThisReport = phase === 'correction' && selfWithdrawal.test(claim)
  // Only the prefix names the withdrawing party. The suffix can specify a version or feature.
  const titleTerms = retractsThisReport
    ? target(lead.split(selfWithdrawal)[0]!.replace(/宣布/g, ' ')).terms
    : subject.terms
  return {
    ...currentTarget, itemId: row.itemId,
    object: retractsThisReport && action !== 'support' ? undefined : actionObject(claim, currentTarget, action),
    phase: phase === 'restored' ? 'release' : phase, restored: phase === 'restored',
    headline: titleKey(headline), titleTerms, action, withdrawn: withdrawal.test(claim),
    retractsThisReport,
    denied: phase === 'negative' || /否认|\b(denies|denied)\b/.test(claim)
  } as const
}
export type Fact = NonNullable<ReturnType<typeof inspect>>

const MIN_TOPIC_OVERLAP = 2 / 3

export type WatchTarget = Pick<Story, 'query' | 'aliases' | 'itemId'>
type Subject = Pick<Fact, 'actor' | 'terms'>

/** Plans and trials can belong to a story even when they do not meet its alert rule. */
export function evidenceSubject(row: StoryEvidence, fact?: Fact): Subject {
  if (fact) return { actor: fact.actor, terms: fact.terms }
  const { actor, terms } = target(normalize(row.title))
  if (row.summary) for (const term of subjects(subjectParts(normalize(row.summary)))) terms.add(term)
  return { actor, terms }
}

function contains(terms: Set<string>, required: Set<string>) {
  return overlap(terms, required) === required.size
}

/** Only a leading actor may identify a subject. Products or features mentioned
 * elsewhere in the original headline cannot substitute for the actor. */
function topicMatcher(story: WatchTarget) {
  const headline = normalize(story.query)
  const [lead = '', ...details] = clauses(headline)
  const feature = details.find((part) => /^(?:支持|新增|增加|添加|\bsupports?\b)/.test(part) && current(part))
  const query = feature ? lead + ' ' + feature : lead
  const { actor: entity, terms: focus } = target(query)
  const other = new Set([...focus].filter((t) => !entity.has(t)))
  const mentioned = subjects(subjectParts(headline))
  const alternatives = story.aliases.map((alias) => subjects(subjectParts(normalize(alias))))
    .filter((terms) => terms.size > 0 && !contains(mentioned, terms))
  function matches(fact: Subject) {
    if (!focus.size) return false
    const named = entity.size > 0 && contains(fact.actor, entity)
    if (!named && !alternatives.some((a) => contains(fact.actor, a))) return false
    const required = named ? focus : other
    return overlap(required, fact.terms) >= required.size * MIN_TOPIC_OVERLAP &&
      [...required].every((word) => !/^[a-z]/.test(word) || fact.terms.has(word))
  }
  const identifiable = focus.size > 0 && (entity.size > 0 || alternatives.length > 0)
  return { ...story, scope: query.match(deployment)?.[0], matches, identifiable }
}

function matches(fact: Fact, goal: ReturnType<typeof target>) {
  return (!goal.version || fact.version === goal.version) && (!goal.scope || goal.scope === fact.scope) &&
    contains(fact.terms, goal.terms)
}

export function condition(input: string) {
  const text = normalize(input)
  const change = changePhase(text)
  if (change === 'negative' || change === 'deferred' || (text.includes('自托管') && text.includes('云端'))) return
  const goal = target(text)
  const restored = change === 'restored'
  const releaseGoal = /正式|\bstable\b/.test(text) || support.test(text)
  const phase = restored ? 'release' : change ?? (releaseGoal ? 'release' : undefined)
  if (!phase && !goal.terms.size && !goal.version && !goal.scope) return
  return { ...goal, phase, requiresSupport: phase === 'release' && support.test(text), restored, withdrawn: withdrawal.test(text) }
}

function fulfills(fact: Fact, goal: NonNullable<ReturnType<typeof condition>>): boolean {
  if (!matches(fact, goal) || (goal.phase && goal.phase !== fact.phase)) return false
  if ((goal.withdrawn && !fact.withdrawn) || (goal.restored && !fact.restored)) return false
  if (!goal.requiresSupport || fact.action === 'support') return true
  // A release of the named feature can establish availability. A release of
  // another object that mentions that feature cannot establish support.
  return fact.action === 'release' && [...fact.terms].every((term) => fact.actor.has(term) || goal.terms.has(term))
}

export function proposition(input: string) {
  const text = normalize(input).replace(/^我认为\s*/, '')
  const action = predicate(text)
  const goal = target(text)
  if (!action || !goal.terms.size || phases.trial.test(text) || !current(text)) return
  const denial = negative.exec(text)
  const beforeVerb = text.slice(0, Math.min(text.search(actions[action]), denial?.index ?? text.length))
  return { ...goal, actor: target(beforeVerb).actor, action, denied: !!denial || withdrawal.test(text) }
}

/** Apply the same interpretation to incoming evidence and all prior snapshots. */
export function compileWatch(targets: readonly WatchTarget[], watch: StoryWatch, judgment = '') {
  const constrained = watch.mode === 'condition' || !!watch.condition?.trim()
  const goal = constrained ? condition(watch.condition ?? '') : undefined
  const claim = watch.mode === 'counter' ? proposition(judgment) : undefined
  const matchers = targets.map(topicMatcher)
  const related = (subject: Subject) => matchers.some((entry) => entry.matches(subject))
  function targetFor(fact: Fact) {
    const bound = matchers.filter((entry) => entry.matches(fact))
    return bound.find((entry) => entry.scope === fact.scope) ?? bound[0]
  }
  // A change of scope must not sever the link between a correction and a prior alert.
  function qualifies(fact: Fact, target: ReturnType<typeof topicMatcher>): boolean {
    const expected = goal?.scope ?? claim?.scope ?? target.scope
    if (expected && fact.scope && expected !== fact.scope) return false
    if (constrained && (!goal || !fulfills(fact, goal))) return false
    if (watch.mode !== 'counter') return fact.phase !== 'negative'
    if (!claim || fact.phase === 'trial' || fact.action !== claim.action || !contains(fact.actor, claim.actor) ||
        !matches(fact, claim)) return false
    if (claim.denied) return fact.phase === 'release' || fact.phase === 'completed'
    return fact.denied || fact.withdrawn
  }
  const canEvaluate = matchers.some(entry => entry.identifiable) &&
    (!constrained || !!goal) && (watch.mode !== 'counter' || !!claim)
  return { canEvaluate, related, targetFor, qualifies }
}
