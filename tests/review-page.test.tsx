// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ReviewPage } from '../src/renderer/src/components/ReviewPage'
import type { BasisChange, ProductAction } from '../src/core/domain/recheck'

let root: Root
let host: HTMLDivElement
const week = {
  from: '2026-12-12', through: '2026-12-18', activeDays: 1, briefCount: 2, noChangeCount: 1,
  decisions: [], eventNotes: [{ eventKey: 'k', title: '事件标题', note: '有待观察', updatedAt: 1797566400000 }]
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('显示北京时间七日范围、按主题统计的期数及事件判断，删除后刷新统计', async () => {
  const reviewWeek = vi.fn().mockResolvedValueOnce(week).mockResolvedValue({ ...week, activeDays: 0, eventNotes: [] })
  const briefList = vi.fn()
  const noteRemove = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('meerkat', { reviewWeek, briefList, events: { noteRemove } })
  await act(async () => root.render(<ReviewPage onGoToday={vi.fn()} />))
  expect(briefList).not.toHaveBeenCalled()
  expect(host.textContent).toContain('2026-12-12 至 2026-12-18')
  expect(host.textContent).toContain('北京时间')
  expect(host.textContent).toContain('有判断的天数1')
  expect(host.textContent).toContain('主题简报期数2')
  expect(host.textContent).toContain('无新条目的简报1')
  expect(host.textContent).toContain('有待观察')
  await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === '删除')!.click())
  expect(noteRemove).toHaveBeenCalledWith('k')
  expect(host.textContent).toContain('有判断的天数0')
  expect(host.textContent).not.toContain('有待观察')
})

it('读取失败可重试，不把失败显示为零条判断', async () => {
  const reviewWeek = vi.fn().mockRejectedValueOnce(new Error('读取失败')).mockResolvedValue(week)
  vi.stubGlobal('meerkat', { reviewWeek })
  await act(async () => root.render(<ReviewPage onGoToday={vi.fn()} />))
  expect(host.textContent).toContain('周回顾加载失败')
  expect(host.textContent).not.toContain('还没有判断记录')
  await act(async () => host.querySelector('button')!.click())
  expect(host.textContent).toContain('有待观察')
})

const prior = { tag: 'v2.1.348', url: 'https://github.com/anthropics/claude-code/releases/tag/v2.1.348' }
const later = { tag: 'v2.1.353', url: 'https://github.com/anthropics/claude-code/releases/tag/v2.1.353' }
const action: ProductAction = {
  storyId: 'product', productId: 'claude-code', at: Date.parse('2026-12-16T09:30:00+08:00'),
  disposition: 'wait', note: '保留离线测试窗口', sources: [prior],
  preference: { condition: 'mcp-skills', version: '2.1.347', environment: '非交互模式', requirement: '' },
  assessment: { state: 'unknown', reason: '部署条件尚未核实' }
}

async function showChoice(record: ProductAction, changes?: BasisChange[]) {
  const reviewWeek = vi.fn().mockResolvedValue({ ...week, eventNotes: [], productActions: [{ ...record, changes }] })
  const open = vi.fn()
  vi.stubGlobal('meerkat', { reviewWeek })
  await act(async () => root.render(<ReviewPage onGoToday={vi.fn()} onOpenProduct={open} />))
  return open
}

it('优先处理当前待核事项，判断、进展与统计按阅读顺序呈现，产品决定单独计数', async () => {
  const open = vi.fn()
  const gap = { id: 'product', title: 'Claude Code', reason: '来源暂时不可用' }
  vi.stubGlobal('meerkat', { reviewWeek: async () => ({
    ...week, productActions: [action], productGaps: [gap],
    productUpdates: [{
      storyId: 'product', at: action.at, batchId: action.at, kind: 'progress', reason: '正式发布',
      evidence: { title: '正式发布 v2.1.353', sourceName: '官方', url: later.url, itemId: 'v2.1.353' }
    }]
  }) })
  await act(async () => root.render(<ReviewPage onGoToday={vi.fn()} onOpenProduct={open} />))
  const text = host.textContent!
  const order = ['来源暂时不可用', '保留离线测试窗口', '有待观察', '官方发布与更正', '产品决定1']
  for (const item of order) expect(text).toContain(item)
  for (const [i, item] of order.entries()) if (i > 0) expect(text.indexOf(item)).toBeGreaterThan(text.indexOf(order[i - 1]!))
  await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === '回到复核')!.click())
  expect(open).toHaveBeenCalledWith(gap.id)
})

it('旧处置只有链接时保留缺失提示，后补原文单独展示，回到对应跟踪项', async () => {
  const open = await showChoice(action, [{ ...prior, kind: 'edited', quote: '补写离线安装步骤' }])
  expect(host.textContent).toContain('产品决定1')
  expect(host.textContent).not.toContain('还没有判断记录')
  expect(host.textContent).toContain('当时未保存原文')
  expect(host.textContent).toContain('我的判断 · 保留离线测试窗口')
  expect(host.textContent).toContain('在用版本 2.1.347')
  expect(host.textContent).toContain('非交互模式')
  expect(host.textContent).toContain('部署条件尚未核实')
  expect(host.textContent).not.toContain('撤回')
  expect(host.querySelectorAll('blockquote')).toHaveLength(1)
  expect(host.querySelector('figure')?.textContent).toContain('发布说明已修改')
  expect(host.querySelector('blockquote')?.textContent).toBe('补写离线安装步骤')
  expect(host.querySelector('a')?.href).toBe(prior.url)
  await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === '查看跟踪')!.click())
  expect(open).toHaveBeenCalledWith(action.storyId)
})

