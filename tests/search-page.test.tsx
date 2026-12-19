// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SearchPage } from '../src/renderer/src/components/SearchPage'
import type { MeerkatBridge, SearchHit } from '../src/renderer/src/lib/ipc-types'

let root: Root
let host: HTMLDivElement
const search = vi.fn<NonNullable<MeerkatBridge['items']>['search']>()
const recent = () => JSON.parse(localStorage.getItem('meerkat.search.recent') ?? '[]')
const hit = (title: string): SearchHit => ({
  id: title, title, url: 'https://example.org/', bucket: 'product', summary: '', score: 1, sourceName: '示例'
})

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('meerkat', {
    items: { search },
    sources: { list: async () => [{ id: 'press', name: '示例' }] }
  })
  localStorage.clear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<SearchPage />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  search.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function query(q: string) {
  await act(async () => {
    window.dispatchEvent(new CustomEvent('meerkat:search-query', { detail: { q } }))
  })
}

async function tick(ms = 250) {
  await act(async () => { vi.advanceTimersByTime(ms) })
}

describe('搜索结果归属', () => {
  it('无效查询展示具体错误，不计入成功历史或展示空结果', async () => {
    search.mockResolvedValueOnce({ ok: false, error: '关键词最多 200 个字符' })
    await query('字'.repeat(201))
    await tick()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('关键词最多 200 个字符')
    expect(host.textContent).not.toContain('没有匹配')
    expect(recent()).toEqual([])
  })

  it('来源列表失败时提示筛选不可用，仍能检索全部来源', async () => {
    vi.stubGlobal('meerkat', {
      items: { search },
      sources: { list: async () => { throw new Error('读取来源失败') } }
    })
    await act(async () => root.render(<SearchPage key="sources-failed" />))
    expect(host.textContent).toContain('来源筛选暂不可用')
    search.mockResolvedValueOnce([hit('匹配条目')])
    await query('条目')
    await tick()
    expect(host.textContent).toContain('匹配条目')
    expect(search).toHaveBeenCalledExactlyOnceWith({ q: '条目', sort: 'score' })
  })

  it('防抖期间替换查询，只发出最后一次请求，清空后不接受迟到结果', async () => {
    const old = Promise.withResolvers<SearchHit[]>()
    search.mockReturnValueOnce(old.promise)
    await query('草稿')
    await tick(249)
    await query('第一次')
    await tick(250)
    expect(search).toHaveBeenCalledExactlyOnceWith({ q: '第一次', sort: 'score' })
    await query('')
    await act(async () => old.resolve([hit('迟到的命中')]))
    expect(host.textContent).not.toContain('迟到的命中')
    expect(host.textContent).not.toContain('搜索中')
    expect(recent()).toEqual([])
  })

  it('新查询先返回，旧查询不会覆盖结果或改写历史', async () => {
    const old = Promise.withResolvers<SearchHit[]>()
    search.mockReturnValueOnce(old.promise).mockResolvedValueOnce([hit('当前命中')])
    await query('第一次')
    await tick()
    await query('第二次')
    await tick()
    await act(async () => old.resolve([hit('过期命中')]))
    expect(host.textContent).toContain('当前命中')
    expect(host.textContent).not.toContain('过期命中')
    expect(recent()).toEqual(['第二次'])
  })

  it('切换来源和排序后，过期错误不会结束加载，当前失败可按原条件重试', async () => {
    const old = Promise.withResolvers<SearchHit[]>()
    const current = Promise.withResolvers<SearchHit[]>()
    search.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise).mockResolvedValueOnce([])
    await query('示例')
    await tick()
    const source = host.querySelectorAll('select')[1]
    await act(async () => {
      source.value = 'press'
      source.dispatchEvent(new Event('change', { bubbles: true }))
      ;[...host.querySelectorAll('button')].find((b) => b.textContent === '最新')!.click()
    })
    await tick()
    const filter = { q: '示例', sourceId: 'press', sort: 'time' }
    expect(search).toHaveBeenLastCalledWith(filter)
    await act(async () => old.reject(new Error('旧请求失败')))
    expect(host.textContent).toContain('搜索中')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await act(async () => current.reject(new Error('读取失败')))
    expect(host.textContent).not.toContain('没有匹配')
    expect(host.textContent).not.toContain('搜索中')
    expect(recent()).toEqual([])
    const alert = host.querySelector('[role="alert"]')!
    expect(alert.textContent).toContain('搜索失败')
    await act(async () => alert.querySelector('button')!.click())
    await tick()
    expect(search).toHaveBeenCalledTimes(3)
    expect(search).toHaveBeenLastCalledWith(filter)
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('没有匹配')
    expect(host.textContent).toContain('放宽筛选')
    expect(recent()).toEqual(['示例'])
  })
})
