import { previewProduct, startProduct } from '../../src/app/product-watch'
import { refreshStories } from '../../src/app/story-tracking'
import { productForSource } from '../../src/core/domain/product'
import type { Store } from '../../src/core/ports/store'
import type { TrialCard } from './cards'

/** Replay observations through the regular batch selector. Older releases stay in history. */
export function prepareTrial(store: Store, { previous, cutoff, productId, records }: TrialCard) {
  if (store.stories.list().length) throw new Error('仅允许在空白试用库中准备任务')
  const target = { topicId: 'ai', productId }
  const { token } = previewProduct(store, target, previous)
  const started = startProduct(store, { ...target, token }, previous)
  if (!started.ok) throw new Error(started.error)
  const source = store.sources.list().find(s => s.enabled && productForSource(s) === productId)
  if (!source) throw new Error('找不到题目来源')
  store.stories.recordReleases(productId, { records }, cutoff, cutoff)
  const [check] = refreshStories(store, {
    topicId: target.topicId, now: cutoff, observedAt: cutoff, itemIds: [],
    sourceStats: [{ sourceId: source.id, name: source.name, ok: true }]
  })
  if (!check?.reminder) throw new Error('未能准备合并版本')
  return started.storyId
}
