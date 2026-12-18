import type { Story, StoryBasis, StorySubject, StoryUpdate } from './types'
import type { Fact } from './story-claim'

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

export type StoryUpdateInfo = Omit<StoryUpdate, 'basis'> & { basisStatus?: 'changed' | 'deleted' | 'unknown' }

/** Compare revisions at read time so deleting a judgment also affects old reminders. */
export function describeStoryUpdate({ basis, ...update }: StoryUpdate, current: StoryBasis): StoryUpdateInfo {
  if (!basis) return { ...update, basisStatus: 'unknown' }
  if (basis.ruleRevision !== current.ruleRevision) return { ...update, basisStatus: 'changed' }
  if (basis.judgmentRevision && !current.judgmentRevision) return { ...update, basisStatus: 'deleted' }
  if (basis.judgmentRevision !== current.judgmentRevision) return { ...update, basisStatus: 'changed' }
  return update
}

/** A watch keeps its identity across pauses and archival. */
export function sameStoryTarget(story: Story, target: Pick<Story, 'topicId' | 'eventKey' | 'itemId'>): boolean {
  if (story.topicId !== target.topicId) return false
  if (target.eventKey) return story.eventKey === target.eventKey
  return !!target.itemId && !story.eventKey && story.itemId === target.itemId
}

export function isCurrentStory(story: Story, target: Pick<Story, 'topicId' | 'eventKey' | 'itemId'>): boolean {
  return story.status !== 'archived' && sameStoryTarget(story, target)
}
