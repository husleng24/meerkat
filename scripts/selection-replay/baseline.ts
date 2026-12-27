import type { Store } from '../../src/core/ports/store'
import { prepareRecompose } from '../../src/main/daily'
import { createMemoryStore } from '../../src/adapters/store-sqlite/store'
import { dedupeAll } from '../../src/core/pipeline/dedupe'
import { NOW, seedSelection } from './fixtures'

export function selectionBaseline(create: () => Store = createMemoryStore) {
  const baseline = []
  let input = 0, unique = 0
  for (const upgrade of [false, true]) {
    const store = create()
    try {
      seedSelection(store, NOW, upgrade)
      const reports = store.items.forTopicSince('ai', NOW - 48 * 3_600_000)
      input = reports.length
      unique = dedupeAll(reports.map(item => ({ item, sourceName: item.sourceId }))).length
      for (const maxItems of [10, 12]) {
        const selectionPolicy = { ...store.topics.get('ai')!.selectionPolicy, maxItems }
        const { materials } = prepareRecompose(store, { topicId: 'ai', now: NOW, selectionPolicy })
        baseline.push({
          rule: upgrade ? '工具升级' : '通用阅读', maxItems,
          items: materials.items.map(({ id, score, alsoIn }) => [id, score, alsoIn])
        })
      }
    } finally {
      store.close()
    }
  }
  return { input, unique, baseline }
}
