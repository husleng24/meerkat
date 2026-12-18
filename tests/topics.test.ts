import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { replaceTopicSource } from '../src/app/topics'
import type { Store } from '../src/core/ports/store'
import type { Brief, Item, Source } from '../src/core/domain/types'

const T = 1_761_000_000_000

function src(id: string): Source {
  return {
    id,
    name: id,
    kind: 'rss',
    url: `https://example.com/${id}.xml`,
    tier: 1,
    bucketHint: 'product',
    enabled: true,
    failStreak: 0
  }
}

function item(id: string): Item {
  return {
    id,
    sourceId: 's1',
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    summary: '',
    bucket: 'product',
    score: 10,
    formulaVersion: 1,
    alsoIn: [],
    fetchedAt: T
  }
}

function brief(id: string, topicId: string, date = '2026-10-30'): Brief {
  return {
    id,
    date,
    topicId,
    markdown: `# 简报 ${topicId}`,
    model: 'test',
    tokensIn: 0,
    tokensOut: 0,
    createdAt: T
  }
}

describe('主题仓储', () => {
  let s: Store
  beforeEach(() => {
    s = createMemoryStore()
    s.sources.upsertMany([src('s1'), src('s2')])
  })

  it('新库自带一个 ai 主题', () => {
    expect(s.topics.list().map((t) => t.id)).toEqual(['ai'])
    expect(s.topics.get('ai')!.name).toBe('AI 综合')
  })

  it('可新增、改名、删除', () => {
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片与算力' })
    expect(s.topics.list()).toHaveLength(2)

    s.topics.upsert({ ...s.topics.get('chip')!, name: '芯片', enabled: false })
    expect(s.topics.get('chip')!.name).toBe('芯片')
    expect(s.topics.get('chip')!.enabled).toBe(false)

    s.topics.remove('chip')
    expect(s.topics.get('chip')).toBeUndefined()
  })

  it('源归属按主题分别记，同一个源可以同时在两个主题里', () => {
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
    s.topics.setSources('ai', ['s1', 's2'])
    s.topics.setSources('chip', ['s2'])
    expect(s.topics.sourceIds('ai').sort()).toEqual(['s1', 's2'])
    expect(s.topics.sourceIds('chip')).toEqual(['s2'])

    s.topics.removeSource('chip', 's2')
    expect(s.topics.sourceIds('chip')).toEqual([])
    expect(s.topics.sourceIds('ai')).toHaveLength(2)
  })

  it('setSources 是替换而不是追加', () => {
    s.topics.setSources('ai', ['s1', 's2'])
    s.topics.setSources('ai', ['s1'])
    expect(s.topics.sourceIds('ai')).toEqual(['s1'])
  })

  it('删主题会级联删掉它的源归属', () => {
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
    s.topics.setSources('chip', ['s1'])
    s.topics.remove('chip')
    expect(s.topics.sourceIds('chip')).toEqual([])
  })

  it.each(['判断', '收藏'])('移除带有%s的源时，保留原文与个人记录，停止所有主题的后续采集', (kind) => {
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
    s.topics.setSources('ai', ['s1', 's2'])
    s.topics.setSources('chip', ['s1'])
    const original = item('i1')
    s.items.upsertMany([original])
    if (kind === '收藏') s.flags.set('i1', { isSaved: true })
    else s.decisions.upsert({ itemId: 'i1', note: '保留原文核实', createdAt: T, updatedAt: T })
    s.sources.remove('s1')
    expect(s.items.get('i1')).toMatchObject(original)
    if (kind === '收藏') expect(s.flags.byFlag('isSaved', true)).toEqual(['i1'])
    else expect(s.decisions.recent(0)).toMatchObject([{ itemId: 'i1', note: '保留原文核实' }])
    expect(s.sources.get('s1')?.enabled).toBe(false)
    expect(s.topics.sourceIds('ai')).toEqual(['s2'])
    expect(s.topics.sourceIds('chip')).toEqual([])
  })

  it('删除预览只统计该源的条目、判断和有效收藏', () => {
    s.items.upsertMany([item('a'), item('b'), { ...item('c'), sourceId: 's2' }])
    s.flags.set('a', { isSaved: true })
    s.flags.set('b', { isSaved: false })
    s.flags.set('c', { isSaved: true })
    s.decisions.upsert({ itemId: 'a', note: '观察', createdAt: T, updatedAt: T })
    expect(s.sources.removalImpact('s1')).toEqual({ items: 2, saved: 1, decisions: 1, linkedItems: 0, action: 'archive' })
  })

  it('移除时复核事件引用，跨判断、会话和跟踪去重，清除引用后单独的快照不锁定来源', () => {
    const eventKey = 'manual:m1'
    s.items.upsertMany([item('a'), item('b'), { ...item('c'), sourceId: 's2' }])
    s.manualEvents.upsert({
      id: 'm1', entityId: 'org', title: '手动事件', event: 'product', eventKey,
      itemIds: ['a', 'b', 'missing'], createdAt: T, updatedAt: T
    })
    expect(s.sources.removalImpact('s1').action).toBe('delete')
    s.eventNotes.upsert({ eventKey, note: '跟进', createdAt: T, updatedAt: T })
    expect(s.sources.remove('s1').action).toBe('archive')
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'guard', name: '跟进' })
    s.chat.create({
      id: 'thread', title: '评论', topicId: 'guard', scope: 'event', eventKey, itemId: 'a',
      model: 'test', createdAt: T, updatedAt: T, archived: false
    })
    s.stories.create({
      id: 'story', title: '跟踪', topicId: 'guard', eventKey, itemId: 'b', query: '', aliases: [],
      status: 'active', missCount: 0, createdAt: T, updatedAt: T
    })
    s.stories.addItems('story', ['b', 'c'], T)
    expect(s.sources.removalImpact('s1')).toMatchObject({ items: 2, linkedItems: 2, action: 'archive' })
    expect(s.sources.removalImpact('s2')).toMatchObject({ items: 1, linkedItems: 1, action: 'archive' })
    s.eventNotes.remove(eventKey)
    expect(s.sources.removalImpact('s1').action).toBe('archive')
    s.topics.remove('guard')
    expect(s.sources.remove('s1').action).toBe('delete')
    expect(s.items.get('a')).toBeUndefined()
  })

  it('旧手动事件尚无快照键时按原键保护素材，无个人引用的事件不影响删除', () => {
    s.items.upsertMany([item('a'), { ...item('b'), sourceId: 's2' }])
    for (const id of ['a', 'b']) {
      s.manualEvents.upsert({ id, entityId: 'org', title: id, event: 'product', itemIds: [id], createdAt: T, updatedAt: T })
    }
    s.eventNotes.upsert({ eventKey: 'manual:a', note: '旧判断', createdAt: T, updatedAt: T })
    expect(s.sources.remove('s1').action).toBe('archive')
    expect(s.sources.remove('s2').action).toBe('delete')
  })

  it('只替换指定主题内的源，保留其他归属、启用状态与历史条目', () => {
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
    for (let i = 0; i < 3; i++) s.sources.recordFailure('s1', '超时')
    s.sources.recordSuccess('s2', 10, 50)
    s.sources.upsert(src('s3'))
    s.topics.setSources('ai', ['s1', 's3'])
    s.topics.setSources('chip', ['s1'])
    s.items.upsertMany([item('i1')])
    expect(replaceTopicSource(s, { topicId: 'ai', fromId: 's1', toId: 's2' })).toEqual({ ok: true })
    expect(s.topics.sourceIds('ai').sort()).toEqual(['s2', 's3'])
    expect(s.topics.sourceIds('chip')).toEqual(['s1'])
    expect(s.sources.get('s1')!.enabled).toBe(true)
    expect(s.items.get('i1')).toBeDefined()
  })

  it('替换前重新核验原归属和候选可用性，失效的建议不能改变归属', () => {
    s.topics.setSources('ai', ['s1'])
    for (let i = 0; i < 3; i++) s.sources.recordFailure('s1', '超时')
    s.sources.recordSuccess('s2', 10, 50)
    s.sources.upsert({ ...src('s2'), enabled: false })
    const input = { topicId: 'ai', fromId: 's1', toId: 's2' }
    expect(replaceTopicSource(s, input).ok).toBe(false)
    expect(s.topics.sourceIds('ai')).toEqual(['s1'])
    s.sources.upsert(src('s2'))
    s.topics.removeSource('ai', 's1')
    expect(replaceTopicSource(s, input).ok).toBe(false)
    expect(s.topics.sourceIds('ai')).toEqual([])
  })

  it('换源第二步失败时连同新加入的候选一起回滚', () => {
    s.topics.setSources('ai', ['s1'])
    for (let i = 0; i < 3; i++) s.sources.recordFailure('s1', '超时')
    s.sources.recordSuccess('s2', 10, 50)
    vi.spyOn(s.topics, 'removeSource').mockImplementationOnce(() => { throw new Error('写入失败') })
    expect(() => replaceTopicSource(s, { topicId: 'ai', fromId: 's1', toId: 's2' })).toThrow('写入失败')
    expect(s.topics.sourceIds('ai')).toEqual(['s1'])
  })
})

