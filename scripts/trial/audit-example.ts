import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createStore } from '../../src/adapters/store-sqlite/store'
import { previewProduct, startProduct } from '../../src/app/product-watch'
import { refreshStories } from '../../src/app/story-tracking'
import { productForSource, PRODUCTS, type ProductId, type ReleaseRecord } from '../../src/core/domain/product'
import { localDirectory, save } from './audit-files'
import study from './study-example.json'

const time = (day: number, hour = 0) => Date.UTC(2027, 0, day, hour - 8)
const codex = 'codex-cli'
const claude = 'claude-code'

function entry(product: ProductId, releaseId: string, tag: string, publishedAt: number): ReleaseRecord {
  return {
    tag, releaseId, publishedAt, phase: tag.includes('alpha') ? 'prerelease' : 'stable',
    url: 'https://github.com/' + PRODUCTS[product].repo + '/releases/tag/' + tag,
    title: tag, summary: '合成原文内文'
  }
}

/** Build a disposable seven-watch study. No review answers are supplied here. */
export function prepareAuditExample(directory: string, mode: 'preset' | 'guide' = 'preset') {
  const home = resolve(directory)
  localDirectory(dirname(home))
  mkdirSync(home, { mode: 0o700 })
  const store = createStore(join(home, 'isolated.db'))
  try {
    const items = ['01', '02', '03', '04', '05', '06', '07'].map(code => {
      const target = { topicId: 'study' + code, productId: (code === '01' || code === '03' ? codex : claude) as ProductId }
      store.topics.upsert({ ...store.topics.get('ai')!, id: target.topicId, name: '合成私密' + code })
      const start = time(code === '02' ? 3 : 1)
      const { token } = previewProduct(store, target, start)
      const result = startProduct(store, { ...target, token }, start)
      if (!result.ok) throw new Error('合成档案建立失败')
      return { code, id: result.storyId }
    })
    const id = (code: string) => items.find(item => item.code === code)!.id
    store.stories.update(id('07'), { status: 'paused', updatedAt: time(3) })
    function run(code: string, now: number, records?: ReleaseRecord[]) {
      const { productId, topicId } = store.stories.get(id(code))!
      const source = store.sources.list().find(s => productForSource(s) === productId)!
      if (records && !store.stories.recordReleases(productId!, { records }, now, now)) throw new Error('合成批次未保存')
      refreshStories(store, { topicId, now, itemIds: [],
        sourceStats: [{ sourceId: source.id, name: source.name, ok: !!records, note: records ? undefined : 'HTTP 503 复核密钥' }] })
    }
    const old = entry(claude, '11', 'v2.1.349', time(2))
    const alpha = entry(codex, '11', 'rust-v0.180.0-alpha.3', time(4))
    const fresh = entry(claude, '12', 'v2.1.353', time(6))
    run('04', time(2, 8), [old])
    run('06', time(2, 9), [old])
    run('01', time(4, 9), [alpha])
    run('02', time(5, 8), [old])
    run('03', time(5, 9))
    run('05', time(6, 9), [fresh])
    store.stories.markUpdateRead(store.stories.pendingPage(id('05'), 0)[0]!)
    run('06', time(7, 9), [{ ...old, summary: 'This release has been withdrawn.' }, fresh])
    store.checks.reportDelivery(id('06'), time(7, 9), 'failed')
    run('03', time(10, 9))
    run('03', time(11), [alpha])
    if (mode === 'preset') save(join(home, 'plan.json'), {
      sample: '合成', zone: 'Asia/Shanghai', scope: 'poolA', seed: 'trial1', replayAt: '2027-02-01T00:00:00Z',
      items, weeks: ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'].map((day, i) => ({
        day, period: i < 2 ? '前期' : '后期'
      }))
    })
    save(join(home, 'study.json'), { ...study, audits: [] })
  } finally { store.close() }
}
