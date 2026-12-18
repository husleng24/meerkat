import type { Store } from '../core/ports/store'
import { briefDay } from './brief-identity'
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
  const storyUpdates = store.stories.updatesSince(start)
    .filter((update) => update.weekly && update.at < until)
  const activeDays = new Set([...decisions, ...eventNotes].map((note) => briefDay(note.updatedAt).date))
  return {
    from,
    through,
    decisions,
    eventNotes,
    storyUpdates,
    activeDays: activeDays.size,
    briefCount: editions.length,
    noChangeCount: editions.filter((b) => briefKind(b) === 'no-change').length
  }
}

export type WeeklyReview = ReturnType<typeof weeklyReview>
