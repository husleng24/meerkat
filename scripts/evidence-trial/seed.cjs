// Build a v37 fixture with the pinned application and store, never with the code under test.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { mkdirSync, symlinkSync, writeFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const assert = require('node:assert/strict')

const commit = 'c6cfa3731bddb00b9583330590e6b93f9c25182c'
const day = n => Date.UTC(2026, 11, n, 0, 30)
const target = { topicId: 'ai', productId: 'claude-code' }
const marker = '合成私密'

function loadBaseline(home, repo) {
  const dir = join(home, 'previous')
  mkdirSync(dir)
  const archive = join(dir, 'previous.tar')
  execFileSync('git', ['archive', '--format=tar', '--output', archive, commit, 'src', 'package.json', 'scripts/trial/cards.ts'], { cwd: repo })
  execFileSync('tar', ['-xf', archive, '-C', dir])
  symlinkSync(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'junction')
  require('tsx/cjs')
  return createRequire(join(dir, 'package.json'))
}

function seed(home, repo) {
  const old = loadBaseline(home, repo)
  const { createStore } = old('./src/adapters/store-sqlite/store')
  const { previewProduct, startProduct } = old('./src/app/product-watch')
  const { refreshStories } = old('./src/app/story-tracking')
  const { productRecheck, reviewProduct } = old('./src/app/review-product')
  const { taskCard } = old('./scripts/trial/cards')
  const { parseTopicPresets, seedTopicPresets } = old('./src/app/topic-presets')
  const [events, patch, latest] = taskCard('甲').records
  const [cloud, maintenance, release] = taskCard('丙').records
  const first = { ...cloud, tag: 'v2.1.348', title: 'v2.1.348', summary: '', releaseId: '483562779',
    publishedAt: Date.parse('2026-12-15T20:07:02Z'), url: cloud.url.replace(cloud.tag, 'v2.1.348') }
  const stored = [release, maintenance, latest, patch, events, first, cloud]
  writeFileSync(join(home, 'releases.json'), JSON.stringify(stored))

  // The oldest local record is deliberately absent from the first page.
  const history = Array.from({ length: 12 }, (_, index) => {
    const tag = 'v2.0.' + (100 + index)
    const padding = Array.from({ length: 32 }, (_, i) => '合成示例 ' + (i + 1) + ' · 例行检查已记录，详情见测试日志。').join('\n')
    const summary = index ? '' : padding + '\n仅限测试环境。\n离线同步尚未开放。\n请勿用于生产。\n' + padding
    return { ...cloud, publishedAt: day(1 + index), tag, title: tag, summary,
      releaseId: String(100 + index), url: cloud.url.replace(cloud.tag, tag) }
  })
  const store = createStore(join(home, 'meerkat.db'))
  try {
    old('./src/app/onboarding').markOnboardingComplete(store)
    const token = previewProduct(store, target, day(15)).token
    const started = startProduct(store, { ...target, token }, day(15))
    assert.ok(started.ok)
    const id = started.storyId
    const source = store.sources.list()[0]
    old('./src/app/topics').seedDefaultMembership(store)
    seedTopicPresets(store, parseTopicPresets(require('../../resources/topic-presets.json')))
    for (const topic of store.topics.list()) store.topics.upsert({ ...topic, enabled: false })
    const check = (n, records) => {
      const now = day(n)
      store.stories.recordReleases(target.productId, { records }, now, now)
      refreshStories(store, { now, topicId: target.topicId, itemIds: [],
        sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })
    }
    const save = (command, at) => {
      const { token } = productRecheck(store, id)
      assert.ok(reviewProduct(store, { id, token, ...command }, at).ok)
    }
    check(16, [first, cloud, ...history])
    save({ preference: { version: '2.1.347', condition: 'mcp-skills',
      environment: marker + '甲', requirement: marker + '乙' } }, day(16) + 1)
    save({ disposition: 'wait', note: '等补充使用范围' }, day(16) + 2)
    check(17, [latest, patch, events])
    check(18, [maintenance])
    check(19, [release])
    save({ disposition: 'retest', releaseId: events.releaseId, note: '安排隔离重测（' + marker + '丙）' }, day(19) + 1)
    for (const channel of ['email', 'push']) {
      const row = { id: 'fixture-' + channel, topicId: 'ai', topicName: '合成主题', date: '2026-12-19',
        revision: 'test', channel, createdAt: day(19), updatedAt: day(19), attempt: 0, state: 'pending',
        reason: '', destinationHash: 'test', subject: '验收模拟', text: '验收模拟' }
      store.deliveries.enqueue(row)
      assert.ok(store.deliveries.transition(row, 'sending', '', day(19) + 1))
      assert.ok(store.deliveries.transition(store.deliveries.get(row.id),
        channel === 'push' ? 'accepted' : 'failed', '模拟回执', day(19) + 2))
    }
    assert.equal(store.stories.summaries()[0].pendingCount, 4)
  } finally {
    store.close()
  }
}

module.exports = { seed, marker, commit }
