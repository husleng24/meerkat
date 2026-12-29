import type { Store } from '../core/ports/store'
import type { Item, Story, StoryUpdate } from '../core/domain/types'
import { progressHeadline } from './story-progress'

export const STALE_AFTER_MISSES = 3

export interface StoryChanges {
  story: Story
  added: Item[]
  updates: StoryUpdate[]
}

export type StoryNotice = Pick<StoryUpdate, 'storyId' | 'batchId' | 'at'> & Pick<StoryUpdate['evidence'], 'itemId' | 'title'>

export interface StoryReminder {
  storyId: string
  title: string
  body: string
  review?: boolean
  threadId?: string
  notice?: StoryNotice
}

/** Keep legacy hit and review messages separate from watch progress. */
export function recordReminder(store: Store, result: StoryChanges, batchStart: number): StoryReminder | undefined {
  const { story, updates, added } = result
  const { missCount, updatedAt: createdAt } = story
  if (story.watch && (!updates.length || story.watch.mode === 'weekly')) return
  const thread = story.threadId ? store.chat.get(story.threadId) : undefined
  const storyId = story.id
  if (!story.watch && !thread) return
  const review = !story.watch && missCount === STALE_AFTER_MISSES
  const changes = story.watch
    ? updates.map(({ reason, evidence }) => {
        const { itemId, title, summary } = evidence
        const detail = updates.length > 1 && summary ? ' · ' + summary.slice(0, 100) : ''
        return { id: itemId, text: `${reason}：${title}${detail}` }
      })
    : added.map(({ id, title }) => ({ id, text: title }))
  if (!changes.length && !review) return

  const body = review
    ? `「${story.title}」连续 ${STALE_AFTER_MISSES} 次采集没有新进展。还要继续跟踪吗？`
    : `「${story.title}」新增 ${changes.length} 条进展`
  if (thread) {
    const lines = changes.slice(-4).reverse().map(({ text }) => '· ' + text)
    const context = review
      ? { storyReview: { storyId, missCount } }
      : { storyUpdate: { storyId, count: changes.length, itemIds: [...new Set(changes.map((change) => change.id))] } }
    store.chat.addMessage({
      id: `cm-${batchStart}-story-${storyId}`,
      threadId: thread.id,
      role: 'assistant',
      content: [body, ...lines].join('\n'),
      contextJson: JSON.stringify(context),
      createdAt
    })
    store.chat.update(thread.id, { updatedAt: createdAt })
  }
  const threadId = thread?.id
  if (review) return { storyId, threadId, title: '还在跟踪这件事吗？', body, review }
  const latest = updates.at(-1)
  if (!latest) return { storyId, threadId, title: 'Meerkat 跟踪更新', body }
  const { batchId, at, evidence: { itemId } } = latest
  const combined = story.productId && updates.length > 1
  const title = combined
    ? updates.slice(-2).reverse().map(u => progressHeadline(story, u)).join('、') + ' · 共 ' + updates.length + ' 条进展'
    : story.productId && latest.kind === 'progress' ? latest.evidence.title : progressHeadline(story, latest)
  return { storyId, threadId, title: combined ? 'Meerkat · 产品更新' : 'Meerkat · ' + latest.reason,
    body: title, notice: { storyId, batchId, at, itemId, title } }
}
