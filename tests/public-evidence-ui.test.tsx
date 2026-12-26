// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { previewEvidence, searchEvidence } from '../src/app/public-evidence'
import type { EvidenceSearch, EvidenceSelection } from '../src/core/domain/product'
import { taskCard } from '../scripts/trial/cards'
import { prepareTrial } from '../scripts/trial/seed'
import { PublicEvidence } from '../src/renderer/src/components/PublicEvidence'
import { StoryProvider } from '../src/renderer/src/lib/useStories'

async function open() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const store = createMemoryStore()
  const card = taskCard('丙')
  const id = prepareTrial(store, card)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  let update!: () => void
  const writeText = vi.fn(async (_text: string) => {})
  const search = vi.fn(async (input: EvidenceSearch) => searchEvidence(store, input))
  const preview = vi.fn(async (input: EvidenceSelection) => previewEvidence(store, input))
  vi.stubGlobal('meerkat', { stories: {
    list: async () => store.stories.summaries(), onUpdated(fn: () => void) { update = fn },
    searchEvidence: search, previewEvidence: preview
  } })
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  onTestFinished(async () => {
    await act(async () => root.unmount())
    store.close()
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const render = (key: string) => act(async () => root.render(<StoryProvider><PublicEvidence id={key} /></StoryProvider>))
  const button = (label: string) => [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)!
  const click = async (label: string) => act(async () => button(label).click())
  const pick = async (n: number) => act(async () => host.querySelector<HTMLInputElement>('[aria-label="选择 v2.1.' + n + '"]')!.click())
  const input = () => host.querySelector<HTMLInputElement>('input[type="search"]')!
  const query = async (v: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), v)
      input().dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  }
  await render(id)
  expect(search).not.toHaveBeenCalled()
  await click('查找与复制依据')
  return { store, card, host, query, click, pick, render, search, preview, writeText, button, input,
    refresh: async () => act(async () => update()), text: () => host.querySelector('textarea')?.value }
}

const copy = '复制选中依据'

