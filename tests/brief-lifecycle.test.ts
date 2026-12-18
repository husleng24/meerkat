import { describe, it, expect } from 'vitest'
import {
  MIN_AFTER_FILTER,
  citedItemIds,
  extractUrls,
  filterAlreadyBriefed
} from '../src/app/brief-selection'
import { decideSave } from '../src/app/brief-save'
import { briefKind } from '../src/app/brief-trace'
import type { DedupedItem } from '../src/core/pipeline/dedupe'
import type { Brief } from '../src/core/domain/types'

function item(id: string, url = `https://e.com/${id}`): DedupedItem {
  return {
    id,
    sourceId: 's1',
    title: `标题 ${id}`,
    url,
    summary: '',
    bucket: 'product',
    score: 10,
    formulaVersion: 1,
    alsoIn: [],
    fetchedAt: 0,
    sourceName: '源'
  }
}

describe('extractUrls', () => {
  it('抽出 markdown 链接，去掉尾部标点', () => {
    expect(extractUrls('- **标题**——解读\n  [源](https://a.com/1)。')).toEqual(['https://a.com/1'])
  })
})

describe('citedItemIds', () => {
  const items = [item('a'), item('b'), item('c')]

  it('只把成稿里引用的条目标为已推送', () => {
    const md = '## 板块\n- **甲** [源](https://e.com/a)\n- **丙** [源](https://e.com/c)'
    expect(citedItemIds(new Set(extractUrls(md)), items).sort()).toEqual(['a', 'c'])
  })

  it('模型看过但没选的条目不会被标记（留给明天）', () => {
    const md = '- **甲** [源](https://e.com/a)'
    const cited = citedItemIds(new Set(extractUrls(md)), items)
    expect(cited).toEqual(['a'])
    expect(cited).not.toContain('b')
  })

  it('成稿里没有链接时返回空', () => {
    expect(citedItemIds(new Set(extractUrls('没有任何链接')), items)).toEqual([])
  })
})

describe('filterAlreadyBriefed', () => {
  const many = Array.from({ length: 20 }, (_, i) => item(`i${i}`))

  it('没有历史记录时原样返回', () => {
    const r = filterAlreadyBriefed(many, new Set())
    expect(r.items).toHaveLength(20)
    expect(r.dropped).toBe(0)
  })

  it('过滤掉已推送过的条目', () => {
    const r = filterAlreadyBriefed(many, new Set(['i0', 'i1', 'i2']))
    expect(r.items).toHaveLength(17)
    expect(r.dropped).toBe(3)
    expect(r.items.map((i) => i.id)).not.toContain('i0')
  })

  it('剩得太少时保留新条目，由调用方决定是否无变化', () => {
    const briefed = new Set(many.slice(0, 18).map((i) => i.id))
    const r = filterAlreadyBriefed(many, briefed)
    expect(r.overridden).toBe(true)
    expect(r.items).toHaveLength(2)
    expect(r.dropped).toBe(18)
  })

  it('剩余数量刚好到下限时仍然过滤', () => {
    const briefed = new Set(many.slice(0, 20 - MIN_AFTER_FILTER).map((i) => i.id))
    const r = filterAlreadyBriefed(many, briefed)
    expect(r.overridden).toBe(false)
    expect(r.items).toHaveLength(MIN_AFTER_FILTER)
  })

  it('全部推送过时返回空列表', () => {
    const r = filterAlreadyBriefed(many, new Set(many.map((i) => i.id)))
    expect(r.overridden).toBe(true)
    expect(r.items).toHaveLength(0)
    expect(r.dropped).toBe(20)
  })

  it('小样本（不足下限）全推过时返回空列表', () => {
    const few = many.slice(0, 5)
    const r = filterAlreadyBriefed(few, new Set(few.map((i) => i.id)))
    expect(r.items).toHaveLength(0)
  })
})

describe('发布决策：主动重写与首稿重试', () => {
  it.each([
    [undefined, 'model', 'first'],
    ['model', 'aggregate', 'kept-existing'],
    ['model', 'short', 'kept-existing'],
    ['model', 'no-change', 'kept-existing'],
    ['model', 'model', 'replaced'],
    ['aggregate', 'model', 'upgraded'],
    ['aggregate', 'aggregate', 'replaced'],
    ['short', 'aggregate', 'upgraded'],
    ['no-change', 'model', 'upgraded'],
    ['no-change', 'aggregate', 'upgraded'],
    ['no-change', 'incomplete', 'kept-existing'],
    ['incomplete', 'no-change', 'upgraded'],
    ['preview', 'aggregate', 'upgraded']
  ] as const)('%s 遇到 %s 应为 %s', (existing, kind, reason) => {
    const decision = decideSave(existing, { kind })
    expect(decision.reason).toBe(reason)
    expect(decision.write).toBe(reason !== 'kept-existing')
    if (!decision.write) expect(decision.detail).toContain('保留')
  })

  it('校验被拒时保留好稿并告知原因', () => {
    const result = decideSave('model', { kind: 'preview', rejection: '缺少来源' })
    expect(result.write).toBe(false)
    expect(result.detail).toContain('缺少来源')
  })

  it('旧稿兼容历史模型名，新稿按实际成稿方式判定', () => {
    const old: Brief = {
      id: 'b', topicId: 'ai', date: '2026-11-01', markdown: '', createdAt: 0,
      model: 'none', tokensIn: 0, tokensOut: 0
    }
    expect(briefKind(old)).toBe('aggregate')
    expect(briefKind({ ...old, model: 'short' })).toBe('short')
    expect(briefKind({ ...old, model: 'test' })).toBe('model')
    const irJson = JSON.stringify({ version: 1, cited: [], kind: 'preview' })
    expect(briefKind({ ...old, irJson })).toBe('preview')
  })
})
