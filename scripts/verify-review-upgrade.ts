/** Offline, explicit release check. Run with --keep to retain the untouched desktop fixture. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createStore } from '../src/adapters/store-sqlite/store'
import { productRecheck, reviewProduct } from '../src/app/review-product'
import { checkHistory } from '../src/app/check-history'
import { refreshStories } from '../src/app/story-tracking'
import { weeklyReview } from '../src/app/weekly-review'
import type { Store } from '../src/core/ports/store'

const root = join(__dirname, '..')
const tag = 'v0.2.2'
const commit = '6b82257f616f09e4f0b94eee94458c91851c8438'
const evidence = '1a2c7b391ea4e17a10250df0eb37625ba4c7632a'
const target = { topicId: 'ai', productId: 'claude-code' } as const
const initial = 'Skills from MCP servers are now generally available.'
const edited = '补充说明：离线环境的配置步骤见部署手册。'
const release = {
  tag: 'v2.1.353', phase: 'stable' as const, releaseId: '353', title: 'Claude Code v2.1.353（合成材料）',
  url: 'https://github.com/anthropics/claude-code/releases/tag/v2.1.353'
}
const builtIn = { condition: 'mcp-skills' as const, version: '2.1.348', environment: '', requirement: '' }
const custom = { ...builtIn, condition: 'custom' as const, environment: '离线测试机', requirement: '确认断网可用' }
const judgment = '确认插件离线可用后再调整部署安排'
const reason = '等离线测试结束再升级'

function loadRelease(directory: string, revision: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  assert.equal(git('rev-parse', tag + '^{commit}').trim(), commit, '请先核对本地 v0.2.2 标签')
  const archive = join(directory, 'source.tar')
  git('archive', '--format=tar', '--output', archive, revision, 'src', 'package.json')
  execFileSync('tar', ['-xf', archive, '-C', directory])
  symlinkSync(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction')
  // Resolve all application code from the pinned archive. Share only the installed dependencies.
  return createRequire(join(directory, 'package.json'))
}

function seed(directory: string, file: string, now: number, revision: string) {
  const old = loadRelease(directory, revision)
  const { createStore } = old('./src/adapters/store-sqlite/store') as typeof import('../src/adapters/store-sqlite/store')
  const { previewProduct, startProduct } = old('./src/app/product-watch') as typeof import('../src/app/product-watch')
  const { productRecheck, reviewProduct } = old('./src/app/review-product') as typeof import('../src/app/review-product')
  const { refreshStories } = old('./src/app/story-tracking') as typeof import('../src/app/story-tracking')
  const { markOnboardingComplete } = old('./src/app/onboarding') as typeof import('../src/app/onboarding')
  const { briefDay } = old('./src/app/brief-identity') as typeof import('../src/app/brief-identity')
  const { briefRevision } = old('./src/app/brief-revision') as typeof import('../src/app/brief-revision')
  const store = createStore(file)
  try {
    assert.equal(store.schemaVersion(), 37)
    markOnboardingComplete(store)
    const topic = store.topics.get(target.topicId)!
    store.topics.upsert({ ...topic, enabled: false })
    const started = now - 10 * 86400000
    const token = previewProduct(store, target, started).token
    const result = startProduct(store, { ...target, token }, started)
    if (!result.ok) throw new Error(result.error)
    const id = result.storyId
    const source = store.sources.list()[0]!
    const oldTime = started + 1000
    const prior = { ...release, releaseId: '352', title: '旧版', tag: 'v2.1.352', summary: '',
      url: release.url.replace('353', '352'), publishedAt: oldTime }
    store.stories.recordReleases(target.productId, { records: [prior] }, oldTime, oldTime)
    refreshStories(store, { now: oldTime, topicId: topic.id, itemIds: [],
      sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })
    assert.ok(store.stories.markUpdateRead(store.stories.pendingPage(id, 0)[0]!))
    const publishedAt = now + 1_000
    function collect(summary: string, at: number) {
      store.stories.recordReleases(target.productId, { records: [{ ...release, summary, publishedAt }] }, at, at)
      refreshStories(store, { now: at, topicId: topic.id, itemIds: [],
        sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })
    }
    collect(initial, now + 2_000)
    const key = () => ({ id, token: productRecheck(store, id)!.token })
    assert.ok(reviewProduct(store, { ...key(), preference: builtIn }, now + 3_000).ok)
    assert.ok(reviewProduct(store, { ...key(), disposition: 'retest', note: '先验证内置功能' }, now + 4_000).ok)
    assert.ok(reviewProduct(store, { ...key(), preference: custom }, now + 5_000).ok)
    assert.ok(reviewProduct(store, { ...key(), disposition: 'wait', note: reason,
      ...(revision === evidence ? { releaseId: release.releaseId } : {}) }, now + 6_000).ok)
    const editedAt = now + 7_000
    collect(edited, editedAt)

    const itemId = 'synthetic-release'
    store.items.upsertMany([{
      id: itemId, sourceId: source.id, title: release.title, url: release.url, summary: initial, publishedAt,
      bucket: 'product', score: 90, formulaVersion: 1, alsoIn: [], fetchedAt: now + 2_000
    }])
    store.decisions.upsert({ itemId, note: judgment, createdAt: now + 3_000, updatedAt: now + 3_000 })
    const { date } = briefDay(now)
    const brief = {
      id: date + '-ai', date, topicId: topic.id, createdAt: now + 2_000, tokensIn: 0, tokensOut: 0, model: 'none',
      markdown: '# 合成简报 · ' + date + '\n\n## 模型与产品\n\n- **' + release.title + '**\n  [官方发布](' + release.url + ')'
    }
    store.briefs.save(brief)
    const briefId = briefRevision(brief)
    for (const channel of ['push', 'email'] as const) {
      const row = {
        id: briefId + '.' + channel, topicId: topic.id, topicName: topic.name, date, revision: briefId,
        channel, createdAt: now + 2_000, updatedAt: now + 2_000, attempt: 0, state: 'pending' as const,
        reason: '', destinationHash: 'synthetic', subject: '合成简报', text: release.title
      }
      store.deliveries.enqueue(row)
      assert.ok(store.deliveries.transition(row, 'sending', '', now + 3_000))
      const sending = store.deliveries.get(row.id)!
      assert.ok(store.deliveries.transition(sending, channel === 'push' ? 'accepted' : 'failed', '模拟回执', now + 4_000))
    }
    const actions = store.rechecks.between(now, now + 8_000)
    assert.equal(actions.length, 2)
    assert.deepEqual(actions[0]!.preference, custom)
    assert.equal(actions[0]!.assessment.evidence, undefined)
    assert.deepEqual(actions[0]!.sources, [{ tag: release.tag, url: release.url }])
    assert.deepEqual(actions[1]!.preference, builtIn)
    assert.equal(actions[1]!.assessment.evidence?.quote, initial)
    if (revision === evidence) {
      assert.equal(actions[0]!.basis?.manual, true)
      assert.equal(actions[0]!.basis?.quote, initial)
    } else assert.equal(actions[0]!.basis, undefined)
    return { id, itemId, actions, editedAt, source, revision, pending: store.stories.pendingPage(id, 0), deliveries: store.deliveries.list() }
  } finally {
    store.close()
  }
}

function fingerprint(file: string, version: number) {
  const db = new Database(file, { readonly: true })
  try {
    assert.equal(db.pragma('user_version', { simple: true }), version)
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
    assert.deepEqual(db.pragma('foreign_key_check'), [])
    // Include schema, FTS indexes and every table, even those outside the current review.
    return createHash('sha256').update(db.serialize()).digest('hex')
  } finally {
    db.close()
  }
}

function reopen(file: string, check: (store: Store) => void) {
  const store = createStore(file)
  try {
    assert.equal(store.schemaVersion(), 38)
    store.deliveries.recoverInterrupted(Date.now())
    check(store)
  } finally {
    store.close()
  }
  assert.equal(readdirSync(file + '.backups').length, 1, '同结构重开不应再次迁移')
}

function legacyRows(file: string) {
  const db = new Database(file, { readonly: true })
  try {
    // Compare every legacy column while checking the new sequence independently.
    const stories = (db.prepare('SELECT * FROM stories ORDER BY rowid').all() as Record<string, unknown>[])
      .map(({ product_event_seq, ...legacy }) => {
        if (product_event_seq !== undefined) assert.equal(product_event_seq, 1)
        return legacy
      })
    const tables = ['story_updates', 'product_actions', 'product_preferences', 'deliveries',
      'release_observations', 'topics', 'sources', 'items', 'briefs']
    return [stories, ...tables.map(t => db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all()),
      db.prepare('SELECT product_id,batch_id,observed_at,status_json FROM release_scans ORDER BY product_id').all()]
  } finally { db.close() }
}

function verifyFailure(file: string) {
  const blocked = file + '.blocked'
  copyFileSync(file, blocked)
  const original = fingerprint(blocked, 37)
  writeFileSync(blocked + '.backups', '模拟备份目录不可用')
  assert.throws(() => createStore(blocked), /备份失败/)
  assert.equal(fingerprint(blocked, 37), original)
  rmSync(blocked + '.backups')
  createStore(blocked).close()
  fingerprint(blocked, 38)

  const collision = file + '.collision'
  copyFileSync(file, collision)
  const db = new Database(collision)
  db.exec('CREATE TABLE product_check_events(legacy INTEGER)')
  db.close()
  const before = fingerprint(collision, 37)
  assert.throws(() => createStore(collision), /数据库升级失败/)
  assert.equal(fingerprint(collision, 37), before)
  const dir = collision + '.backups'
  const backup = join(dir, readdirSync(dir)[0]!)
  fingerprint(backup, 37)
  assert.deepEqual(legacyRows(backup), legacyRows(file))
  console.log('通过 · 备份受阻保持原库，恢复后可升级。迁移冲突回滚，v37 副本可读')
}

function verify(file: string, expected: ReturnType<typeof seed>, now: number) {
  const { id, itemId, actions, deliveries, pending } = expected
  assert.equal(pending.length, 1)
  assert.deepEqual(deliveries.map(row => [row.state, row.attempt]), [['failed', 1], ['accepted', 1]])
  const changes = [{ kind: 'edited', tag: release.tag, url: release.url, quote: edited, observedAt: expected.editedAt }]
  const history = actions.map(action => ({ ...action, changes }))
  const old = legacyRows(file)
  createStore(file).close()
  const dir = file + '.backups'
  const [name] = readdirSync(dir)
  assert.match(name!, /-v37-/)
  const backup = join(dir, name!)
  const saved = fingerprint(backup, 37)
  assert.deepEqual(legacyRows(backup), old)
  assert.deepEqual(legacyRows(file), old)
  const before = fingerprint(file, 38)
  for (let pass = 0; pass < 2; pass++) {
    reopen(file, store => {
      const current = productRecheck(store, id)!
      assert.deepEqual(current.preference, custom)
      assert.deepEqual(current.lastAction, actions[0])
      assert.deepEqual(current.changes, changes)
      assert.equal(current.lastAction!.note, reason)
      assert.ok(current.publicText.includes(edited))
      for (const privateText of [judgment, reason, custom.environment, custom.requirement]) {
        assert.ok(!current.publicText.includes(privateText))
      }
      const weekly = weeklyReview(store, now)
      assert.equal(weekly.decisions.length, 1)
      assert.equal(weekly.decisions[0]!.itemId, itemId)
      assert.equal(weekly.decisions[0]!.note, judgment)
      assert.equal(weekly.productUpdates.length, 1)
      assert.deepEqual(weekly.productActions, history)
      assert.equal(store.stories.summaries()[0]!.pendingCount, 1)
      assert.deepEqual(store.stories.pendingPage(id, 0), pending)
      assert.deepEqual(store.deliveries.list(), deliveries)
    })
    assert.equal(fingerprint(backup, 37), saved)
    assert.equal(fingerprint(file, 38), before, '原样重开后数据库内容发生变化')
  }
  console.log(expected.revision.slice(0, 7), '· v37 副本与旧业务数据一致，v38 完整性、外键及连续重开两次全库摘要通过', before)
  console.log('通过 · 判断 1、条件 1、旧处置 2、已看 1、待看 1、模拟交付 2（接受和失败各 1）',
    expected.revision === evidence ? '含手选原句' : '含仅链接旧处置')

  reopen(file, store => {
    const command = {
      id, token: productRecheck(store, id)!.token, releaseId: release.releaseId,
      disposition: 'wait' as const, note: '新版再次核对'
    }
    assert.ok(reviewProduct(store, command, now).ok)
    assert.ok(!reviewProduct(store, command, now + 1).ok)
    assert.deepEqual(store.stories.pendingPage(id, 0), pending)
    assert.ok(store.stories.markUpdateRead(pending[0]!))
    assert.ok(!store.stories.markUpdateRead(pending[0]!))
  })
  reopen(file, store => {
    const weekly = weeklyReview(store, now + 2)
    assert.equal(weekly.productActions[0]!.note, '新版再次核对')
    assert.equal(weekly.productActions[0]!.basis?.manual, true)
    assert.equal(weekly.productActions[0]!.basis?.quote, edited)
    assert.equal(weekly.productActions[0]!.changes, undefined)
    assert.deepEqual(weekly.productActions.slice(1), history)
    assert.equal(weekly.productUpdates.length, 1)
    assert.equal(store.stories.summaries()[0]!.pendingCount, 0)
    assert.equal(store.stories.pendingPage(id, 0).length, 0)
    assert.deepEqual(store.deliveries.list(), deliveries)
  })
  const at = Date.now() + 1000
  const localDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  const query = { id, day: localDay(at), zone: 'UTC' }
  reopen(file, store => {
    const prior = checkHistory(store, { ...query, day: localDay(now - 8 * 86400000) }, at)!
    assert.equal(prior.known, false)
    assert.equal(prior.checks.length, 0)
    const source = expected.source
    store.stories.recordReleases(target.productId, { records: [] }, at, at)
    refreshStories(store, { now: at, topicId: target.topicId, itemIds: [],
      sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })
  })
  reopen(file, store => {
    const week = checkHistory(store, query, at)!
    assert.equal(week.latest?.complete, true)
    assert.equal(week.checks.length, 1)
    assert.deepEqual(week.changes, [], '迁移时的状态不应记作启停操作')
    assert.equal(week.reminders, 0)
    assert.equal(store.stories.pendingPage(id, 0).length, 0)
    assert.deepEqual(store.deliveries.list(), deliveries)
  })
  fingerprint(file, 38)
  console.log('通过 · 历史与补写分列、手选依据、拒绝重复、单独标已看、重启恢复新旧记录及交付状态')
}

const keep = process.argv.includes('--keep')
const directory = mkdtempSync(join(tmpdir(), 'meerkat-review-upgrade-'))
const fixture = join(directory, 'v0.2.2')
const work = join(directory, 'work')
let success = false
try {
  mkdirSync(fixture)
  mkdirSync(work)
  const file = join(fixture, 'meerkat.db')
  const now = Date.now()
  const expected = seed(work, file, now - 10_000, commit)
  const copy = join(work, 'meerkat.db')
  copyFileSync(file, copy)
  assert.equal(fingerprint(copy, 37), fingerprint(file, 37))
  verifyFailure(copy)
  verify(copy, expected, now)
  const next = join(work, 'evidence')
  mkdirSync(next)
  const evidenceFile = join(next, 'meerkat.db')
  const selected = seed(next, evidenceFile, now - 10_000, evidence)
  fingerprint(evidenceFile, 37)
  verify(evidenceFile, selected, now)
  success = true
  if (keep) console.log('旧版合成库所在目录', fixture)
} finally {
  rmSync(keep && success ? work : directory, { recursive: true, force: true })
}
