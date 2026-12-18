// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SourcesPage } from '../src/renderer/src/components/SourcesPage'
import { useSortedSources, useSources } from '../src/renderer/src/lib/useSources'

const topics = ['甲', '乙'].map((name) => ({
  id: name, name: '主题' + name, domainId: 'ai', enabled: true, hour: 8, minute: 0,
  sourceCount: 1, hasBrief: false, todayCount: 0, unreadCount: 0
}))
const source = { id: 'old', name: '旧订阅', kind: 'rss', bucketHint: 'product', enabled: true, failStreak: 3 }
const candidate = { ...source, id: 'next', name: '新订阅', failStreak: 0, lastOkAt: 1, url: 'https://example.com/feed' }
const replaceSource = vi.fn(async () => ({ ok: true }))
const toggle = vi.fn(async () => ({ ok: true }))
const remove = vi.fn(async () => ({ ok: true, action: 'archive' }))
const confirm = vi.fn(() => true)
const refresh = vi.fn()
let root: Root
let host: HTMLDivElement

function Page() {
  const state = useSources()
  return <SourcesPage state={state} {...useSortedSources(state.sources)} topics={topics} activeTopic="乙" onTopicsChanged={refresh} />
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('confirm', confirm)
  vi.stubGlobal('meerkat', {
    topics: { sourceIds: async () => ['old'], replaceSource },
    sources: {
      list: async () => [source, candidate], toggle, remove,
      recentTitles: async () => ['候选最近的报道'],
      removalImpact: async () => ({ items: 8, decisions: 2, saved: 3, linkedItems: 4, action: 'archive' })
    }
  })
  host = document.createElement('div')
  root = createRoot(host)
  await act(async () => root.render(<Page />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

async function click(label: string) {
  const button = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === label || b.title === label)
  expect(button, label).toBeDefined()
  await act(async () => button!.click())
}

it('替换只作用于选中的主题，预览候选内容后确认，绝不调用全局停用', async () => {
  await click('仅此主题换源')
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('主题乙'))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(candidate.url))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('候选最近的报道'))
  expect(replaceSource).toHaveBeenCalledWith({ topicId: '乙', fromId: 'old', toId: 'next' })
  expect(toggle).not.toHaveBeenCalled()
  expect(refresh).toHaveBeenCalledOnce()
})

it('全局停用会列出所有受影响主题，取消后保持原状', async () => {
  confirm.mockReturnValueOnce(false)
  await click('全局停用')
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/主题甲.*主题乙/))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('没有启用的源'))
  expect(toggle).not.toHaveBeenCalled()
})

it('有个人记录时确认框列明归档和保留的数量，成功后提示如何恢复采集', async () => {
  await click('移除')
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/归档.*8 条.*2 条判断.*3 条收藏/s))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('4 条素材关联事件判断、评论或跟踪'))
  expect(remove).toHaveBeenCalledWith('old')
  expect(host.textContent).toContain('重新启用')
  expect(refresh).toHaveBeenCalledOnce()
})