describe('简报按主题隔离', () => {
  let s: Store
  beforeEach(() => {
    s = createMemoryStore()
    s.sources.upsertMany([src('s1')])
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
    s.briefs.save(brief('2026-10-30-ai', 'ai'))
    s.briefs.save(brief('2026-10-30-chip', 'chip'))
    s.briefs.save(brief('2026-10-29-ai', 'ai', '2026-10-29'))
  })

  it('latest 只返回该主题的最近一期', () => {
    expect(s.briefs.latest('ai')!.markdown).toContain('ai')
    expect(s.briefs.latest('chip')!.date).toBe('2026-10-30')
  })

  it('同一天两个主题各有一条，互不覆盖', () => {
    expect(s.briefs.byDate('2026-10-30', 'ai')!.date).toBe('2026-10-30')
    expect(s.briefs.byDate('2026-10-30', 'chip')!.date).toBe('2026-10-30')
  })

  it('list 按主题过滤，不传主题时跨主题', () => {
    expect(s.briefs.list(10, 'ai')).toHaveLength(2)
    expect(s.briefs.list(10, 'chip')).toHaveLength(1)
    expect(s.briefs.list(10)).toHaveLength(3)
  })

  it('删除后重建同名主题不继承简报、评测、排程和关联，其他主题不受影响', () => {
    const topic = s.topics.get('chip')!
    s.items.upsertMany([item('i1')])
    s.flags.set('i1', { isSaved: true })
    for (const topicId of ['chip', 'ai']) {
      s.items.markBriefed(['i1'], T, topicId)
      s.settings.set(`schedule.lastRunAt.${topicId}`, T)
      s.prompts.addEvaluation({
        id: topicId, topicId, profileId: 'p', profileName: '模板', profileVersion: 1,
        rating: 5, metrics: {}, createdAt: T
      })
      s.chat.create({
        id: topicId, title: '对话', topicId, scope: 'brief', model: 'test',
        createdAt: T, updatedAt: T, archived: false
      })
      s.stories.create({
        id: topicId, title: '跟踪', query: '事件', aliases: [], topicId,
        status: 'active', missCount: 0, createdAt: T, updatedAt: T
      })
    }
    expect(s.topics.removalImpact('chip')).toEqual({ briefs: 1, evaluations: 1, threads: 1, stories: 1 })
    s.topics.remove('chip')
    s.topics.upsert(topic)
    expect(s.briefs.latest('chip')).toBeUndefined()
    expect(s.prompts.evaluations('chip')).toEqual([])
    expect(s.settings.get('schedule.lastRunAt.chip')).toBeUndefined()
    expect(s.items.briefedIds(0, 'chip').size).toBe(0)
    expect(s.chat.threads('chip')).toEqual([])
    expect(s.stories.get('chip')).toBeUndefined()
    expect(s.flags.get('i1')?.isSaved).toBe(true)
    expect(s.briefs.list(10, 'ai')).toHaveLength(2)
    expect(s.prompts.evaluations('ai')).toHaveLength(1)
    expect(s.settings.get('schedule.lastRunAt.ai')).toBe(T)
    expect(s.chat.threads('ai')).toHaveLength(1)
    expect(s.stories.get('ai')).toBeDefined()
  })
})

describe('已推送记录按主题隔离', () => {
  let s: Store
  beforeEach(() => {
    s = createMemoryStore()
    s.sources.upsertMany([src('s1')])
    s.items.upsertMany([item('i1'), item('i2')])
    s.topics.upsert({ ...s.topics.get('ai')!, id: 'chip', name: '芯片' })
  })

  it('A 主题推过的条目，B 主题仍然算新', () => {
    s.items.markBriefed(['i1'], T, 'ai')
    expect(s.items.briefedIds(T - 1, 'ai').has('i1')).toBe(true)
    expect(s.items.briefedIds(T - 1, 'chip').has('i1')).toBe(false)
  })

  it('不传主题时返回全局已推送集合（诊断用）', () => {
    s.items.markBriefed(['i1'], T, 'ai')
    s.items.markBriefed(['i2'], T, 'chip')
    expect([...s.items.briefedIds(T - 1)].sort()).toEqual(['i1', 'i2'])
  })

  it('重复标记同一主题不产生重复行', () => {
    s.items.markBriefed(['i1'], T, 'ai')
    s.items.markBriefed(['i1'], T + 1000, 'ai')
    expect(s.items.briefedIds(T - 1, 'ai').size).toBe(1)
  })
})
