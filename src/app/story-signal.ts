import type { StoryEvidence, StorySubject, StoryUpdate, StoryWatch } from '../core/domain/types'
import { comparisonKey } from '../core/domain/story'
import { compileWatch, inspect, type Fact, type WatchTarget } from '../core/domain/story-claim'
import { labels } from './story-claim'
import { overlap } from '../core/pipeline/text-match'

export interface ProgressContext {
  targets: readonly WatchTarget[]
  watch: StoryWatch
  judgment?: string
}

export interface ProgressHistory {
  known: readonly StoryEvidence[]
  prior?: ReadonlyMap<string, StoryEvidence>
  history?: readonly StoryUpdate[]
  readFact?: typeof inspect
}

type Signal = Pick<StoryUpdate, 'kind' | 'reason' | 'previous' | 'targetId' | 'subject'>
type Rules = ReturnType<typeof compileWatch>
type State = { fact: Fact; evidence: StoryEvidence; target: WatchTarget }
type Assessment =
  | { kind: 'unrelated' | 'unchanged' | 'repeat' | 'belowThreshold'; signal?: never }
  | { kind: 'progress'; signal: Signal }
type AssessProgress = (evidence: StoryEvidence, fact?: Fact) => Assessment

function similar(a: Set<string>, b: Set<string>) {
  const common = overlap(a, b)
  return common > 0 && common >= Math.min(a.size, b.size) * 0.75 && common >= Math.max(a.size, b.size) * 0.5
}

function sameSubject(current: Fact, prior: Fact): boolean {
  if (prior.version !== current.version || prior.scope !== current.scope) return false
  // A correction of feature support must not retract the general release.
  if (current.action && prior.action && current.action !== prior.action &&
      (current.phase === 'correction' || prior.phase === 'correction')) return false
  if (prior.object !== current.object && ((prior.object && current.object) || (prior.action && current.action))) return false
  if (prior.phase === 'release' && current.phase === 'release' && prior.action !== current.action &&
      !similar(prior.terms, current.terms)) return false
  if (current.itemId === prior.itemId || (current.headline && current.headline === prior.headline)) return true
  return similar(prior.titleTerms, current.titleTerms) || similar(prior.terms, current.terms)
}

/** Publication orders reports. An edit at the same address can retain the original date.
 * Without a reliable order, a plain repost cannot undo a withdrawal. */
function advances(before: State, next: State): boolean {
  const from = before.fact
  const to = next.fact
  const prior = before.evidence.publishedAt
  const current = next.evidence.publishedAt
  if (prior !== undefined && current !== undefined && current < prior) return false
  if (from.phase === to.phase) {
    // Details may establish a narrower rule. Ordinary reprints must not erase them.
    if (from.restored !== to.restored) return to.restored
    if (from.withdrawn !== to.withdrawn) return to.withdrawn
    return to.terms.size > from.terms.size && overlap(from.terms, to.terms) === from.terms.size
  }
  if (from.phase === 'release' && to.phase === 'trial') return false
  if (from.phase === 'correction' && (to.phase === 'release' || to.phase === 'trial')) return to.restored
  return true
}

function describe(before: StoryEvidence | undefined, current: StoryEvidence, fallback: string) {
  if (!before) return fallback
  return before.title === current.title && before.summary ? before.title + ' · ' + before.summary : before.title
}

function subjectOf({ version, scope, action, object }: Fact): StorySubject {
  return { version, scope, action, object }
}

/** A self-retraction may omit dimensions only when its own report has one possible subject. */
function resolveSubject(fact: Fact, evidence: StoryEvidence, notified: State[], saved?: StorySubject): Fact | undefined {
  if (!fact.retractsThisReport) return fact
  // Ingested URLs are canonical. The article id also includes the mutable title.
  if (!evidence.url) return
  const version = saved?.version ?? fact.version
  const scope = saved?.scope ?? fact.scope
  const candidates = notified.filter(({ fact: original, evidence: report }) =>
    report.url === evidence.url && original.phase !== 'correction' &&
    (!version || original.version === version) && (!scope || original.scope === scope) &&
    (!fact.object || original.object === fact.object) &&
    overlap(fact.titleTerms, original.terms) === fact.titleTerms.size
  )
  // Without source attribution, a title change cannot be verified.
  const match = candidates.findLast(({ evidence: report }) => evidence.sourceId
    ? report.sourceId === evidence.sourceId
    : report.itemId === evidence.itemId)
  if (!match || candidates.some(row => row.target !== match.target || !sameSubject(row.fact, match.fact))) return
  const { actor, terms, titleTerms, headline } = match.fact
  return { ...fact, ...subjectOf(match.fact), actor, terms, titleTerms, headline }
}