it('跨查询对照、移除、清空、键盘退出都不改变原有记录，拒绝后能重新复制', async () => {
  const t = await open()
  const before = t.store.stories.summaries()
  expect(document.activeElement).toBe(t.input())
  await t.query('部分云')
  expect(t.host.querySelector('mark')?.textContent).toBe('部分云')
  await t.pick(347)
  await t.query('GENERALLY')
  expect(t.host.querySelector('mark')?.textContent).toBe('generally')
  await t.pick(353)
  expect(t.text()).toMatch(/347[\s\S]*353/)
  await t.click('移除 v2.1.347')
  expect(t.text()).not.toMatch(/347|352/)
  t.writeText.mockRejectedValueOnce(Error('PRIVATE_MARKER'))
  await t.click(copy)
  expect(t.host.textContent).toContain('复制失败，请重试')
  expect(t.host.textContent).not.toContain('PRIVATE_MARKER')
  await t.click(copy)
  expect(t.writeText).toHaveBeenLastCalledWith(t.text())
  expect(t.host.textContent).toContain('已复制选中依据')
  await t.click('清空选择')
  expect(t.text()).toBeUndefined()
  expect(t.button(copy)?.disabled ?? true).toBe(true)
  await t.query('无结果')
  expect(t.host.textContent).toContain('本地未找到')
  await act(async () => { t.input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(document.activeElement).toBe(t.button('查找与复制依据'))
  expect(t.store.stories.summaries()).toEqual(before)
})

it('迟到搜索和旧预览不覆盖新结果，切换产品时清空查询、选择和复制许可', async () => {
  const t = await open()
  const delayed = Promise.withResolvers<ReturnType<typeof searchEvidence>>()
  const first = t.search.mock.results[0]!.value
  t.search.mockReturnValueOnce(delayed.promise)
  await t.query('347')
  await t.query('353')
  await act(async () => delayed.resolve(await first))
  expect(t.host.textContent).not.toContain('v2.1.347')
  const stale = Promise.withResolvers<ReturnType<typeof previewEvidence>>()
  t.preview.mockReturnValueOnce(stale.promise)
  await t.pick(353)
  await t.click('清空选择')
  await t.query('347')
  await t.pick(347)
  await act(async () => stale.resolve({ ok: true, text: '过时引文' }))
  expect(t.text()).toContain('347')
  const check = Promise.withResolvers<ReturnType<typeof previewEvidence>>()
  t.preview.mockReturnValueOnce(check.promise)
  const text = t.text()!
  await t.click(copy)
  await t.render('other')
  await act(async () => check.resolve({ ok: true, text }))
  expect(t.writeText).not.toHaveBeenCalled()
  expect(t.text()).toBeUndefined()
  expect(t.input()).toBeNull()
})

it('重复点击、选择变更和后台刷新均不能用旧预览发起写入', async () => {
  const t = await open()
  await t.pick(347)
  const before = t.text()!
  const check = Promise.withResolvers<ReturnType<typeof previewEvidence>>()
  t.preview.mockReturnValueOnce(check.promise)
  await act(async () => { t.button(copy).click(); t.button(copy).click() })
  expect(t.preview).toHaveBeenCalledTimes(2)
  await t.pick(353)
  await act(async () => check.resolve({ ok: true, text: before }))
  expect(t.writeText).not.toHaveBeenCalled()
  const cached = t.text()!
  const late = Promise.withResolvers<ReturnType<typeof previewEvidence>>()
  t.preview.mockReturnValueOnce(late.promise)
  await t.click(copy)
  await t.refresh()
  await act(async () => late.resolve({ ok: true, text: cached }))
  expect(t.writeText).not.toHaveBeenCalled()
  const writing = Promise.withResolvers<void>()
  t.writeText.mockReturnValueOnce(writing.promise)
  t.button(copy).focus()
  await t.click(copy)
  expect(t.button(copy).getAttribute('aria-disabled')).toBe('true')
  expect(t.button(copy).disabled).toBe(false)
  expect(document.activeElement).toBe(t.button(copy))
  await t.click(copy)
  expect(t.writeText).toHaveBeenCalledExactlyOnceWith(cached)
  await t.click('清空选择')
  await act(async () => writing.resolve())
  expect(t.host.textContent).not.toContain('已复制')
})

it('预览后来源变化即使未收到广播也须停止写入，缺口重核后才能复制', async () => {
  const t = await open()
  await t.pick(353)
  const { productId, cutoff, records } = t.card
  t.store.stories.recordReleases(productId, { records: [], warning: '503' }, cutoff + 1, cutoff + 1)
  await t.click(copy)
  expect(t.writeText).not.toHaveBeenCalled()
  expect(t.text()).toContain('检查存在缺口')
  await t.click(copy)
  expect(t.writeText).toHaveBeenCalledExactlyOnceWith(t.text())
  t.store.stories.recordReleases(productId, { records: [{ ...records[2]!, summary: 'This release was withdrawn.' }] }, cutoff + 2, cutoff + 2)
  await t.click(copy)
  expect(t.writeText).toHaveBeenCalledTimes(1)
  expect(t.text()).toBeUndefined()
  expect(t.host.textContent).toContain('原文已变化')
  await t.refresh()
  expect(t.host.textContent).toContain('已撤回')
  expect(t.host.querySelector('[aria-label="选择 v2.1.353"]')).toBeNull()
})

it('同版另一段命中不会冒充已勾选的摘录，已选两条时仍能替换', async () => {
  const t = await open()
  const { productId, records, cutoff } = t.card
  const summary = 'ALPHA availability.\n' + 'b'.repeat(1200) + '\nOMEGA limited.'
  t.store.stories.recordReleases(productId, { records: [{ ...records[0]!, summary }] }, cutoff + 1, cutoff + 1)
  const box = (tag: string) => t.host.querySelector<HTMLInputElement>('[aria-label="选择 v2.1.' + tag + '"]')!
  await t.query('alpha')
  await t.pick(347)
  await t.query('generally')
  await t.pick(353)
  await t.query('353')
  expect(box('353').checked).toBe(true)
  await t.query('omega')
  expect(box('347').checked).toBe(false)
  expect(box('347').disabled).toBe(false)
  expect(t.text()).toContain('ALPHA')
  await t.pick(347)
  expect(t.text()).toContain('OMEGA limited.')
  expect(t.text()).not.toContain('ALPHA')
  expect(t.text()).toContain('353')
  await t.click(copy)
  expect(t.writeText).toHaveBeenCalledExactlyOnceWith(t.text())
})

it('保持旧关键词查找时仍可见撤回与当时原文，不提供旧版复制入口', async () => {
  const t = await open()
  const { productId, records, cutoff } = t.card
  const release = records[2]!
  const summary = 'Earlier notes. '.repeat(80) + 'Only available in isolated mode.'
  t.store.stories.recordReleases(productId, { records: [{ ...release, summary }] }, cutoff + 1, cutoff + 1)
  await t.query('ISOLATED')
  await t.pick(353)
  t.store.stories.recordReleases(productId, { records: [{ ...release, summary: 'This release was withdrawn.' }] }, cutoff + 2, cutoff + 2)
  await t.refresh()
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  expect(t.host.textContent).toContain('已撤回')
  expect(t.host.textContent).toContain('Only available in isolated mode.')
  expect(t.host.querySelector('details')?.open).toBe(true)
  expect(t.host.querySelector('input[type="checkbox"]')).toBeNull()
  expect(t.text()).toBeUndefined()
})
