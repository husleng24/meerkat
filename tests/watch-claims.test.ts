import { expect, it, onTestFinished } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { refreshStories, startWatch } from '../src/app/story-tracking'
import type { Item, StoryWatch } from '../src/core/domain/types'

const plan = 'Orbit 计划支持自托管 SAML 登录'
const condition: StoryWatch = { mode: 'condition', condition: '自托管正式版支持 SAML' }
const release = 'Orbit 3.8 自托管正式版已支持 SAML 登录'

function follow(query: string, watch: StoryWatch, judgment?: string) {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  store.sources.upsert({ id: 's', name: '公告', kind: 'rss', tier: 1, enabled: true, bucketHint: 'product', failStreak: 0 })
  store.topics.setSources('ai', ['s'])
  const seed: Item = {
    id: 'seed', sourceId: 's', title: query, url: 'https://example.org/seed', summary: '', fetchedAt: 1,
    score: 10, formulaVersion: 1, bucket: 'product', alsoIn: []
  }
  store.items.upsertMany([seed])
  if (judgment) store.decisions.upsert({ itemId: seed.id, note: judgment, createdAt: 1, updatedAt: 1 })
  const { storyId } = startWatch(store, { topicId: 'ai', itemId: seed.id, watch })
  expect(storyId).toBeDefined()
  let now = store.stories.get(storyId!)!.createdAt
  return (title: string, summary = '') => {
    const id = String(++now)
    const item = { ...seed, id, title, summary, fetchedAt: now, url: 'https://example.org/' + id }
    const itemIds = store.items.recordCollection([item], [], now)
    return refreshStories(store, { now, itemIds, topicId: 'ai' })[0]!
  }
}

it.each([
  ['Orbit 3.8 自托管 SAML 上线失败', ''],
  ['Orbit 3.8 自托管版已支持 SAML 登录，但仅限内测', ''],
  ['Orbit 3.8 自托管版已支持 SAML 登录', '目前仅在测试版开放。'],
  ['Orbit 3.8 自托管正式版发布', '已支持 SAML 登录，但仅限内测。']
])('失败或受限开放不会占用正式版状态 · %s %s', (title, summary) => {
  const collect = follow(plan, condition)
  expect(collect(title, summary).updates).toEqual([])
  expect(collect(release).updates).toMatchObject([{ kind: 'condition' }])
  expect(collect(release).updates).toEqual([])
})

it.each([
  [plan, 'Nova 发布面向 Orbit 自托管版的 SAML 登录插件'],
  ['Orbit 计划上线，支持单点登录', 'Nova 官网正式上线单点登录'],
  ['Orbit 计划发布 Atlas SDK', 'Nova 发布包含 Orbit 的 Atlas SDK']
])('只在他人产品中提到目标不能关联报道 · %s', (query, title) => {
  const collect = follow(query, { mode: 'progress' })
  expect(collect(title)).toMatchObject({ added: [], updates: [] })
})

it('收购方和被收购方颠倒不构成反证，也不能掩盖方向正确的反证', () => {
  const collect = follow('Acme 计划收购 Orbit', { mode: 'counter' }, 'Acme 未完成收购 Orbit')
  expect(collect('Orbit 完成收购 Acme').updates).toEqual([])
  expect(collect('Acme 已完成对 Orbit 的收购').updates).toMatchObject([{ kind: 'counter' }])
})

it('发布关于功能的文档不能成为正式支持或反证', () => {
  const waiting = follow(plan, condition)
  const counter = follow('Orbit 计划支持 SAML', { mode: 'counter' }, 'Orbit 还不支持 SAML')
  expect(waiting('Orbit 自托管版发布 SAML 登录漏洞公告').updates).toEqual([])
  expect(counter('Orbit 发布 SAML 支持调查报告').updates).toEqual([])
  expect(waiting(release).updates).toMatchObject([{ kind: 'condition' }])
  expect(counter('Orbit 已经支持 SAML').updates).toMatchObject([{ kind: 'counter' }])
})

it('文档中的自然表达可等到正式版，并且不会提前报告测试版或云端版', () => {
  const collect = follow('Orbit 计划为自托管版增加 SAML 登录', condition)
  expect(collect('Orbit 自托管版开放 SAML 测试')).toMatchObject({ added: [{ sourceId: 's' }], updates: [] })
  expect(collect('Orbit 3.8 云端版已支持 SAML 登录').updates).toEqual([])
  expect(collect(release).updates).toMatchObject([{ kind: 'condition' }])
})

it.each([
  ['Acme plans to launch Atlas', 'Acme launches Atlas'],
  ['Orbit plans SAML support', 'Orbit now supports SAML']
])('英文计划词不是产品标识 · %s', (query, title) => {
  const collect = follow(query, { mode: 'progress' })
  expect(collect(title).updates).toMatchObject([{ kind: 'progress' }])
})

it('已经支持与已支持只产生一次反证提醒', () => {
  const collect = follow(plan, { mode: 'counter' }, 'Orbit 自托管版还不支持 SAML')
  expect(collect('Orbit 自托管版已经支持 SAML 登录').updates).toMatchObject([{ kind: 'counter' }])
  expect(collect('Orbit 自托管版已支持 SAML 登录').updates).toEqual([])
})

it.each(['May', 'June'])('英文日期 %s 12 不会掩盖发布，带日期的推测仍不能提前报告', month => {
  const collect = follow('Orbit plans SAML support', { mode: 'progress' })
  expect(collect('Orbit may support SAML').updates).toEqual([])
  expect(collect('Orbit may announce it now supports SAML on May 12').updates).toEqual([])
  const title = 'Orbit now supports SAML as of ' + month + ' 12'
  expect(collect(title).updates).toMatchObject([{ kind: 'progress' }])
  expect(collect(title).updates).toEqual([])
})
