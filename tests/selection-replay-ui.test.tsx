// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { seedSelection, NOW } from '../scripts/selection-replay/fixtures'
import { seedHistory } from '../scripts/selection-replay/history-fixture'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { createSelectionReplay, pageMaterials, type ReplaySummary, type MaterialPage } from '../src/app/selection-replay'
import { pageHistory } from '../src/app/selection-history'
import type { SelectionReplayBridge } from '../src/renderer/src/lib/ipc-types'
import { resolveSelectionPolicy } from '../src/app/selection-policy'
import { SelectionPolicySettings } from '../src/renderer/src/components/SelectionPolicySettings'

const topics = ['ai', 'other'].map(id => ({
  id, name: id === 'ai' ? '开发工具' : '其他主题', domainId: 'dev', enabled: true, hour: 8, minute: 30,
  selectionPolicy: resolveSelectionPolicy({ maxItems: 10 }),
  sourceCount: 2, hasBrief: true, todayCount: 0, unreadCount: 0
}))
const update = vi.fn()
let host: HTMLElement
let root: ReturnType<typeof createRoot>

function render(topicId = 'ai') {
  return act(async () => root.render(<SelectionPolicySettings topics={topics} topicId={topicId} onTopicsChanged={vi.fn()} />))
}

function button(text: string) {
  const el = [...host.querySelectorAll('button')].find(b => (b.ariaLabel ?? b.textContent) === text)
  expect(el, '缺少按钮 ' + text).toBeDefined()
  return el!
}

function type(input: HTMLInputElement, value: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const click = (text: string) => act(async () => button(text).click())
const field = (name: string) => host.querySelector<HTMLInputElement>('[aria-label="' + name + '"]')!
const modal = () => host.querySelector('dialog')!

function bridge(upgrade = false, historyCount = 8) {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  seedSelection(store, NOW, upgrade)
  seedHistory(store, historyCount)
  const active = new Map<string, ReturnType<typeof createSelectionReplay>>()
  let serial = 0
  const open = vi.fn<SelectionReplayBridge['open']>(async ({ topicId, maxItems }) => {
    const id = 'run-' + ++serial
    const replay = createSelectionReplay(store, topicId, NOW, maxItems, id)
    active.set(id, replay)
    return replay.summary
  })
  const materials = vi.fn<SelectionReplayBridge['materials']>(async input =>
    pageMaterials(active.get(input.id)!.materials, input))
  const history = vi.fn<SelectionReplayBridge['history']>(async input =>
    pageHistory(active.get(input.id)!.history, input))
  const close = vi.fn<SelectionReplayBridge['close']>(async input => { active.delete(input.id) })
  const api = { open, materials, history, close }
  vi.stubGlobal('meerkat', { selectionReplay: api, topics: { update } })
  return { ...api, store, active }
}

async function start(max = '12') {
  await click('试算选材')
  await type(field('试算上限'), max)
  await click('开始试算')
}

async function filter(value: string) {
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="材料去向"]')!
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('meerkat', { topics: { update } })
  // JSDOM does not implement the modal API or native focus management.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await render()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.unstubAllGlobals()
  expect(update).not.toHaveBeenCalled()
})

