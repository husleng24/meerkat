import type { Store } from '../core/ports/store'
import { briefDay } from './brief-identity'
import { recheckEvidence } from './product-recheck'
import { briefKind } from './brief-trace'

const DAY = 86_400_000

/** Include the current edition day and the previous six days. */
export function weeklyReview(store: Store, now: number) {
  const { date: through, start: today } = briefDay(now)
  const until = today + DAY
  const start = until - 7 * DAY
  const from = briefDay(start).date
  const editions = store.briefs.editions(from, through)
  const decisions = store.decisions.review(start, until)
  const eventNotes = store.eventNotes.review(start, until)
  const recent = store.stories.updatesSince(start).filter(update => update.at < until)
  const storyUpdates = recent.filter(update => update.weekly)
  const productUpdates = recent.filter(update => !update.weekly && update.evidence.release)
  const productActions = store.rechecks.between(start, until)
  const productGaps = store.stories.list('active').flatMap(story => {
    if (!story.productId) return []
    const view = recheckEvidence(store, story.id)
    if (!view || (!view.gap && !['unknown', 'manual', 'counter'].includes(view.assessment.state))) return []
    const reason = story.coverageWarning || (view.gap ? '等待下一次完整检查' : view.assessment.reason)
    return [{ id: story.id, title: story.title, verifiedAt: view.verifiedAt, reason }]
  })
  const activeDays = new Set([...decisions, ...eventNotes].map((note) => briefDay(note.updatedAt).date))
  for (const action of productActions) activeDays.add(briefDay(action.at).date)
  return {
    from,
    through,
    decisions,
    eventNotes,
    storyUpdates, productActions, productGaps, productUpdates,
    activeDays: activeDays.size,
    briefCount: editions.length,
    noChangeCount: editions.filter((b) => briefKind(b) === 'no-change').length
  }
}

export type WeeklyReview = ReturnType<typeof weeklyReview>
