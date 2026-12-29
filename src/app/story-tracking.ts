/** Collected reports and reportable changes have separate lifecycles. */
import type { Store } from '../core/ports/store'
import type { Story, StoryWatch } from '../core/domain/types'
import { watchConditionError } from './story-claim'
import { requestedMembers, storyJudgment, targetItemIds } from './story-target'
import { bindEvent, captureMissingBaselines, storedEvent } from './event-identity'
import type { EntityEventCluster } from './entity-events'
import { enabledTopicSources, isCurrentStory, type ItemWatchInput } from '../core/domain/story'
import { prepareStoryBatch, type StoryBatch } from './story-batch'
import { extractKeywords } from './event-timeline'
import { cleanAliases } from './aliases'
import { watchTopicIssue } from './story-coverage'
import { recordReminder, STALE_AFTER_MISSES, type StoryChanges, type StoryReminder } from './story-reminder'

export { STALE_AFTER_MISSES, type StoryBatch }
const PROMPT_COOLDOWN = 7 * 86_400_000

function keywordAliases(title: string, extra: string[] = []): string[] {
  const aliases = cleanAliases([...extractKeywords(title), ...extra])
  return aliases.length ? aliases : [title.slice(0, 12)]
}

export function createStoryFromItem(
  store: Store,
  input: { itemId: string; threadId?: string; topicId: string; title?: string; text?: string; aliases?: string[]; now?: number; watch?: StoryWatch }
): Story | null {
  const item = store.items.get(input.itemId, input.topicId)
  if (!item) return null
  const now = input.now ?? Date.now()
  const title = input.title ?? item.title
  const story: Story = {
    id: `st-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title: title.slice(0, 60),
    query: title,
    aliases: input.watch ? [] : keywordAliases(title, input.aliases),
    watch: input.watch,
    topicId: input.topicId,
    itemId: item.id,
    threadId: input.threadId,
    status: 'active',
    missCount: 0,
    createdAt: now,
    updatedAt: now
  }
  return story
}

type Target = Pick<Story, 'topicId' | 'itemId' | 'eventKey' | 'productId'>

function commentThread(store: Store, { topicId, itemId, eventKey }: Target) {
  if (eventKey) return store.chat.findByEvent(topicId, eventKey)
  if (itemId) return store.chat.findByItem(topicId, itemId)
}

export function currentStory(store: Store, target: Target): Story | undefined {
  return store.stories.list().find((s) => isCurrentStory(s, target))
}

function normalizeWatch({ criticalSourceIds, ...rule }: StoryWatch): StoryWatch {
  return criticalSourceIds?.length ? { ...rule, criticalSourceIds: [...new Set(criticalSourceIds)].sort() } : rule
}

function watchError(store: Store, target: Target, watch: StoryWatch): string | undefined {
  const error = watchConditionError(watch)
  if (error) return error
  if (watch.mode === 'counter' && !storyJudgment(store, target)) return '请先保存对这件事的判断'
  if (watch.criticalSourceIds) {
    const enabled = enabledTopicSources(store.sources.list(), store.topics.sourceIds(target.topicId))
    if (watch.criticalSourceIds.some(id => !enabled.some(s => s.id === id))) {
      return '请移除主题中未启用的关键来源，或先在事实源中启用它们。'
    }
  }
}

export function configureWatch(store: Store, id: string, watch: StoryWatch) {
  const story = store.stories.get(id)
  if (!story || story.status === 'archived') return { ok: false, error: '跟踪不存在或已结束' }
  if (story.productId) return { ok: false, error: '产品跟踪仅核对正式发布与更正' }
  const error = watchError(store, story, watch)
  if (error) return { ok: false, error }
  store.transaction(() => {
    let members: Story['members']
    if (!story.watch) {
      const ids = story.eventKey ? storedEvent(store, story.eventKey)?.itemIds ?? [] : targetItemIds(story)
      captureMissingBaselines(store, id, ids, Date.now())
      members = store.items.origins(ids)
    }
    store.stories.update(id, { watch: normalizeWatch(watch), members, missCount: 0 })
  })
  return { ok: true, storyId: id, title: story.title }
}

type WatchInput = ItemWatchInput & {
  event?: EntityEventCluster & { entityId: string }
  threadId?: string
}

/** Entry points share one subscription. Starting it again leaves preferences intact. */
export function startWatch(store: Store, input: WatchInput) {
  const { event, itemId, topicId } = input
  const target = { itemId, topicId, eventKey: event?.key }
  if (!store.topics.get(topicId)) return { ok: false, error: '主题已不存在' }
  const existing = currentStory(store, target)
  if (existing) {
    if (input.threadId && existing.threadId !== input.threadId) {
      store.stories.update(existing.id, { threadId: input.threadId })
    }
    return { ok: true, existing: true, storyId: existing.id, title: existing.title }
  }
  const members = requestedMembers(store, input)
  const issue = watchTopicIssue(store, input, members)
  if (issue) return { ok: false, error: issue.error, coverage: issue.coverage }
  const watch: StoryWatch = input.watch === 'quick' ? { mode: 'progress' } : input.watch
  const error = watchError(store, target, watch)
  if (error) return { ok: false, error }
  const thread = commentThread(store, target)
  const story = createStoryFromItem(store, {
    itemId, topicId, title: event?.title, threadId: input.threadId ?? thread?.id, watch: normalizeWatch(watch)
  })
  if (!story) return { ok: false, error: '条目已不存在' }
  store.transaction(() => {
    if (event) bindEvent(store, event.entityId, event)
    store.stories.create({ ...story, eventKey: event?.key, members })
    store.stories.addItems(story.id, members.map((member) => member.itemId), story.createdAt)
  })
  return { ok: true, storyId: story.id, title: story.title }
}

export interface StoryRefresh extends StoryChanges {
  reminder?: StoryReminder
  /** Consecutive misses after processing this batch. */
  missCount: number
}

/** Only committed changes may leave the transaction for notification. */
export class StoryRefreshFailure extends AggregateError {
  constructor(readonly committed: StoryRefresh[], failures: unknown[]) {
    super(failures, failures.map((e) => e instanceof Error ? e.message : String(e)).join('、'))
  }
}

export function refreshStories(store: Store, batch: StoryBatch): StoryRefresh[] {
  const { topicId, now, observedAt = now, sourceStats } = batch
  const checked = !sourceStats || sourceStats.some((s) => s.ok)
  const active = store.stories.list('active').filter((s) =>
    s.topicId === topicId && s.createdAt <= observedAt && (s.lastMatchAt === undefined || s.lastMatchAt < now) &&
    // For product watches lastPromptAt is set only on resume. Do not apply a paused interval retroactively.
    (!s.productId || Math.max(s.check?.at ?? 0, s.lastPromptAt ?? 0) <= observedAt) &&
    (checked || s.watch)
  )
  if (!active.length) return []
  const recordMatches = prepareStoryBatch(store, batch)

  function save(story: Story): StoryRefresh {
    const { added, updates, history, ...result } = recordMatches(story)
    for (const update of updates) {
      update.basis = result.check?.basis
      store.stories.addUpdate(update)
    }
    const missCount = story.watch || added.length ? 0 : story.missCount + 1
    const patch = { missCount, lastMatchAt: now, updatedAt: observedAt, ...result }
    store.stories.update(story.id, patch)
    const refreshed = { story: { ...story, ...patch }, added, updates, missCount }
    const reminder = recordReminder(store, refreshed, now)
    if (history) store.checks.record(story.id, { ...history, reminded: !!reminder })
    return { ...refreshed, reminder }
  }

  const committed: StoryRefresh[] = []
  const failures: unknown[] = []
  for (const story of active) {
    try {
      committed.push(store.transaction(() => save(story)))
    } catch (error) {
      failures.push(error)
      // Report the rollback without consuming this batch. A retry can still commit it.
      if (!story.watch) continue
      try {
        store.stories.update(story.id, {
          coverageWarning: '本轮跟踪结果未能保存，检查尚未完成',
          check: {
            basis: story.check?.basis ?? store.stories.basis(story.id),
            at: observedAt, verifiedAt: story.check?.verifiedAt, outcome: 'unverified',
            covered: 0, total: story.productId ? 1 : story.check?.total ?? 0
          },
          updatedAt: observedAt
        })
      } catch (writeError) {
        failures.push(writeError)
      }
    }
  }
  if (failures.length) throw new StoryRefreshFailure(committed, failures)
  return committed
}

/** Only legacy keyword subscriptions use inactivity prompts. */
export function storiesToReview(store: Store, now = Date.now()): Story[] {
  return store.stories.list('active').filter((s) => {
    if (s.watch || s.missCount < STALE_AFTER_MISSES) return false
    if (s.lastPromptAt && now - s.lastPromptAt < PROMPT_COOLDOWN) return false
    return true
  })
}

/** Start the cooldown when the prompt is shown. */
export function markStoryPrompted(store: Store, id: string, now = Date.now()): void {
  store.stories.update(id, { lastPromptAt: now, updatedAt: now })
}

export function setStoryStatus(store: Store, id: string, status: Story['status']): Story | undefined {
  const story = store.stories.get(id)
  if (!story) return undefined
  const resume = story.status === 'archived' && status !== 'archived'
  if (resume && currentStory(store, story)) return undefined
  const now = Date.now()
  return store.transaction(() => {
    if (resume && story.watch && !story.productId) captureMissingBaselines(store, id, targetItemIds(story), now)
    store.stories.update(id, {
      status,
      ...(resume && (story.itemId || story.eventKey) ? { threadId: commentThread(store, story)?.id } : {}),
      ...(status === 'active' ? { missCount: 0, lastPromptAt: now } : {}),
      // A pending command must see a resume followed by another stop within one clock tick.
      updatedAt: Math.max(now, story.updatedAt + 1)
    })
    return store.stories.get(id)
  })
}
