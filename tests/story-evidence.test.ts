import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import * as claims from '../src/core/domain/story-claim'
import { refreshStories } from '../src/app/story-tracking'
import type { Story, Item } from '../src/core/domain/types'

const query = 'Orbit 计划支持自托管 SAML 登录'
const story: Story = {
  id: 'w', title: query, query, aliases: ['登录', 'Orbit', 'SAML'], itemId: 'base', topicId: 'ai',
  status: 'active', missCount: 0, watch: { mode: 'progress' }, createdAt: 2, updatedAt: 2
}
function item(id: string, title: string, sourceId = 's', fetchedAt = 4): Item {
  return { id, title, summary: '', sourceId, url: 'https://example.org/' + id,
    bucket: 'product', score: 10, formulaVersion: 1, alsoIn: [], fetchedAt }
}

function setup() {
  const s = createMemoryStore()
  for (const id of ['s', 'other']) {
    s.sources.upsert({ id, name: id, kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
  }
  s.topics.setSources('ai', ['s', 'other'])
  s.items.upsertMany([item('base', query, 's', 1)])
  s.stories.create(story)
  s.stories.addItems('w', ['base'], 2)
  const collect = (items: Item[], now = 4) => {
    s.items.upsertMany(items)
    return refreshStories(s, { topicId: 'ai', now, itemIds: items.map(i => i.id) })[0]!
  }
  return { s, collect }
}

afterEach(() => vi.restoreAllMocks())

it('旧版号仅在摘要里时仍能去重并关联撤回，不会被新版覆盖', () => {
  const { s, collect } = setup()
  const first = { ...item('first', 'Orbit 自托管 SAML 登录', 's', 3), summary: '3.8 自托管正式版已支持 SAML 登录' }
  expect(collect([first], 3).updates).toHaveLength(1)
  expect(collect([item('newer', 'Orbit 3.9 自托管正式版已支持 SAML 登录')]).updates).toHaveLength(1)
  const result = collect([
    item('repost', 'Orbit 3.8 自托管正式版已支持 SAML 登录', 's', 5),
    item('withdrawal', 'Orbit 3.8 官方撤回自托管正式版支持 SAML 登录的公告', 's', 5)
  ], 5)
  expect(result.updates).toMatchObject([{ kind: 'correction', previous: first.title }])
  s.close()
})

it('通用别名和同公司其他产品都不能成为个人关联，相关但尚未上线的报道仍能收录', () => {
  const { s, collect } = setup()
  s.stories.update('w', { watch: { mode: 'condition', condition: '自托管正式版支持 SAML' } })
  const result = collect([
    item('city', '成都计划新建两所大学，登录招生信息网可报名', 'other'),
    item('nova', 'Nova 自托管正式版已支持 SAML 登录', 'other'),
    item('unrelated', 'Orbit 推出新的云端推理服务', 'other'),
    item('trial', 'Orbit 自托管版开放 SAML 测试'),
    item('plan', 'Orbit 自托管 SAML 登录延期')
  ])
  expect(result.updates).toEqual([])
  expect(s.stories.itemIds('w').sort()).toEqual(['base', 'plan', 'trial'])
  expect(s.sources.remove('other').action).toBe('delete')
  s.close()
})

it('只读取候选版本与对应目标最近一次提醒，每份相同证据在整批只解析一次', () => {
  const { s, collect } = setup()
  const release = (v: number) => 'Orbit ' + v + '.1 自托管正式版已支持 SAML 登录'
  const old = Array.from({ length: 200 }, (_, i) => item('v' + i, release(i), 's', 3))
  collect(old, 3)
  const inspect = vi.spyOn(claims, 'inspect')
  const history = vi.spyOn(s.stories, 'updates')
  const evidence = vi.spyOn(s.stories, 'evidence')
  const result = collect([
    item('new', release(200)), item('copy', release(42)),
    item('withdrawn', 'Orbit 71.1 官方撤回自托管正式版支持 SAML 的公告')
  ])
  expect(result.updates.map(u => u.kind).sort()).toEqual(['correction', 'progress'])
  expect(result.updates.find(u => u.kind === 'correction')?.previous).toBe(release(71))
  expect(inspect.mock.calls.length).toBeLessThanOrEqual(6)
  expect(history.mock.calls.some(([, limit]) => limit === undefined || limit < 0)).toBe(false)
  expect(evidence.mock.calls.every(([, ids]) => ids !== undefined)).toBe(true)
  s.close()
})

it.each(['标题', '摘要', '无版本转载'] as const)('按当前事实读取比较状态，保留原文且允许更正和恢复 · %s', (mode) => {
  const { s, collect } = setup()
  const release = (id: string, version: number, now: number) => {
    const label = mode === '无版本转载' ? '' : version + '.1 '
    const text = label + '自托管正式版已支持 SAML 登录'
    return mode === '摘要'
      ? { ...item(id, 'Orbit 自托管 SAML 登录', 's', now), summary: text }
      : item(id, 'Orbit ' + text, 's', now)
  }
  const count = 200
  const initial = collect(Array.from({ length: count }, (_, i) => release('old-' + i, i, 3)), 3)
  expect(initial.updates).toHaveLength(mode === '无版本转载' ? 1 : count)
  const compare = vi.spyOn(s.stories, 'comparison')
  const inspect = vi.spyOn(claims, 'inspect')
  const result = collect([release('new', 201, 4), release('copy', 42, 4)])
  expect(result.updates).toHaveLength(mode === '无版本转载' ? 0 : 1)
  const { known, history } = compare.mock.results[0]!.value
  expect(known.length).toBeLessThanOrEqual(1)
  expect(history.length).toBeLessThanOrEqual(2)
  expect(inspect.mock.calls.length).toBeLessThanOrEqual(5)
  expect(s.stories.evidence(story.id)).toHaveLength(count + 3)
  const version = mode === '无版本转载' ? '' : '42.1 '
  const change = (at: number, text: string) => collect([item('revision-' + at, 'Orbit ' + version + text, 's', at)], at)
  expect(change(5, '官方撤回自托管正式版支持 SAML 登录的公告').updates).toMatchObject([{ kind: 'correction' }])
  expect(collect([release('late', 42, 6)], 6).updates).toEqual([])
  expect(change(7, '自托管正式版恢复支持 SAML 登录').updates).toHaveLength(1)
  expect(collect([release('again', 42, 8)], 8).updates).toEqual([])
  s.close()
})

it('按报道中实际生效的范围和版本查找历史，计划里的另一版本不能替代它', () => {
  const { s, collect } = setup()
  const article = (id: string, summary: string) => ({ ...item(id, 'Orbit SAML 登录公告', 's', 3), summary })
  collect([
    article('local', '3.8 自托管正式版已支持 SAML 登录，计划在 4.0 发布更多功能'),
    article('cloud', '3.8 云端正式版已支持 SAML 登录'),
    article('plan', '计划在 3.8 自托管正式版支持 SAML 登录')
  ], 3)
  const compare = vi.spyOn(s.stories, 'comparison')
  expect(collect([item('again', 'Orbit 3.8 自托管正式版已支持 SAML 登录')]).updates).toEqual([])
  expect(compare.mock.results[0]!.value.known).toMatchObject([{ itemId: 'local' }])
  s.close()
})

it('无进展的无关候选不会读取历史正文或完整进展', () => {
  const { s, collect } = setup()
  const history = vi.spyOn(s.stories, 'updates')
  const evidence = vi.spyOn(s.stories, 'evidence')
  collect([item('ad', '登录即可报名')])
  expect(history).not.toHaveBeenCalled()
  expect(evidence.mock.calls.every(([, ids]) => !!ids)).toBe(true)
  s.close()
})
