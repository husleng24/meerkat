// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { CheckEntry, CheckHistory, WeekRequest } from '../src/core/domain/check-history'
import type { StoryPayload } from '../src/renderer/src/lib/ipc-types'
import { StoriesPage } from '../src/renderer/src/components/StoriesPage'
import { ProductRecheck } from '../src/renderer/src/components/ProductRecheck'
import { StoryProvider } from '../src/renderer/src/lib/useStories'

const at = Date.parse('2027-01-04T10:30:00Z')
const story: StoryPayload = {
  id: 's', topicId: 'dev', title: 'Codex CLI', productId: 'codex-cli',
  query: '', aliases: [], status: 'active', watch: { mode: 'progress' }, createdAt: at - 2000, updatedAt: at,
  itemCount: 0, nodeCount: 0, pendingCount: 0, pending: [], updates: [], hasEarlier: false, missCount: 0
}
const source = 'https://github.com/openai/codex/releases'
const tag = 'rust-v0.179.0'
const record = { tag, url: source + '/tag/' + tag, stage: '正式版', publishedAt: at - 900, quote: '', clipped: false }
const first: CheckEntry = {
  batchId: at - 200, at, since: story.createdAt, verifiedAt: at - 200, complete: true, reason: '发现新的正式发布',
  progress: 1, corrections: 0, reminded: true, pending: 0, releases: [record], omitted: 0
}
const week: CheckHistory = {
  id: story.id, product: 'codex-cli', topic: '开发工具', scheduled: false, source, zone: 'Asia/Shanghai',
  start: '2027-01-11', end: '2027-01-17', previous: '2027-01-04', next: '2027-01-18',
  closed: false, known: true, active: true, reminders: 0, changes: [], days: [], checks: []
}
const last: CheckHistory = {
  ...week, start: week.previous, end: '2027-01-10', previous: '2026-12-28', next: week.start, closed: true,
  days: [{ day: '2027-01-04', count: 1, status: 'checked' }, { day: '2027-01-05', count: 0, status: 'unchecked' },
    { day: '2027-01-06', count: 0, status: 'inactive' }],
  changes: [{ at: at + 86400000, status: 'paused' }], reminders: 1, checks: [first], latest: first
}

async function setup(history: CheckHistory = week, focus = true, current: StoryPayload = story) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2027-01-13T10:30:00Z'))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  let update!: () => void
  const read = vi.fn(async (_input: WeekRequest): Promise<CheckHistory | null> => history)
  const search = vi.fn().mockResolvedValue({ rows: [{ ...record, note: '仅有发布记录，没有功能正文。', observedAt: at }] })
  const write = vi.fn()
  const runNow = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('meerkat', { runNow, stories: {
    list: async () => [current], checkHistory: read, searchEvidence: search,
    previewEvidence: async () => ({ ok: true, text: '合成记录' }),
    onUpdated(fn: () => void) { update = fn }, markRead: write, reviewProduct: write, startProduct: write,
    recheck: async () => ({ id: 's', product: 'codex-cli', preference: { condition: 'versions' },
      choices: [], assessment: { state: 'none' }, sources: [], newer: [], gap: true })
  } })
  onTestFinished(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)
  const click = async (name: string) => {
    expect(button(name), name).toBeDefined()
    await act(async () => button(name)!.click())
  }
  const state = () => host.querySelector<HTMLElement>('[aria-label="检查状态"]')
  const panel = () => host.querySelector<HTMLElement>('[aria-label="检查历史"]')
  await act(async () => root.render(<StoryProvider>
    <StoriesPage focusStory={focus ? { id: story.id } : undefined} onOpen={vi.fn()} />
  </StoryProvider>))
  return { host, root, state, panel, read, search, write, runNow, click, button, update: async () => act(async () => update()) }
}

