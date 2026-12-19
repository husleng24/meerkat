import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { COLLECT_DEFAULTS, runCollect } from '../src/app/run-collect'
import { configureWatch, refreshStories, startWatch } from '../src/app/story-tracking'
import { weeklyReview } from '../src/app/weekly-review'
import type { Item, StoryWatch } from '../src/core/domain/types'

const start = Date.UTC(2026, 11, 18)
const seed = 'Orbit 计划支持自托管 SAML 登录'
const title = 'Orbit 自托管 SAML 登录公告'
const wait = { mode: 'condition', condition: '自托管正式版支持 SAML' } as const
const release = '3.8 自托管正式版已支持 SAML 登录'
const next = '3.9 自托管正式版已支持 SAML 登录'
const withdrawn = '官方撤回本公告'
let store: ReturnType<typeof createMemoryStore>

function report(summary: string, sourceId = 'a', id = 'post', headline = title): Item {
  return { id, sourceId, title: headline, url: 'https://example.org/' + id, summary, fetchedAt: start,
    bucket: 'product', score: 8, formulaVersion: 1, alsoIn: [] }
}

function begin(watch: StoryWatch, query = seed) {
  store.items.upsertMany([report('', 'a', 'seed', query)])
  store.chat.create({ id: 'thread', topicId: 'ai', scope: 'item', itemId: 'seed', title: query, model: 'demo',
    createdAt: start, updatedAt: start, archived: false })
  const result = startWatch(store, { topicId: 'ai', itemId: 'seed', watch })
  expect(result.ok).toBe(true)
  return result.storyId!
}

function collect(offset: number, ...reports: Item[]) {
  const now = start + offset
  const itemIds = store.items.recordCollection(reports.map(item => ({ ...item, fetchedAt: now })), [], now)
  const sourceStats = ['a', 'b'].map(sourceId => ({ sourceId, name: sourceId, ok: true }))
  return refreshStories(store, { topicId: 'ai', now, itemIds, sourceStats })[0]!
}

async function ingest(at: number, headline: string, options: Partial<Pick<Item, 'summary' | 'sourceId' | 'url' | 'publishedAt'>> = {}) {
  const now = start + at
  const { sourceId = 'a', ...overrides } = options
  const item = { title: headline, summary: '', url: 'https://example.org/release', ...overrides }
  const result = await runCollect({
    store, clock: () => now,
    fetchSource: async (s) => ({ ok: true, ms: 1, items: s.id === sourceId ? [item] : [] })
  }, { ...COLLECT_DEFAULTS, now })
  return refreshStories(store, { ...result, topicId: 'ai', now })[0]!
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(start)
  store = createMemoryStore()
  for (const id of ['a', 'b']) {
    store.sources.upsert({ id, name: id, tier: 1, enabled: true, kind: 'rss', bucketHint: 'product', failStreak: 0 })
  }
  store.topics.setSources('ai', ['a', 'b'])
})

afterEach(() => {
  store.close()
  vi.restoreAllMocks()
})

