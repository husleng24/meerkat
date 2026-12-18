// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TopicSources } from '../src/renderer/src/components/TopicSources'
import type { SourceRecommendationPayload } from '../src/renderer/src/lib/ipc-types'

const sources = ['a1', 'b1', 'c1'].map((id) => ({ id, name: id, kind: 'rss', bucketHint: 'research' }))
const candidate = { id: 'c1', name: 'c1', kind: 'rss', reason: '主题相关', score: 1 }
const list = vi.fn(async () => sources)
const recommend = vi.fn(async (): Promise<SourceRecommendationPayload[]> => [candidate])
const sourceIds = vi.fn(async (id: string) => [id + '1'])
const setSources = vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('meerkat', { sources: { list, recommend }, topics: { sourceIds, setSources } })
  host = document.createElement('div')
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

async function show(topicId: string) {
  await act(async () => root.render(<TopicSources topicId={topicId} topicName={topicId} />))
}

function checked() {
  return Array.from(host.querySelectorAll('label:has(input:checked)'), (label) => label.textContent)
}

async function click(text: string) {
  const control = Array.from(host.querySelectorAll('label, button')).find((el) => el.textContent === text)
  expect(control, text).toBeDefined()
  await act(async () => (control as HTMLElement).click())
}

it('切换主题时未读到完整归属前禁止改写，失败重试后只提交本主题已确认的集合', async () => {
  await show('a')
  expect(checked()).toEqual(['a1'])
  const pending = Promise.withResolvers<string[]>()
  sourceIds.mockReturnValueOnce(pending.promise)
  await show('b')
  expect(host.querySelector('input, button')).toBeNull()
  await act(async () => pending.reject(new Error('读取归属失败')))
  expect(host.textContent).toContain('事实源加载失败')
  expect(host.querySelector('input')).toBeNull()
  expect(host.textContent).not.toMatch(/全选|全不选|全部加入/)
  expect(setSources).not.toHaveBeenCalled()
  await click('重试')
  expect(checked()).toEqual(['b1'])
  await click('c1')
  expect(setSources).toHaveBeenCalledExactlyOnceWith({ topicId: 'b', sourceIds: ['b1', 'c1'] })
})

it('加载来源列表失败时不能清空归属，重试成功后允许对空集合全选和全不选', async () => {
  list.mockRejectedValueOnce(new Error('列表读取失败'))
  sourceIds.mockResolvedValue([])
  await show('b')
  expect(host.textContent).toContain('事实源加载失败')
  expect(host.textContent).not.toContain('全不选')
  await click('重试')
  expect(checked()).toEqual([])
  await click('全选')
  expect(setSources).toHaveBeenLastCalledWith({ topicId: 'b', sourceIds: ['a1', 'b1', 'c1'] })
  await click('全不选')
  expect(setSources).toHaveBeenLastCalledWith({ topicId: 'b', sourceIds: [] })
})

it('旧主题迟到的归属和推荐不会替换当前选择，也不会混入批量加入', async () => {
  const oldIds = Promise.withResolvers<string[]>()
  const oldRecs = Promise.withResolvers<SourceRecommendationPayload[]>()
  sourceIds.mockReturnValueOnce(oldIds.promise)
  recommend.mockReturnValueOnce(oldRecs.promise)
  await show('a')
  await show('b')
  await act(async () => {
    oldIds.resolve(['a1'])
    oldRecs.resolve([{ ...candidate, id: 'a1', name: 'a1' }])
  })
  expect(checked()).toEqual(['b1'])
  await click('全部加入')
  expect(setSources).toHaveBeenCalledExactlyOnceWith({ topicId: 'b', sourceIds: ['b1', 'c1'] })
})

it('推荐请求失败仍可正常编辑主题归属', async () => {
  recommend.mockRejectedValueOnce(new Error('推荐不可用'))
  await show('a')
  expect(host.textContent).toContain('推荐加载失败')
  await click('c1')
  expect(setSources).toHaveBeenCalledExactlyOnceWith({ topicId: 'a', sourceIds: ['a1', 'c1'] })
})

it('保存被拒或抛错时保留已确认的归属和推荐，下一次修改不携带失败的选择', async () => {
  setSources.mockResolvedValueOnce({ ok: false, error: '主题不存在' }).mockRejectedValueOnce(new Error('写入中断'))
  await show('a')
  await click('全部加入')
  expect(host.textContent).toContain('主题不存在')
  expect(checked()).toEqual(['a1'])
  await click('＋ c1')
  expect(host.textContent).toContain('保存失败')
  expect(checked()).toEqual(['a1'])
  await click('b1')
  expect(setSources).toHaveBeenLastCalledWith({ topicId: 'a', sourceIds: ['a1', 'b1'] })
  expect(checked()).toEqual(['a1', 'b1'])
  expect(host.textContent).not.toContain('保存失败')
})

it('整组替换在途时不重复写入，切换后旧主题保存结果不能更新新主题', async () => {
  const save = Promise.withResolvers<{ ok: boolean }>()
  setSources.mockReturnValueOnce(save.promise)
  await show('a')
  await click('b1')
  await click('全不选')
  await click('全部加入')
  await click('a1')
  expect(setSources).toHaveBeenCalledExactlyOnceWith({ topicId: 'a', sourceIds: ['a1', 'b1'] })
  await show('b')
  await act(async () => save.resolve({ ok: true }))
  expect(host.textContent).not.toContain('已更新')
  expect(checked()).toEqual(['b1'])
  await click('＋ c1')
  expect(setSources).toHaveBeenLastCalledWith({ topicId: 'b', sourceIds: ['b1', 'c1'] })
  expect(host.textContent).not.toContain('全部加入')
})
