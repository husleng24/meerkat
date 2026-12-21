// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ReviewPage } from '../src/renderer/src/components/ReviewPage'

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