describe('当前条件和历史提醒', () => {
  it.each(['X', 'Orbit'])('保留主体 %s，共用产品和第三方兼容消息不能提前消耗提醒', async actor => {
    begin({ mode: 'progress' }, actor + ' 计划发布 Atlas')
    const observe = async (at: number, title: string) =>
      (await ingest(at, title, { url: 'https://example.org/' + at })).updates.length
    expect([
      await observe(1, 'Nova 正式发布 Atlas'),
      await observe(2, 'Nova 正式发布兼容 ' + actor + ' Atlas 的插件'),
      await observe(3, actor + ' 正式发布 Atlas')
    ]).toEqual([0, 0, 1])
  })

  it('无法识别主体时不把产品相同的任意发布当成进展', async () => {
    begin({ mode: 'progress' }, '某 计划发布 Atlas')
    expect((await ingest(1, 'Nova 正式发布 Atlas')).updates).toEqual([])
  })

  it('原地址改回曾用过的标题，明确的新发布时间可建立下一次变化，原样重抓不能', async () => {
    begin({ mode: 'condition', condition: '停止支持 SAML' }, 'Orbit 计划支持 SAML')
    const stop = 'Orbit 停止支持 SAML'
    const observe = (at: number, headline: string, published: number) =>
      ingest(at, headline, { publishedAt: start + published })
    expect((await observe(1, stop, 1)).updates).toHaveLength(1)
    expect((await observe(2, 'Orbit 恢复支持 SAML', 2)).updates).toEqual([])
    expect((await observe(3, stop, 1)).updates).toEqual([])
    expect((await observe(4, stop, 4)).updates).toHaveLength(1)
    expect((await observe(5, stop, 4)).updates).toEqual([])
  })

  it('只提醒停止支持时，静默恢复也会重置比较状态，重复转载不改变它', () => {
    const id = begin({ mode: 'condition', condition: '停止支持 SAML' }, 'Orbit 计划支持 SAML')
    const observe = (at: number, action: string) => collect(at, report('', 'a', String(at), 'Orbit ' + action + ' SAML'))
    expect(observe(1, '停止支持').updates).toHaveLength(1)
    expect(observe(2, '恢复支持').reminder).toBeUndefined()
    expect(observe(3, '停止支持').updates).toMatchObject([{ kind: 'condition', previous: 'Orbit 恢复支持 SAML' }])
    expect(observe(4, '停止支持').updates).toEqual([])
    expect(observe(5, '恢复支持').updates).toEqual([])
    expect(observe(6, '停止支持').updates).toHaveLength(1)
    expect(store.stories.updates(id)).toHaveLength(3)
  })

  it('静默撤回不随原文替换成其他版本而丢失，旧报道不能触发提醒', () => {
    begin(wait)
    const stop = report('3.8 自托管正式版已停止支持 SAML 登录')
    expect(collect(1, { ...stop, publishedAt: start - 2 }).updates).toEqual([])
    expect(collect(2, { ...report(next), publishedAt: start - 1 }).updates).toHaveLength(1)
    expect(collect(3, { ...report(release, 'b', 'copy'), publishedAt: start - 5 }).updates).toEqual([])
    expect(collect(4, report('3.8 自托管正式版恢复支持 SAML 登录')).updates).toHaveLength(1)
  })

  it('静默记录普通发布后仍可等待明确恢复，转载恢复消息不重复提醒', () => {
    begin({ mode: 'condition', condition: '恢复支持 SAML' })
    expect(collect(1, report(release)).updates).toEqual([])
    const restored = '3.8 自托管正式版恢复支持 SAML 登录'
    expect(collect(2, report(restored)).updates).toMatchObject([{ kind: 'condition' }])
    expect(collect(3, report(restored, 'b', 'copy')).updates).toEqual([])
  })

  it('等待更具体的条件时，保留同阶段新增的限定信息', () => {
    begin({ mode: 'condition', condition: '支持 SAML 单点登录' })
    expect(collect(1, report(release)).updates).toEqual([])
    expect(collect(2, report('3.8 自托管正式版已支持 SAML 单点登录')).updates).toHaveLength(1)
  })

  it('修改规则后同址首次补入支持信息应命中，再改投递方式或改回条件不重报', () => {
    const id = begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const post = (text: string) => report(text, 'a', 'post', 'Orbit 3.8 正式发布')
    expect(collect(1, post('')).updates).toHaveLength(1)
    const goal = { mode: 'condition', condition: '支持 SAML' } as const
    expect(configureWatch(store, id, goal).ok).toBe(true)
    const changed = collect(2, post('已支持 SAML'))
    expect(changed.updates).toMatchObject([{ kind: 'condition', previous: 'Orbit 3.8 正式发布' }])
    expect(configureWatch(store, id, { mode: 'weekly' }).ok).toBe(true)
    expect(collect(3, post('现已支持 SAML')).updates).toEqual([])
    expect(configureWatch(store, id, goal).ok).toBe(true)
    expect(collect(4, post('已正式支持 SAML')).updates).toEqual([])
    expect(store.stories.updates(id)).toHaveLength(2)
  })

  it('反证改为核对新的判断，不会把此前同阶段的反证当成已满足', () => {
    const id = begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const save = (note: string) => store.decisions.upsert({ itemId: 'seed', note, createdAt: start, updatedAt: start })
    save('Orbit 还不支持 LDAP')
    expect(configureWatch(store, id, { mode: 'counter' }).ok).toBe(true)
    const post = (summary: string) => report(summary, 'a', 'post', 'Orbit 3.8 公告')
    expect(collect(1, post('已支持 LDAP')).updates).toMatchObject([{ kind: 'counter' }])
    save('Orbit 还不支持 SAML')
    expect(collect(2, post('已支持 SAML')).updates).toMatchObject([{ kind: 'counter' }])
    expect(collect(3, post('已经支持 SAML')).updates).toEqual([])
    save('Orbit 还不支持 LDAP')
    expect(collect(4, post('已经支持 LDAP')).updates).toEqual([])
  })

  it('更换部署条件保留旧提醒的撤回通道，不把旧范围的普通进展当成新命中', () => {
    const id = begin(wait)
    collect(1, report(release))
    expect(configureWatch(store, id, { mode: 'condition', condition: '云端正式版支持 SAML' }).ok).toBe(true)
    expect(collect(2, report(next, 'b', 'another')).updates).toEqual([])
    expect(collect(3, report(withdrawn)).updates).toMatchObject([{ kind: 'correction' }])
  })

  it('旧提醒不再符合新条件时仍可被原文更正', () => {
    const id = begin(wait)
    collect(1, report(release))
    expect(configureWatch(store, id, { mode: 'condition', condition: '正式支持 LDAP' }).ok).toBe(true)
    expect(collect(2, report('官方撤回 3.8 正式版支持 SAML 的公告')).updates).toMatchObject([{ kind: 'correction' }])
  })
})

