import type { Store } from '../core/ports/store'
import type { Item, Story, StoryCheck, StoryEvidence, StoryUpdate } from '../core/domain/types'
import { storyChangeKey } from '../core/domain/story'
import { evidenceSubject, inspect } from '../core/domain/story-claim'
import { progressTracker } from './story-signal'
import { storyJudgment, storyTargets } from './story-target'
import { checkProduct } from './product-check'
import { watchCheck } from './story-coverage'

export interface StoryBatch {
  topicId: string
  /** Batch start identifies replays. Observation time controls eligibility. */
  now: number
  observedAt?: number
  /** A shared scan can advance independently of this topic's watches, even with zero releases. */
  releaseScanCommitted?: boolean
  itemIds: string[]
  sourceStats?: { sourceId?: string; name: string; ok: boolean; note?: string }[]
}

interface Candidate {
  item: Item & { changedAt: number }
  text: string
  evidence: StoryEvidence
  fact: ReturnType<typeof inspect>
  subject: ReturnType<typeof evidenceSubject>
}

interface Matches {
  added: Item[]
  updates: StoryUpdate[]
  outcome: StoryCheck['outcome']
}

// Use the strongest observation regardless of the order in which sources returned.
const priority = ['progress', 'belowThreshold', 'insufficient', 'unchanged'] as const

function keywordMatcher(story: Story) {
  const aliases = story.aliases.map((a) => a.trim().toLowerCase()).filter((a) => a.length >= 2)
  return ({ text }: Candidate) => aliases.some((alias) => text.includes(alias))
}

/** Order independent of fetch completion. A correction wins an unresolved time tie. */
function candidatesFor(store: Store, batch: StoryBatch, readFact: typeof inspect): Candidate[] {
  if (batch.sourceStats && !batch.sourceStats.some((s) => s.ok)) return []
  const sources = new Map(store.sources.list().map((s) => [s.id, s.name]))
  const ids = batch.sourceStats?.flatMap((s) => s.sourceId && s.ok ? [s.sourceId] : [])
  const sourceIds = batch.sourceStats?.some((s) => s.sourceId) ? ids : undefined
  return store.items.trackingCandidates(batch.itemIds, sourceIds, batch.now).map((item) => {
    const text = (item.title + '\n' + item.summary).toLowerCase()
    const evidence: StoryEvidence = {
      itemId: item.id, title: item.title, summary: item.summary, url: item.url,
      sourceId: item.sourceId, sourceName: sources.get(item.sourceId) ?? item.sourceId, observedAt: item.changedAt,
      ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt })
    }
    const fact = readFact(evidence)
    return { item, text, evidence, fact, subject: evidenceSubject(evidence, fact), at: item.publishedAt ?? 0 }
  }).sort((a, b) => a.at - b.at || Number(a.fact?.phase === 'correction') - Number(b.fact?.phase === 'correction')
    || a.item.id.localeCompare(b.item.id) || a.text.localeCompare(b.text))
}

/** The caller commits the same result for every target. Only text watches need report matching. */
export function prepareStoryBatch(store: Store, batch: StoryBatch) {
  let reports: ReturnType<typeof prepareReports> | undefined
  return (story: Story) => {
    if (story.productId) return checkProduct(store, story, story.productId, batch)
    reports ??= prepareReports(store, batch)
    const { added, updates, outcome } = reports(story)
    const status = story.watch ? watchCheck(store, story, batch, outcome) : undefined
    return { added, updates, ...status, history: undefined }
  }
}

function prepareReports(store: Store, batch: StoryBatch) {
  // A report can recur as a candidate, snapshot and notification in multiple subscriptions.
  const parsed = new Map<string, ReturnType<typeof inspect>>()
  function readFact(row: Parameters<typeof inspect>[0]) {
    const key = JSON.stringify([row.itemId, row.title, row.summary])
    if (!parsed.has(key)) parsed.set(key, inspect(row))
    return parsed.get(key)
  }
  const candidates = candidatesFor(store, batch, readFact)
  const { now: batchId, observedAt = batchId } = batch

  return function recordMatches(story: Story): Matches {
    const { watch } = story
    const judgment = watch?.mode === 'counter' ? storyJudgment(store, story) : undefined
    if (watch?.mode === 'counter' && !judgment) return { added: [], updates: [], outcome: 'noJudgment' }

    const targets = storyTargets(store, story)
    if (!targets.length) return { added: [], updates: [], outcome: 'unverified' }
    const tracker = watch && progressTracker({ targets, watch, judgment })
    const unsupported = tracker && !tracker.canEvaluate
    const matches = tracker
      ? (candidate: Candidate) => candidate.fact?.retractsThisReport || tracker.related(candidate.subject)
      : keywordMatcher(story)
    const related = candidates.filter((c) => c.item.changedAt > story.createdAt && matches(c))
    if (!related.length) return { added: [], updates: [], outcome: unsupported ? 'unsupported' : 'noReport' }

    const rows = store.stories.evidence(story.id, related.map((c) => c.item.id))
    const prior = new Map(rows.map((e) => [e.itemId, e]))
    const changes = related.filter(({ item }) => {
      const previous = prior.get(item.id)
      if (!previous) return true
      if (!watch) return false
      if (item.title !== previous.title || item.summary !== previous.summary) return true
      // A publisher can restore an earlier headline at the same URL. Fetch time alone is not evidence.
      return item.publishedAt !== undefined && previous.publishedAt !== undefined && item.publishedAt > previous.publishedAt
    })
    const facts = changes.flatMap((c) => c.fact ? [c.fact] : [])
    const assess = tracker && facts.length ? tracker.compare({
      ...store.stories.comparison(story.id, {
        subjects: facts,
        targetIds: targets.flatMap((target) => target.itemId ? [target.itemId] : []),
        reportUrls: changes.filter(c => c.fact?.retractsThisReport).map(c => c.evidence.url)
      }),
      prior, readFact
    }) : undefined

    // Keep one current snapshot per article but every independent change it establishes.
    const observations: { evidence: StoryEvidence; fact: Candidate['fact'] }[] = []
    const added = new Map<string, Item>()
    const updates = new Map<string, StoryUpdate>()
    const outcomes = new Set<StoryCheck['outcome']>()
    if (related.length > changes.length) outcomes.add('unchanged')
    for (const candidate of changes) {
      const { item, evidence, fact } = candidate
      const assessment = fact && assess?.(evidence, fact)
      if (assessment?.kind === 'unrelated') continue
      if (!assessment) outcomes.add('insufficient')
      else outcomes.add(assessment.kind === 'repeat' ? 'unchanged' : assessment.kind)
      const changed = assessment && assessment.kind !== 'unchanged'
      if ((prior.has(item.id) || added.has(item.id)) && !changed) continue
      added.set(item.id, item)
      observations.push({ evidence, fact: changed ? fact : undefined })
      if (assessment?.kind !== 'progress') continue
      const update = {
        ...assessment.signal, storyId: story.id, batchId, at: observedAt, evidence, weekly: watch?.mode === 'weekly'
      }
      const key = storyChangeKey(update)
      updates.delete(key)
      updates.set(key, update)
    }
    if (observations.length) store.stories.recordEvidence(story.id, observations, observedAt)
    // A correction can still be recorded when the new rule cannot be evaluated.
    const outcome = unsupported ? 'unsupported' : priority.find((kind) => outcomes.has(kind)) ?? 'noReport'
    return { added: [...added.values()], updates: [...updates.values()], outcome }
  }
}
