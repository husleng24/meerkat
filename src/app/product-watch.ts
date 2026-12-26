import { PRODUCTS, productForSource, type ProductId, type ProductPreview } from '../core/domain/product'
import { evaluateReleases } from '../core/domain/product-release'
import { isCurrentStory } from '../core/domain/story'
import type { Story } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { addSource } from './source-edit'
import { MAX_TOPIC_SOURCES } from './topics'

export interface ProductTarget {
  topicId: string
  productId: ProductId
}

function subscription(store: Store, target: ProductTarget) {
  const { topicId, productId } = target
  const product = PRODUCTS[productId]
  const topic = store.topics.get(topicId)
  const members = store.topics.sourceIds(topicId)
  const sources = store.sources.list().filter(s => productForSource(s) === productId)
  const source = sources.find(s => members.includes(s.id) && s.enabled)
    ?? sources.find(s => members.includes(s.id)) ?? sources.find(s => s.enabled) ?? sources[0]
  const linked = !!source && members.includes(source.id)
  const existing = store.stories.list().find(story => isCurrentStory(story, target))
  const changes: string[] = []
  if (!source) changes.push('添加官方发布源')
  else if (!source.enabled) changes.push('重新启用该来源（影响所有订阅它的主题）')
  if (!linked) changes.push('将来源加入主题「' + topic?.name + '」')
  const error = !topic ? '主题已不存在' : !linked && members.length >= MAX_TOPIC_SOURCES
    ? '主题来源数量已达上限，请先移除不需要的来源' : undefined
  const sourceName = source?.name ?? product.name + ' 官方发布'
  const sourceUrl = source?.url ?? 'https://github.com/' + product.repo + '/releases.atom'
  const change = changes.join('，') || undefined
  // Bind confirmation to the exact operation, without invalidating it on health probes.
  const token = JSON.stringify([productId, topicId, topic?.name, topic?.enabled, topic?.hour, topic?.minute, source?.id, sourceName, sourceUrl, change])
  return { source, linked, existing, preview: { sourceName, sourceUrl, change, error, storyId: existing?.id, token } }
}

/** Evaluate local evidence at the proposed activation time without fetching or writing. */
export function previewProduct(store: Store, target: ProductTarget, now = Date.now()): ProductPreview {
  const { preview } = subscription(store, target)
  const { history } = evaluateReleases(store.stories.releaseHistory(target.productId), [], now)
  return { ...preview, sample: history[0] }
}

type Started = { ok: true; storyId: string; title: string } | { ok: false; error: string }

/** Recheck the preview and commit membership and watch together. */
export function startProduct(store: Store, input: ProductTarget & { token: string }, now = Date.now()): Started {
  try {
    return store.transaction((): Started => {
      const { productId, topicId } = input
      const { source, existing, linked, preview } = subscription(store, input)
      if (existing) return { ok: true, storyId: existing.id, title: existing.title }
      if (preview.error) return { ok: false, error: preview.error }
      if (preview.token !== input.token) return { ok: false, error: '来源或主题已变化，请重新预览并确认' }
      if (source) {
        if (!source.enabled) store.sources.upsert({ ...source, enabled: true })
        if (!linked) store.topics.addSource(topicId, source.id)
      } else {
        const added = addSource(store, {
          name: preview.sourceName, url: preview.sourceUrl, kind: 'atom', tier: 1, bucketHint: 'product', topicIds: [topicId]
        })
        if (!added.ok) return added
      }
      const title = PRODUCTS[productId].name
      const story: Story = {
        id: 'st-' + crypto.randomUUID(), topicId, productId, title, query: title, aliases: [],
        watch: { mode: 'progress' }, status: 'active', missCount: 0, createdAt: now, updatedAt: now
      }
      store.stories.create(story)
      return { ok: true, storyId: story.id, title }
    })
  } catch {
    return { ok: false, error: '保存产品跟踪失败，来源和主题未更改' }
  }
}

/** Coverage and release identity are independent of personal criteria and decisions. */
export function productEvidence(store: Store, id: string) {
  const story = store.stories.get(id)
  if (!story?.productId) return null
  const product = story.productId
  const records = store.stories.releaseHistory(product)
  const updates = store.stories.releaseUpdates(id)
  const releases = evaluateReleases(records, updates, story.createdAt)
  const scan = store.stories.releaseStatus(product)
  const gap = !!story.coverageWarning || !story.check?.verifiedAt || story.status !== 'active' ||
    releases.uncertain || !!scan?.warning || !!scan?.historyWarning || !!(scan && scan.batchId > story.check.verifiedAt)
  return { story, product, records, updates, releases, gap }
}

export function productHistory(store: Store, id: string, offset: number) {
  const history = productEvidence(store, id)?.releases.history ?? []
  const end = offset + 10
  return { entries: history.slice(offset, end), hasMore: end < history.length }
}
