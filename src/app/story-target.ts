import type { Story } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { entityAliasPatterns } from '../core/domain/entity'
import { storedEvent } from './event-identity'

/** A member's judgment never stands in for an event-level judgment. */
export function storyJudgment(store: Store, target: Pick<Story, 'eventKey' | 'itemId'>): string | undefined {
  if (target.eventKey) return store.eventNotes.get(target.eventKey)?.note
  return target.itemId ? store.decisions.get(target.itemId)?.note : undefined
}

/** The preview and initial evidence must describe the same visible set. */
export function requestedMembers(store: Store, input: { itemId: string; event?: { items: readonly { id: string }[] } }) {
  return store.items.origins(input.event?.items.map((item) => item.id) ?? [input.itemId])
}

export function targetItemIds(story: Story): string[] {
  return story.members?.map((member) => member.itemId) ?? (story.itemId && !story.eventKey ? [story.itemId] : [])
}

/** Resolve the current event members without changing the subscription or its history. */
export function storyTargets(store: Store, story: Story) {
  if (!story.watch) return [story]
  // Search keywords from old item watches cannot establish an entity's identity.
  if (!story.eventKey) return [{ ...story, aliases: [] }]

  // Live clustering can already include the incoming batch. Only bound members
  // can define the target, using their pre-batch titles for in-place edits.
  const event = storedEvent(store, story.eventKey)
  if (!event) return []
  const members = store.stories.evidence(story.id, targetItemIds(story))
  const aliases = store.entities.get(event.entityId)?.aliases ?? []
  const patterns = entityAliasPatterns(aliases)
  return members.map(({ itemId, title }) => {
    // Only a leading entity can lend its aliases to the subject.
    const headline = title.trimStart()
    const named = patterns.some((pattern) => headline.search(pattern) === 0)
    return { ...story, itemId, query: title, aliases: named ? aliases : [] }
  })
}
