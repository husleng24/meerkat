import type { Item } from '../../src/core/domain/types'
import type { Store } from '../../src/core/ports/store'
import { dedupeAll } from '../../src/core/pipeline/dedupe'
import { resolveSelectionPolicy } from '../../src/app/selection-policy'
import { briefDay } from '../../src/app/brief-identity'

export const NOW = Date.parse('2026-12-27T10:00:00+08:00')

/** Populate only the isolated acceptance store. Scores are already normalized. */
export function seedSelection(store: Store, now = NOW, upgrade = false, maxItems = 10) {
  const ids = ['s1', 's2', 's3']
  store.sources.upsertMany(ids.map(id => ({
    id, name: id === 's3' ? '其他主题私密来源' : id, kind: 'rss', url: 'https://example.org/' + id + '.xml',
    tier: 1, bucketHint: 'product', enabled: true, failStreak: 0
  })))
  const selectionPolicy = resolveSelectionPolicy({
    windowHours: 48, maxItems, buckets: ['product'],
    boostKeywords: upgrade ? ['撤回'] : [], suppressKeywords: upgrade ? ['预告'] : []
  })
  const topic = store.topics.get('ai')!
  store.topics.upsert({ ...topic, name: '开发工具', selectionPolicy })
  store.topics.upsert({ ...topic, id: 'other', name: '其他主题' })
  store.topics.setSources('ai', ['s1', 's2'])
  store.topics.setSources('other', ['s1', 's3'])
  const make = (id: string, sourceId: string, score: number, title: string, age = 18): Item => ({
    id, sourceId, score, title, formulaVersion: 1, alsoIn: [], summary: '',
    url: 'https://example.org/changelog#' + id, bucket: 'product',
    publishedAt: now - age * 3_600_000, fetchedAt: now - age * 3_600_000
  })
  const rows = Array.from({ length: 9 }, (_, i) =>
    make('v0' + (i + 1), 's1', 30 - i, '开发工具更新 · 第 ' + (i + 1) + ' 版'))
  rows.push(
    make('v10', 's1', 21, '预告支持新平台'),
    make('v11', 's2', 21, '新平台开放试用'),
    { ...make('v12', 's1', 20, '撤回新平台试用资格'), summary: '新平台已暂停开放，恢复时间待定。' },
    { ...rows[1]!, sourceId: 's2', score: 4 },
    make('prev', 's1', 35, '昨日版本说明'),
    { ...make('otherbucket', 's1', 33, '监管新规'), bucket: 'policy' },
    make('foreign', 's3', 40, '异域私密材料'),
    make('old', 's1', 40, '窗口外的历史材料', 49)
  )
  store.items.recordCollection(rows, dedupeAll(rows.map(item => ({ item, sourceName: item.sourceId }))), now)
  const { start } = briefDay(now)
  store.items.markBriefed(['prev'], start - 1, 'ai')
  store.items.markBriefed(['v01'], start, 'ai')
  store.items.markBriefed(['v02'], start - 1, 'other')
  return rows
}
