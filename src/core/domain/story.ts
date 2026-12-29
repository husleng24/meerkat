import type { ItemOrigins, Source, Story, StoryBasis, StorySubject, StoryUpdate, StoryWatch } from './types'
import type { Fact } from './story-claim'

/** Only a reviewed rule can explicitly permit tracking without the original sources. */
export type ItemWatchInput = {
  topicId: string
  itemId: string
} & ({ watch: 'quick'; allowUncovered?: never } | { watch: StoryWatch; allowUncovered?: boolean })

/** Only the coverage requirement changes when a user chooses critical sources. */
export function requiredSources(members: ItemOrigins[], critical?: string[]): Set<string> {
  return new Set(critical?.length ? critical : members.flatMap(member => member.sourceIds))
}

export function enabledTopicSources(sources: Source[], sourceIds: string[]): Source[] {
  const selected = new Set(sourceIds)
  return sources.filter(s => s.enabled && selected.has(s.id))
}

/** Reports with a different version or deployment cannot advance the same state. */
export function comparisonKey({ version, scope }: StorySubject): string {
  return JSON.stringify([version, scope])
}

/** Equivalent reports share a comparison candidate. Keep every distinction used by
 * the rules, including qualifiers that may matter only after a change of preference. */
export function factIndex(fact: Fact | undefined) {
  if (!fact) return null
  const terms = (tokens: Set<string>) => [...tokens].sort()
  const stateKey = JSON.stringify([
    terms(fact.actor), terms(fact.terms), terms(fact.titleTerms), fact.action, fact.object,
    fact.phase, fact.denied, fact.withdrawn, fact.restored, fact.retractsThisReport ? fact.itemId : null
  ])
  return { comparisonKey: comparisonKey(fact), stateKey }
}

/** Distinct facts from one report share a delivery but must survive independently. */
export function storyChangeKey({ evidence, targetId, subject }: Pick<StoryUpdate, 'evidence' | 'targetId' | 'subject'>): string {
  if (!subject) return evidence.itemId
  return JSON.stringify([evidence.itemId, targetId, subject.version, subject.scope, subject.action, subject.object])
}

export function storyUpdateKey(update: StoryUpdateInfo): string {
  return JSON.stringify([update.storyId, update.batchId, storyChangeKey(update)])
}

export type StoryUpdateInfo = Omit<StoryUpdate, 'basis'> & {
  basisStatus?: 'changed' | 'deleted' | 'unknown'
  /** Present status of a pending release, independent of its immutable evidence and read state. */
  releaseChange?: 'withdrawn' | 'corrected' | 'unknown'
}
export type StoryUpdateId = Pick<StoryUpdate, 'storyId' | 'batchId'> & { changeKey: string }
export type PendingStoryUpdate = StoryUpdateInfo & StoryUpdateId

/** Re-evaluate checks and past reminders even when a judgment was deleted outside tracking. */
export function basisStatus(basis: StoryBasis | undefined, current: StoryBasis): StoryUpdateInfo['basisStatus'] {
  if (!basis) return 'unknown'
  if (basis.ruleRevision !== current.ruleRevision) return 'changed'
  if (basis.judgmentRevision && !current.judgmentRevision) return 'deleted'
  if (basis.judgmentRevision !== current.judgmentRevision) return 'changed'
}

export function describeStoryUpdate({ basis, ...update }: StoryUpdate, current: StoryBasis): StoryUpdateInfo {
  const status = basisStatus(basis, current)
  return status ? { ...update, basisStatus: status } : update
}

/** A watch keeps its identity across pauses and archival. */
export function sameStoryTarget(story: Story, target: Pick<Story, 'topicId' | 'eventKey' | 'itemId' | 'productId'>): boolean {
  if (story.topicId !== target.topicId) return false
  if (target.productId || story.productId) return story.productId === target.productId
  if (target.eventKey) return story.eventKey === target.eventKey
  return !!target.itemId && !story.eventKey && story.itemId === target.itemId
}

export function isCurrentStory(story: Story, target: Pick<Story, 'topicId' | 'eventKey' | 'itemId' | 'productId'>): boolean {
  return story.status !== 'archived' && sameStoryTarget(story, target)
}