/** An accepted observation can be silent. A stale or unrelated observation
 * must not overwrite the baseline used to judge the next revision. */
export function progressTracker({ targets, watch, judgment }: ProgressContext) {
  const rules = compileWatch(targets, watch, judgment)
  return {
    canEvaluate: rules.canEvaluate,
    related: rules.related,
    compare: (history: ProgressHistory) => compare(watch, rules, history)
  }
}

function compare(
  watch: StoryWatch,
  { targetFor, qualifies }: Rules,
  { known, prior, history = [], readFact = inspect }: ProgressHistory
): AssessProgress {
  const scopes = new Map<string, { current: State[]; notified: State[] }>()
  const notified: State[] = []
  const latest = new Map<WatchTarget, StoryEvidence>()
  const byId = prior ?? new Map(known.map((e) => [e.itemId, e]))
  const saved = [
    ...history.map((update) => ({ evidence: update.evidence, update })),
    ...known.map((evidence) => ({ evidence, update: undefined }))
  ].reverse().sort((a, b) => (a.evidence.observedAt ?? 0) - (b.evidence.observedAt ?? 0))

  // Fuzzy comparisons only apply inside the same version and deployment.
  function scope(fact: Fact) {
    const key = comparisonKey(fact)
    let group = scopes.get(key)
    if (!group) {
      group = { current: [], notified: [] }
      scopes.set(key, group)
    }
    return group
  }

  function remember(state: State) {
    notified.push(state)
    scope(state.fact).notified.push(state)
    latest.set(state.target, state.evidence)
  }

  function advance(next: State) {
    const states = scope(next.fact).current
    const index = states.findIndex((s) => s.target === next.target && sameSubject(next.fact, s.fact))
    const before = states[index]
    if (before && !advances(before, next)) return
    if (before) states[index] = next
    else states.push(next)
    return { before }
  }

  for (const row of saved) {
    const raw = readFact(row.evidence)
    const fact = raw && resolveSubject(raw, row.evidence, notified, row.update?.subject)
    const target = fact && targetFor(fact)
    if (!fact || !target) continue
    const state = { fact, evidence: row.evidence, target }
    // A previous notification can be corrected even if it no longer meets the current rule.
    if (row.update) remember(state)
    advance(state)
  }

  return (evidence, raw = readFact(evidence)) => {
    const fact = raw && resolveSubject(raw, evidence, notified)
    const target = fact && targetFor(fact)
    if (!fact || !target) return { kind: 'unrelated' }
    const last = scope(fact).notified.findLast((s) => s.target === target && sameSubject(fact, s.fact))
    const corrected = fact.phase === 'correction' && last && last.fact.phase !== 'correction'
    const next = { evidence, fact, target }
    // Observe the transition even when the user only asked for the opposite direction.
    const transition = advance(next)
    if (!transition) return { kind: 'unchanged' }
    const priorFact = transition.before?.fact
    const repeated = priorFact?.phase === fact.phase && qualifies(priorFact, target)
    if (!corrected && repeated) return { kind: 'repeat' }
    if (!corrected && !qualifies(fact, target)) return { kind: 'belowThreshold' }
    const before = corrected ? last.evidence : transition.before?.evidence ??
      (fact.phase === 'correction' ? undefined : byId.get(evidence.itemId) ?? latest.get(target))
    const previous = describe(before, evidence, target.query)
    remember(next)
    const subject = subjectOf(corrected ? last.fact : fact)
    const signal = { ...describeChange(watch, fact, previous, !!corrected), targetId: target.itemId, subject }
    return { kind: 'progress', signal }
  }
}

function describeChange(watch: StoryWatch, fact: Fact, previous: string, corrected: boolean): Signal {
  if (corrected) return { kind: 'correction', previous, reason: '后续报道出现更正或撤回，请核对原提醒' }
  if (watch.mode === 'condition') {
    return { kind: 'condition', previous, reason: '符合等待条件，报道提到' + labels[fact.phase] + '，请核对原文' }
  }
  if (watch.mode === 'counter') {
    return { kind: 'counter', previous, reason: '报道措辞可能与原判断相反，请核对' }
  }
  const kind = fact.phase === 'correction' ? 'correction' : 'progress'
  return { kind, previous, reason: '新报道提到' + labels[fact.phase] }
}