it('手选依据和当时规则引用各有出处，后来的撤回指向更正来源并保留原判断', async () => {
  const observedAt = Date.parse('2026-12-14T07:23:00+08:00')
  const correctedAt = Date.parse('2026-12-17T15:36:00+08:00')
  await showChoice({
    ...action, sources: [prior, later],
    basis: { ...prior, quote: '仅限交互模式', manual: true, observedAt, publishedAt: observedAt - 60_000, releaseId: '348' },
    assessment: { ...action.assessment, evidence: { ...later, quote: '已宣布正式开放' } }
  }, [{ tag: prior.tag, url: later.url, kind: 'withdrawn', quote: '撤回此前的兼容承诺', observedAt: correctedAt }])
  const figures = [...host.querySelectorAll('figure')]
  expect(figures.map(f => f.querySelector('blockquote')?.textContent)).toEqual(['仅限交互模式', '已宣布正式开放', '撤回此前的兼容承诺'])
  expect(figures.map(f => f.querySelector('a')?.href)).toEqual([prior.url, later.url, later.url])
  expect(figures[0]!.textContent).toContain('手选')
  expect(figures[0]!.textContent).toContain('07:22')
  expect(figures[0]!.textContent).toContain('07:23')
  expect(figures[1]!.textContent).toContain('当时规则引用')
  expect(figures[2]!.textContent).toContain('v2.1.348')
  expect(figures[2]!.textContent).toContain('已撤回')
  expect(figures[2]!.textContent).toContain('15:36')
  expect(host.textContent).toContain('继续等')
  expect(host.querySelectorAll('a')).toHaveLength(3)
})

it('旧版保留的规则原句可以核对，暂时缺失的来源不能显示成撤回', async () => {
  const evidence = { ...prior, quote: '当时的规则原句' }
  await showChoice({ ...action, assessment: { ...action.assessment, evidence } },
    [{ ...prior, kind: 'unavailable', quote: '' }])
  expect(host.querySelector('blockquote')?.textContent).toBe(evidence.quote)
  expect(host.textContent).not.toContain('当时未保存原文')
  expect(host.textContent).toContain('暂时无法核对')
  expect(host.textContent).not.toContain('撤回')
})

it('同一原句只展示一次，更正单列，保留旧版的其他链接并限制协议', async () => {
  const evidence = { ...prior, quote: '原来的说法' }
  await showChoice({
    ...action, sources: [prior, later, { tag: '非法链接', url: 'javascript:alert(1)' }],
    assessment: { ...action.assessment, evidence },
    basis: { ...evidence, manual: false, observedAt: action.at - 100, releaseId: '348' }
  }, [{ ...prior, kind: 'corrected', quote: '更正为企业版' }])
  expect(host.textContent?.match(/原来的说法/g)).toHaveLength(1)
  expect(host.textContent).toContain('已更正')
  expect(host.textContent).not.toContain('手选')
  expect(host.querySelector('a[href="' + later.url + '"]')).not.toBeNull()
  expect(host.querySelector('a[href^="javascript:"]')).toBeNull()
})

it('同一版本手选时多出列表符号仍保留原样，引用不重复，两个节选分别标注', async () => {
  const evidence = { ...prior, quote: '已支持离线模式' }
  const basis = { ...evidence, quote: '- ' + evidence.quote, releaseId: '348', observedAt: action.at, manual: true, truncated: true }
  await showChoice({ ...action, basis, assessment: { ...action.assessment, evidence } }, [
    { ...prior, kind: 'edited', quote: '企业部署需要额外配置', truncated: true }
  ])
  expect([...host.querySelectorAll('blockquote')].map(q => q.textContent)).toEqual([basis.quote, '企业部署需要额外配置'])
  expect(host.textContent).toContain('手选依据 · 与规则引用相同')
  expect(host.textContent?.match(/原文节选/g)).toHaveLength(2)
})

it('迟到的周回顾不能覆盖刷新后发现的更正', async () => {
  let finish!: (v: unknown) => void
  const reviewWeek = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValue({ ...week, productActions: [{ ...action, changes: [{ ...prior, kind: 'corrected', quote: '兼容范围变化' }] }] })
  vi.stubGlobal('meerkat', { reviewWeek })
  await act(async () => root.render(<ReviewPage onGoToday={vi.fn()} storyRevision={1} />))
  await act(async () => root.render(<ReviewPage onGoToday={vi.fn()} storyRevision={2} />))
  await act(async () => finish({ ...week, productActions: [action] }))
  expect(host.textContent).toContain('已更正')
  expect(host.textContent).toContain('兼容范围变化')
})
