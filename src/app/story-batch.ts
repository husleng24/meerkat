import type { Store } from '../core/ports/store'
import type { Item, Story, StoryEvidence, StoryUpdate } from '../core/domain/types'
import { storyChangeKey } from '../core/domain/story'
import { evidenceSubject, inspect } from '../core/domain/story-claim'
import { progressTracker } from './story-signal'
import { storyJudgment, storyTargets } from './story-target'

export interface StoryBatch {
  topicId: string
  /** Batch start identifies replays. Observation time controls eligibility. */
  now: number
  observedAt?: number
  itemIds: string[]
  sourceStats?: { sourceId?: string; name: string; ok: boolean }[]
}

interface Candidate {
  item: Item & { changedAt: number }
  text: string
  evidence: StoryEvidence
  fact: ReturnType<typeof inspect>
  subject: ReturnType<typeof evidenceSubject>
}

function keywordMatcher(story: Story) {
  const aliases = story.aliases.map((a) => a.trim().toLowerCase()).filter((a) => a.length >= 2)
  return ({ text }: Candidate) => aliases.some((alias) => text.includes(alias))
}

/** Order independent of fetch completion. A correction wins an unresolved time tie. */
function candidatesFor(store: Store, batch: StoryBatch, readFact: typeof inspect): Candidate[] {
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

/** Parse each distinct observation once. Read per-watch history inside its transaction. */
export function prepareStoryBatch(store: Store, batch: StoryBatch) {
  // A report can recur as a candidate, snapshot and notification in multiple subscriptions.
  const parsed = new Map<string, ReturnType<typeof inspect>>()
  function readFact(row: Parameters<typeof inspect>[0]) {
    const key = JSON.stringify([row.itemId, row.title, row.summary])
    if (!parsed.has(key)) parsed.set(key, inspect(row))
    return parsed.get(key)
  }
  const candidates = candidatesFor(store, batch, readFact)
  const { now: batchId, observedAt = batchId } = batch

  return function compare(story: Story) {
    const { watch } = story
    const judgment = watch?.mode === 'counter' ? storyJudgment(store, story) : undefined
    if (!candidates.length || (watch?.mode === 'counter' && !judgment)) return { collected: [], updates: [] }

    const targets = storyTargets(store, story)
    const tracker = watch && progressTracker({ targets, watch, judgment })
    const matches = tracker ? (candidate: Candidate) => tracker.related(candidate.subject) : keywordMatcher(story)
    const related = candidates.filter((c) => c.item.changedAt > story.createdAt && matches(c))
    if (!related.length) return { collected: [], updates: [] }

    const rows = store.stories.evidence(story.id, related.map((c) => c.item.id))
    const prior = new Map(rows.map((e) => [e.itemId, e]))
    const changes = related.filter(({ item }) => {
      const previous = prior.get(item.id)
      return !previous || (watch && (item.title !== previous.title || item.summary !== previous.summary))
    })
    const facts = changes.flatMap((c) => c.fact ? [c.fact] : [])
    const assess = tracker && facts.length ? tracker.compare({
      ...store.stories.comparison(story.id, {
        subjects: facts,
        targetIds: targets.flatMap((target) => target.itemId ? [target.itemId] : []),
        reportIds: facts.filter((fact) => fact.retractsThisReport).map((fact) => fact.itemId)
      }),
      prior, readFact
    }) : undefined

    // Keep one current snapshot per article but every independent change it establishes.
    const collected = new Map<string, Candidate>()
    const updates = new Map<string, StoryUpdate>()
    for (const candidate of changes) {
      const { item, evidence, fact } = candidate
      const assessment = fact && assess?.(evidence, fact)
      if ((prior.has(item.id) || collected.has(item.id)) && (!assessment || assessment.kind === 'unchanged')) continue
      collected.set(item.id, candidate)
      if (assessment?.kind !== 'progress') continue
      const update = {
        ...assessment.signal, storyId: story.id, batchId, at: observedAt, evidence, weekly: watch?.mode === 'weekly'
      }
      const key = storyChangeKey(update)
      updates.delete(key)
      updates.set(key, update)
    }
    return { collected: [...collected.values()], updates: [...updates.values()] }
  }
}