it('可独立试算，初值来自已保存策略，退出保留未保存的编辑并恢复焦点', async () => {
  const draft = host.querySelectorAll('input')[1]!
  await type(draft, '50')
  const trigger = button('试算选材')
  await act(async () => trigger.click())
  const limit = host.querySelector<HTMLInputElement>('[aria-label="试算上限"]')!
  expect(limit.value).toBe('10')
  expect(document.activeElement).toBe(limit)
  await type(limit, '12')
  await act(async () => button('关闭试算').click())
  expect(host.querySelector('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(draft.value).toBe('50')
})

it('编辑、取消试算和切换主题不保存策略，不沿用上次输入', async () => {
  const open = () => act(async () => button('试算选材').click())
  const limit = () => host.querySelector<HTMLInputElement>('[aria-label="试算上限"]')!
  await open()
  await type(limit(), '201')
  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/10.*200/)
  await type(limit(), '11.5')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('整数')
  await type(limit(), '11')
  expect(host.querySelector('[role="alert"]')).toBeNull()
  await act(async () => {
    limit().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(document.activeElement).toBe(button('试算选材'))
  await open()
  expect(limit().value).toBe('10')
  await render('other')
  expect(host.querySelector('dialog')).toBeNull()
  await open()
  expect(host.querySelector('dialog')?.textContent).toContain('其他主题')
})

it('按同一快照分页并检索未入选项，精确查回旧稿与窗口外引用，再返回本次名次', async () => {
  const api = bridge()
  await start()
  expect(api.open).toHaveBeenCalledWith({ topicId: 'ai', maxItems: 12 })
  expect(modal().textContent).toContain('新增 2移除 0保留 10')
  expect(Array.from(modal().querySelectorAll('tbody tr'), row =>
    Array.from(row.querySelectorAll('td'), cell => cell.textContent))).toEqual([
    ['1', '1', '1', '2', '10'], ['1', '1', '1', '0', '12']
  ])
  const page = () => [...modal().querySelectorAll('details')].map(el => el.dataset.material)
  const first = page()
  await click('下一页')
  const second = page()
  expect(first).toHaveLength(10)
  expect(second).toHaveLength(5)
  await click('上一页')
  expect(page()).toEqual(first)
  await type(field('查找本地材料'), '撤回')
  await click('查找')
  expect(page()).toEqual(['v12'])
  expect(modal().textContent).toContain('新增 2移除 0保留 10')
  expect(modal().textContent).toContain('第 12 名 · 20 分')
  await act(async () => modal().querySelector('summary')!.click())
  expect(modal().querySelector('details[open]')?.textContent).toContain('新平台已暂停开放')
  expect(modal().querySelector('a')?.hash).toBe('#v12')
  await click('查这条的引用')
  expect(api.history).toHaveBeenLastCalledWith({ id: 'run-1', topicId: 'ai', offset: 0, itemId: 'v12' })
  expect(modal().textContent).toContain('撤回前的开放公告')
  expect(modal().textContent).not.toMatch(/窗口外旧版|开发者公告|私密/)
  expect(modal().querySelector('a')?.hash).toBe('#v12')
  for (const text of ['最近 7 期', '可读记录中未找到', '记录不足，无法还原', '仅预览', '来源失败 1 个', '仅复用本地 2 个来源']) {
    expect(modal().textContent).toContain(text)
  }
  await click('查找全部引用')
  await type(field('查找历史引用'), '工具周刊')
  await click('查找')
  expect(modal().textContent).toContain('窗口外旧版')
  expect(modal().querySelector('a')?.hash).toBe('#old')
  await click('本次试算')
  expect(field('查找本地材料').value).toBe('撤回')
  expect(page()).toEqual(['v12'])
  await click('清空')
  expect(page()).toEqual(first)
  expect(api.open).toHaveBeenCalledTimes(1)
  await click('关闭试算')
  expect(api.active.size).toBe(0)
})

it('分别说明合并、先前引用、未选板块和加减分，筛选不改总数', async () => {
  bridge(true)
  await start()
  await filter('merged')
  const detail = () => modal().querySelector('details')!.textContent
  expect(detail()).toMatch(/原文地址相同.*s1/)
  expect(detail()).toContain('仅有标题')
  await filter('excluded')
  expect(detail()).toContain('监管新规')
  expect(detail()).toContain('模型与产品发布')
  await filter('previous')
  expect(detail()).toContain('昨日版本说明')
  expect(detail()).toContain('北京时间今天零点')
  await filter('added')
  expect(modal().textContent).toMatch(/压低「预告」.*18.5 分/)
  await filter('kept')
  expect(modal().textContent).toMatch(/加权「撤回」.*21.5 分/)
  await type(field('查找本地材料'), '不匹配')
  await click('查找')
  expect(modal().textContent).toContain('没有匹配的材料')
  expect(modal().textContent).toContain('保留 10')
})

it('重试读取不会显示底层错误或借用其他运行的结果', async () => {
  const api = bridge()
  api.open.mockRejectedValueOnce(new Error('私密数据'))
  await start('10')
  expect(modal().textContent).toContain('无法读取本地材料')
  expect(modal().textContent).not.toContain('私密')
  api.materials.mockRejectedValueOnce(new Error('私密数据'))
  await click('开始试算')
  expect(modal().textContent).toContain('上限相同')
  expect(modal().textContent).toContain('无法读取记录')
  expect(modal().textContent).not.toContain('私密')
  await click('重试')
  expect(modal().querySelectorAll('details')).toHaveLength(10)
  await type(field('试算上限'), '11')
  expect(modal().querySelector('table')).toBeNull()
  expect(api.active.size).toBe(0)
  await click('开始试算')
  expect(modal().textContent).toContain('新增 1')
})

it('晚到的试算和分页请求不覆盖新结果，切主题清理旧会话', async () => {
  const api = bridge()
  const late = Promise.withResolvers<ReplaySummary>()
  const original = api.open.getMockImplementation()!
  api.open.mockImplementationOnce(() => late.promise)
  await start()
  await click('关闭试算')
  await start('11')
  expect(modal().textContent).toContain('新增 1')
  await act(async () => late.resolve(await original({ topicId: 'ai', maxItems: 12 })))
  expect(modal().textContent).toContain('新增 1')
  expect([...api.active.keys()]).toEqual(['run-1'])
  const previous = Promise.withResolvers<MaterialPage>()
  api.materials.mockImplementationOnce(() => previous.promise)
  await click('下一页')
  await click('历史引用')
  await act(async () => previous.resolve({ rows: [], total: 0, offset: 10 }))
  expect(modal().textContent).toContain('撤回前的开放公告')
  const pending = Promise.withResolvers<ReplaySummary>()
  api.open.mockImplementationOnce(() => pending.promise)
  await click('重新试算')
  await render('other')
  await click('试算选材')
  await act(async () => pending.resolve(await original({ topicId: 'ai', maxItems: 12 })))
  expect(api.active.size).toBe(0)
  expect(modal().textContent).toContain('其他主题')
  expect(modal().textContent).not.toContain('新增 2')
})

it('没有来源与窗口为空分别提示，窗口为空时仍能查旧稿', async () => {
  const { store } = bridge()
  store.topics.setSources('ai', [])
  await start()
  expect(modal().textContent).toContain('本主题没有关联来源')
  store.sources.upsert({ ...store.sources.get('s1')!, id: 'empty' })
  store.topics.setSources('ai', ['empty'])
  await click('重新试算')
  expect(modal().textContent).toContain('此时间范围内没有本地材料')
  await click('历史引用')
  expect(modal().textContent).toContain('窗口外旧版')
})

it('没有旧稿时不推断未引用，切换后仍可回到本次试算', async () => {
  bridge(false, 0)
  await start()
  await click('历史引用')
  expect(modal().textContent).toContain('本主题尚无已保存的简报')
  expect(modal().textContent).not.toContain('这期未记录引用')
  await click('本次试算')
  expect(modal().textContent).toContain('新增 2')
})