describe('明确指向原公告的撤回', () => {
  it('同源同址出现其他主体或产品的自撤时，不改写跟踪对象', async () => {
    begin({ mode: 'condition', condition: '支持 SAML' }, 'Orbit 发布 Atlas v1')
    expect((await ingest(1, 'Orbit Atlas v3 公告', { summary: '已支持 SAML 登录' })).updates).toHaveLength(1)
    expect((await ingest(2, 'Other Beacon v3 官方撤回本公告')).updates).toEqual([])
    expect((await ingest(3, 'Orbit Beacon v3 官方撤回本公告')).updates).toEqual([])
    expect((await ingest(4, '星云科技官方撤回本公告')).updates).toEqual([])
    expect((await ingest(5, 'Orbit Atlas v3 官方撤回本公告')).updates).toMatchObject([{ kind: 'correction' }])
  })

  it('采集归一化后原文改标题仍能唯一撤回，拒绝异源、异址、版本冲突和重复撤回', async () => {
    const id = begin(wait)
    const url = 'https://example.org/release'
    const first = await ingest(1, title, { summary: release, url: url + '?utm_source=feed' })
    expect(first.updates).toHaveLength(1)
    expect((await ingest(2, withdrawn, { url: url + '/other' })).updates).toEqual([])
    expect((await ingest(3, withdrawn, { sourceId: 'b' })).updates).toEqual([])
    expect((await ingest(4, '官方撤回本公告中的 3.7 版本')).updates).toEqual([])
    const correction = await ingest(5, withdrawn)
    expect(correction.updates).toMatchObject([{
      kind: 'correction', subject: { version: '3.8', object: 'saml' }, evidence: { title: withdrawn }
    }])
    expect(correction.updates[0]!.evidence.itemId).not.toBe(first.updates[0]!.evidence.itemId)
    expect((await ingest(6, '本公告已撤回')).updates).toEqual([])
    expect((await ingest(7, title, { summary: release, sourceId: 'b', url: url + '/copy' })).updates).toEqual([])
    expect(store.stories.updates(id).at(-1)?.evidence).toEqual(first.updates[0]!.evidence)
  })

  it('按唯一的原文提醒补足缺失的版本，保留原文，阻止迟到的转载并允许明确恢复', () => {
    const id = begin(wait)
    collect(1, report(release))
    collect(2, report(next, 'b', 'new'))
    const changes = collect(3, report(withdrawn)).updates
    expect(changes).toMatchObject([{ kind: 'correction', previous: expect.stringContaining('3.8'), evidence: { summary: withdrawn } }])
    expect(collect(4, report(release, 'b', 'copy')).updates).toEqual([])
    expect(collect(5, report('3.8 自托管正式版恢复支持 SAML 登录')).updates).toHaveLength(1)
    expect(collect(6, report(withdrawn)).updates).toMatchObject([{ kind: 'correction' }])
    expect(store.stories.updates(id)).toHaveLength(5)
  })

  it('不猜测其他文章、冲突版本或同一篇文章中多个版本的撤回对象', () => {
    begin(wait)
    collect(1, report(release))
    expect(collect(2, report(withdrawn, 'a', 'another')).updates).toEqual([])
    expect(collect(3, report('官方撤回本公告中的 3.7 发布说明')).updates).toEqual([])
    expect(collect(4, report(next)).updates).toHaveLength(1)
    expect(collect(5, report(withdrawn)).updates).toEqual([])
  })
})

