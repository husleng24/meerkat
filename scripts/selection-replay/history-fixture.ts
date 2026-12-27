import type { Store } from '../../src/core/ports/store'
import type { BriefTrace, BriefTraceEntry } from '../../src/core/domain/types'

function reference(itemId: string, title: string, sourceName = '当期发布记录'): BriefTraceEntry {
  const url = 'https://example.org/changelog#' + itemId
  return { itemId, title, url, urls: [url], sourceName, tier: 1, score: 8, alsoIn: [] }
}

function trace(cited: BriefTraceEntry[], fields: Partial<BriefTrace> = {}) {
  return JSON.stringify({
    version: 1, kind: 'model', candidates: 12, droppedAsBriefed: 0, filterOverridden: false,
    cited, ...fields
  } satisfies BriefTrace)
}

/** Synthetic archived editions only. Leave item membership and citation flags untouched. */
export function seedHistory(store: Pick<Store, 'briefs'>, count = 8): void {
  const collected = { sourceCount: 3, failedSources: 0 }
  const v12 = reference('v12', '撤回前的开放公告', '产品更新旧站')
  const archive = [
    trace([v12, reference('old', '窗口外旧版', '工具周刊')], collected),
    trace([reference('v120', '开发者公告')], collected),
    trace([v12], { ...collected, kind: 'preview' }),
    undefined,
    '{"version":1,',
    trace([reference('v03', '跨日更正说明')], { sourceCount: 3, failedSources: 1 }),
    trace([reference('v02', '预告与平台范围')], { reusedSources: 2 }),
    trace([reference('v12', '合成私密第八期')], collected)
  ]
  function save(topicId: string, day: number, irJson?: string): void {
    const date = '2026-12-' + day
    store.briefs.save({
      id: date + '-' + topicId, topicId, date, irJson, markdown: '合成归档简报',
      createdAt: Date.parse(date + 'T09:00:00+08:00'), model: 'test', tokensIn: 0, tokensOut: 0
    })
  }
  archive.slice(0, count).forEach((row, i) => save('ai', 27 - i, row))
  save('other', 27, trace([reference('v12', '合成私密其他主题')], collected))
}