it('聚焦刚开启的产品显示范围和待查，主题运行成功也不能代替本轮完整检查', async () => {
  const t = await setup()
  expect(t.state()?.textContent).toContain('等待首次检查')
  expect(t.host.textContent).not.toContain('检查有缺口')
  expect(t.state()?.textContent).toContain('开发工具')
  expect(t.state()?.textContent).toContain('未启用定时检查')
  expect(t.state()?.querySelector('a')?.href).toBe(source)
  expect(t.runNow).not.toHaveBeenCalled()
  expect(t.search).not.toHaveBeenCalled()
  expect(t.read).toHaveBeenCalledWith({ id: story.id, day: '2027-01-13', zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  const gap: CheckEntry = { ...first, complete: false, gap: '官方源不可用', reason: '检查未完成',
    verifiedAt: undefined, releases: [], progress: 0, reminded: false }
  t.read.mockResolvedValue({ ...week, latest: gap })
  await t.click('重新检查主题')
  expect(t.runNow).toHaveBeenCalledExactlyOnceWith(story.topicId)
  expect(t.state()?.textContent).toContain('尚无完整检查')
  expect(t.state()?.textContent).toContain('官方源不可用')
  expect(t.state()?.textContent).not.toContain('等待首次检查')
  t.read.mockResolvedValue({ ...week, latest: first })
  await t.update()
  expect(t.state()?.textContent).toContain('最近完整检查')
  expect(t.state()?.textContent).toContain('没有功能正文')
  expect(t.state()?.textContent).not.toContain('官方源不可用')
  expect(t.write).not.toHaveBeenCalled()
})

it('旧库无明细与本轮未保存都不报首次待查，缺失的资料不能由新版补写', async () => {
  const t = await setup({ ...week, known: false }, true, {
    ...story, check: { basis: { ruleRevision: 1 }, at, verifiedAt: at - 100, covered: 1, total: 1, outcome: 'unchanged' }
  })
  expect(t.state()?.textContent).toContain('此前检查明细缺失')
  expect(t.state()?.textContent).not.toContain('等待首次检查')
  const warning = '最近一次跟踪未能保存，请重新检查主题。'
  t.read.mockResolvedValue({ ...week, warning, latest: { ...first, releases: [], omitted: 1 } })
  t.runNow.mockRejectedValueOnce(Error('PRIVATE_TEXT'))
  await t.click('重新检查主题')
  expect(t.state()?.textContent).toContain(warning)
  expect(t.state()?.textContent).toContain('上次保存的检查')
  expect(t.state()?.textContent).toContain('无法逐条回溯')
  expect(t.host.textContent).not.toContain('PRIVATE_TEXT')
  expect(t.button('核对 ' + tag)).toBeUndefined()
})

it('周一状态与周中变更独立展示，重新检查主题后显示本轮结果', async () => {
  const t = await setup({ ...week, initial: 'paused', active: false })
  await t.click('检查历史')
  expect(t.panel()?.textContent).toContain('周初已暂停')
  t.read.mockResolvedValueOnce({ ...last, initial: 'active' })
  await t.click('上一周')
  expect(t.panel()?.textContent).toContain('周初跟踪中')
  expect(t.panel()?.textContent).toContain('暂停跟踪')
  t.read.mockResolvedValue({ ...week, initial: 'paused', changes: [{ at, status: 'active' }],
    latest: { ...first, complete: false, gap: '历史回查不完整', corrections: 1, pending: 2, delivery: 'inApp' } })
  await t.click('重新检查主题')
  expect(t.state()?.textContent).toContain('历史回查不完整')
  expect(t.state()?.textContent).toMatch(/进展 1 条.*更正 1 条.*已产生提醒.*2 条待看.*已请求站内提醒.*是否收到待确认/)
  expect(t.read.mock.calls.at(-1)?.[0].day).toBe('2027-01-13')
})

it('从本轮连续定位两个版本，保留已选依据，缺记录时明示无法复查', async () => {
  const other = tag + '-alpha.5.2'
  const t = await setup({ ...week, latest: { ...first, releases: [record, { ...record, tag: other }] } })
  t.search.mockResolvedValueOnce({ rows: [{ ...record, note: '说明', observedAt: at, ref: { releaseId: '1', stamp: 'stamp', anchor: 0 } }] })
  await t.click('核对 ' + tag)
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  await act(async () => t.host.querySelector<HTMLInputElement>('[aria-label="选择 ' + tag + '"]')!.click())
  t.search.mockResolvedValueOnce({ rows: [] })
  await t.click('核对 ' + other)
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  const evidence = t.host.querySelector('[aria-label="公开依据"]')!
  expect(t.search).toHaveBeenLastCalledWith({ id: story.id, query: other, offset: 0, exactTag: true })
  expect(evidence.textContent).toContain('已选 1 条')
  expect(evidence.textContent).toContain('本地缺少该版本的可用记录')
  expect(t.write).not.toHaveBeenCalled()
})

it('按周回查已读提醒、失败投递、暂停和未检查日，历史原文与当前补写分列，定位取证不产生写入', async () => {
  const t = await setup({ ...week, latest: first }, false)
  expect(t.read).not.toHaveBeenCalled()
  await t.click('检查历史')
  expect(t.panel()?.textContent).toContain('本周尚未结束')
  expect(t.panel()?.textContent).toContain('Asia/Shanghai')
  t.read.mockResolvedValueOnce({ ...last, checks: [{ ...first, delivery: 'failed', releases: [
    { ...record, quote: '当时仅限测试', clipped: true, change: '官方后来已更正' }
  ] }] })
  await t.click('上一周')
  expect(t.read.mock.calls.at(-1)?.[0].day).toBe(last.start)
  const history = t.panel()!
  expect(history.textContent).toContain('1 次提醒')
  expect(history.textContent).toContain('已看')
  expect(history.textContent).toContain('投递失败')
  expect(history.textContent).toContain('暂停')
  expect(history.textContent).toContain('未检查')
  expect(history.textContent).toContain('未跟踪')
  expect(history.textContent).toContain('当时仅限测试')
  expect(history.textContent).toContain('节选')
  expect(history.textContent).toContain('官方后来已更正')
  const inspect = [...history.querySelectorAll('button')].find(b => b.textContent === '核对 ' + tag)!
  await act(async () => inspect.click())
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  const search = t.host.querySelector<HTMLInputElement>('input[type="search"]')!
  expect(document.activeElement).toBe(search)
  expect(search.value).toBe(tag)
  expect(t.search).toHaveBeenLastCalledWith({ id: story.id, query: tag, offset: 0, exactTag: true })
  expect(t.panel()?.textContent).toContain('当时仅限测试')
  expect(t.host.querySelector('[aria-label="公开依据"]')?.textContent).not.toContain('当时仅限测试')
  await act(async () => { history.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(document.activeElement).toBe(t.button('检查历史'))
  expect(t.panel()).toBeNull()
  expect(t.runNow).not.toHaveBeenCalled()
  expect(t.write).not.toHaveBeenCalled()
})

it('旧周请求迟到不覆盖新周，读取失败可重试，历史不足不能宣称当周无进展', async () => {
  const t = await setup()
  await t.click('检查历史')
  const late = Promise.withResolvers<CheckHistory>()
  t.read.mockReturnValueOnce(late.promise)
  await t.click('上一周')
  await t.click('回到本周')
  await act(async () => late.resolve(last))
  expect(t.panel()?.textContent).toContain(week.start)
  expect(t.panel()?.textContent).not.toContain('1 次提醒')
  t.read.mockRejectedValueOnce(Error('PRIVATE_TEXT'))
  await t.click('上一周')
  expect(t.host.textContent).not.toContain('PRIVATE_TEXT')
  t.read.mockResolvedValueOnce({ ...last, reminders: 0, checks: [], known: false })
  await t.click('重试读取')
  expect(t.panel()?.textContent).toContain('记录不全')
  expect(t.panel()?.textContent).not.toMatch(/没有新进展|未产生提醒/)
})

it('历史读状态刷新后保留展开项和焦点，不改写当时产生过的提醒', async () => {
  const t = await setup({ ...week, reminders: 1, checks: [{ ...first, pending: 1 }] })
  await t.click('检查历史')
  const summary = t.panel()!.querySelector('summary')!
  summary.focus()
  await act(async () => summary.click())
  expect(t.panel()?.textContent).toContain('1 条待看')
  t.read.mockResolvedValueOnce({ ...week, reminders: 1, checks: [first] })
  await t.update()
  expect(document.activeElement).toBe(summary)
  expect(t.panel()?.querySelector('details')?.open).toBe(true)
  expect(t.panel()?.textContent).toContain('已产生提醒 · 当前已看')
})

it('历史窗口留在本周时，即使没有新检查也会在当地周一零点翻周', async () => {
  const t = await setup(week, false)
  vi.setSystemTime(new Date(2027, 0, 17, 23, 59, 59))
  await t.click('检查历史')
  expect(t.read.mock.calls.at(-1)?.[0].day).toBe('2027-01-17')
  t.read.mockResolvedValueOnce({ ...week, start: week.next, previous: week.start, end: '2027-01-24' })
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(t.read.mock.calls.at(-1)?.[0].day).toBe(week.next)
  expect(t.panel()?.textContent).toContain(week.next)
  expect(t.runNow).not.toHaveBeenCalled()
})

it('试用复核组件独立使用时不读取检查历史', async () => {
  const t = await setup(week, false)
  await act(async () => t.root.render(<StoryProvider><ProductRecheck story={story} /></StoryProvider>))
  await t.click('复核与记录')
  expect(t.read).not.toHaveBeenCalled()
  expect(t.button('检查历史')).toBeUndefined()
})