describe('同一篇报道中的多项变化', () => {
  it('停止支持某产品不能撤回该产品的正式发布', async () => {
    begin({ mode: 'condition', condition: '正式发布 Atlas' }, 'Orbit 发布 Atlas v1')
    expect((await ingest(1, 'Orbit 正式发布 Atlas v3')).updates).toHaveLength(1)
    expect((await ingest(2, 'Orbit 停止支持 Atlas v3')).updates).toEqual([])
  })

  it('同一产品同版本的两个功能分别提醒，明确停止支持只更正对应对象', () => {
    begin({ mode: 'progress' }, 'Orbit 发布 Atlas v1')
    const post = (text: string, source = 'a') => report(text, source, 'post', 'Orbit Atlas v3 公告')
    const saml = post('已支持 SAML 登录')
    const oauth = post('已支持 OAuth 登录', 'b')
    const first = collect(1, saml, oauth)
    expect(first.updates.map(u => u.subject?.object).sort()).toEqual(['oauth', 'saml'])
    expect(collect(2, oauth, saml).updates).toEqual([])
    expect(collect(3, post(withdrawn)).updates).toEqual([])
    expect(collect(4, post('停止支持 OAuth 登录')).updates)
      .toMatchObject([{ kind: 'correction', previous: expect.stringContaining('OAuth') }])
    expect(collect(5, saml).updates).toEqual([])
  })

  it.each(['', '通过 ', '基于 '])('未提醒过的 OAuth 撤回不能更正同一产品的 SAML 提醒 · %s', prefix => {
    begin({ mode: 'condition', condition: '支持 SAML' }, 'Orbit 发布 Atlas v1')
    const post = (text: string) => report(text, 'a', 'post', 'Orbit Atlas v3 公告')
    expect(collect(1, post('已支持' + prefix + 'SAML 登录')).updates).toHaveLength(1)
    expect(collect(2, post('停止支持' + prefix + 'OAuth 登录')).updates).toEqual([])
    expect(collect(3, post('停止支持 SAML 登录')).updates).toMatchObject([{ kind: 'correction' }])
  })

  it('跟踪产品时独立的停止支持不指向另一项功能的原提醒', () => {
    begin({ mode: 'progress' }, 'Orbit 发布 Atlas v1')
    const post = (text: string) => report(text, 'a', 'post', 'Orbit Atlas v3 公告')
    collect(1, post('已支持 SAML 登录'))
    const [stop] = collect(2, post('停止支持 OAuth 登录')).updates
    expect(stop?.subject?.object).toBe('oauth')
    expect(stop?.previous).not.toContain('SAML')
    expect(collect(3, post('已支持 SAML 登录')).updates).toEqual([])
  })

  it.each(['Orbit Atlas v3 公告', 'Orbit Atlas v3 正式发布'])('仅在摘要自撤时也能唯一关联到功能 · %s', headline => {
    begin({ mode: 'condition', condition: '支持 SAML' }, 'Orbit 发布 Atlas v1')
    const post = (text: string) => report(text, 'a', 'post', headline)
    collect(1, post('已支持 SAML 登录'))
    expect(collect(2, post(withdrawn)).updates)
      .toMatchObject([{ kind: 'correction', subject: { version: '3', object: 'saml' } }])
  })

  it('中文功能按动作对象区分，之后同一功能的转载不重复提醒', () => {
    begin({ mode: 'progress' }, 'Orbit 计划发布')
    const post = (text: string) => report(text, 'a', 'post', 'Orbit 3.8 公告')
    expect(collect(1, post('已支持短信登录')).updates).toHaveLength(1)
    expect(collect(2, post('已支持指纹登录')).updates).toHaveLength(1)
    expect(collect(3, post('已经支持短信登录')).updates).toEqual([])
  })

  it('同一版本的通用发布与新增功能不会互相覆盖，重抓两份报道均不重复', () => {
    begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const a = report('已正式发布', 'a', 'post', 'Orbit 3.8 公告')
    const b = report('已支持 SAML', 'b', 'post', a.title)
    expect(collect(1, a, b).updates.map(u => u.evidence.summary).sort()).toEqual([b.summary, a.summary].sort())
    expect(collect(2, b, a).updates).toEqual([])
    expect(collect(3, report(withdrawn, 'a', 'post', a.title)).updates).toEqual([])
  })

  it('只撤回功能支持不能同时撤回该版本的通用发布', () => {
    begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const post = (text: string) => report(text, 'a', 'post', 'Orbit 3.8 公告')
    expect(collect(1, post('已正式发布')).updates).toHaveLength(1)
    expect(collect(2, post('已支持 SAML')).updates).toHaveLength(1)
    expect(collect(3, post('官方撤回本公告中的 SAML 支持')).updates)
      .toMatchObject([{ kind: 'correction', previous: expect.stringContaining('SAML') }])
    expect(collect(4, post('已重新正式发布')).updates).toEqual([])
    expect(collect(5, post('已恢复支持 SAML')).updates).toHaveLength(1)
  })

  it('同一公告同一版本里不同的明确支持对象独立比较', () => {
    begin({ mode: 'progress' }, 'Orbit 计划发布 3.8')
    const a = report('已支持 SAML', 'a', 'post', 'Orbit 3.8 公告')
    const b = report('已支持 LDAP', 'b', 'post', a.title)
    expect(collect(1, a, b).updates).toHaveLength(2)
    expect(collect(2, b, a).updates).toEqual([])
    expect(collect(3, report(withdrawn, 'a', 'post', a.title)).updates).toEqual([])
  })

  it('跨版本原文明确指向单个版本时才关联，其他版本的状态不受影响', () => {
    begin(wait)
    collect(1, report(release), report(next, 'b'))
    expect(collect(2, report(withdrawn)).updates).toEqual([])
    expect(collect(3, report('官方撤回本公告中的 3.8 正式版支持 SAML 登录的说明')).updates)
      .toMatchObject([{ kind: 'correction', previous: expect.stringContaining('3.8') }])
    expect(collect(4, report(next, 'b', 'other')).updates).toEqual([])
  })

  it('条件首次命中后改成每周汇总，过去符合条件的同义转载仍然保持安静', () => {
    const id = begin(wait)
    collect(1, report(release))
    expect(configureWatch(store, id, { mode: 'weekly', condition: wait.condition }).ok).toBe(true)
    expect(collect(2, report(release, 'b', 'other')).updates).toEqual([])
  })

  it('两个来源各自的版本首轮都入库，评论与提醒只送一次，原样重抓不补发', () => {
    const id = begin(wait)
    const a = report(release)
    const b = report(next, 'b')
    const first = collect(1, b, a)
    expect(first.updates.map(u => u.evidence.summary).sort()).toEqual([release, next])
    expect(first.reminder?.notice).toBeDefined()
    expect(store.stories.updates(id).map(u => u.evidence.sourceId).sort()).toEqual(['a', 'b'])
    expect(store.stories.earlierUpdates(id)).toHaveLength(1)
    expect(collect(2, a, b).updates).toEqual([])
    expect(collect(3, a).updates).toEqual([])
    const messages = store.chat.messages('thread')
    expect(messages).toHaveLength(1)
    expect(messages[0]?.content).toContain('3.8')
    expect(messages[0]?.content).toContain('3.9')
    expect(JSON.parse(messages[0]!.contextJson!).storyUpdate).toMatchObject({ count: 2, itemIds: ['post'] })
    expect(collect(4, report('官方撤回 3.8 自托管正式版支持 SAML 登录的公告')).updates)
      .toMatchObject([{ kind: 'correction', previous: expect.stringContaining('3.8') }])
  })

  it('同一版本的不同部署范围可分别进入周回顾', () => {
    begin({ mode: 'weekly' }, 'Orbit 计划支持 SAML 登录')
    const a = report(release, 'a', 'post', 'Orbit SAML 登录公告')
    const b = report('3.8 云端正式版已支持 SAML 登录', 'b', 'post', a.title)
    const first = collect(1, a, b)
    expect(first.reminder).toBeUndefined()
    expect(weeklyReview(store, start + 1).storyUpdates).toHaveLength(2)
    expect(collect(2, b, a).updates).toEqual([])
  })

  it('同批同一条目对同一事实的更正优先，不生成互相矛盾的两条提醒', () => {
    const id = begin(wait)
    const correction = report('官方撤回 3.8 自托管正式版支持 SAML 登录的公告', 'b')
    const rows = collect(1, report(release), correction)
    expect(rows.updates).toMatchObject([{ kind: 'correction', evidence: { summary: correction.summary } }])
    expect(store.stories.updates(id)).toHaveLength(1)
    expect(collect(2, correction, report(release)).updates).toEqual([])
  })
})
