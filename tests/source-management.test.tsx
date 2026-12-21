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
const source = {
  id: 'old', name: '旧订阅', kind: 'rss', bucketHint: 'product', enabled: true, failStreak: 3,
  lastContentAt: Date.now() - 7_200_000, lastError: '已连接，未能解析订阅内容'
}
const candidate = {
  ...source, id: 'next', name: '新订阅', failStreak: 0, lastOkAt: 1, url: 'https://example.com/feed',
  lastError: undefined, emptyStreak: 1
}
const replaceSource = vi.fn(async () => ({ ok: true }))
const add = vi.fn()
const createTopic = vi.fn()
const toggle = vi.fn(async () => ({ ok: true }))
const remove = vi.fn(async () => ({ ok: true, action: 'archive' }))
const confirm = vi.fn(() => true)
const refresh = vi.fn()
const probe = vi.fn(async (): Promise<{ ok: boolean; n?: number; error?: string }> =>
  ({ ok: false, error: '来源配置已变更，本次结果未采用' }))
let root: Root
let host: HTMLDivElement

function Page() {
  const state = useSources()
  return <SourcesPage state={state} {...useSortedSources(state.sources)} topics={topics} activeTopic="乙"
    onCreateTopic={createTopic} onTopicsChanged={refresh} />
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('confirm', confirm)
  vi.stubGlobal('meerkat', {
    topics: { sourceIds: async () => ['old'], replaceSource },
    sources: {
      list: async () => [source, candidate], toggle, remove, add, test: probe,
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

it('从来源表单新建同名主题时展示失败原因，不误报已绑定', async () => {
  vi.stubGlobal('prompt', () => '主题乙')
  createTopic.mockResolvedValueOnce({ ok: false, error: '主题名称重复：「主题乙」，请先改名' })
  await click('新增事实源')
  await click('＋ 新建主题并加入')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('主题名称重复')
  expect(add).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
})

it('新增和归属一次提交，失败保留输入和选择，重试成功后展示确认', async () => {
  add.mockResolvedValueOnce({ ok: false, error: '主题乙已达到 500 个源的上限' })
    .mockResolvedValueOnce({ ok: true, id: 'new' })
  await click('新增事实源')
  const name = host.querySelector<HTMLInputElement>('[placeholder="例如：我的博客"]')!
  const url = host.querySelector<HTMLInputElement>('[placeholder="https://example.com/feed.xml"]')!
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(name, '测试新源')
    name.dispatchEvent(new Event('input', { bubbles: true }))
    setValue.call(url, 'https://example.org/rss')
    url.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('添加')
  expect(add).toHaveBeenCalledWith(expect.objectContaining({ topicIds: ['乙'], name: '测试新源', url: 'https://example.org/rss' }))
  expect(host.textContent).toContain('主题乙已达到 500 个源的上限')
  expect(name.value).toBe('测试新源')
  expect(url.value).toBe('https://example.org/rss')
  expect(refresh).not.toHaveBeenCalled()
  await click('添加')
  expect(add.mock.calls[1]).toEqual(add.mock.calls[0])
  expect(host.contains(name)).toBe(false)
  expect(host.textContent).toContain('已添加，并加入 1 个主题')
  expect(refresh).toHaveBeenCalledOnce()
})

it('过期探测单独提示，不把拒收原因写成来源健康度', async () => {
  await click('测试')
  expect(probe).toHaveBeenCalledWith('old')
  expect(host.querySelector('[role="status"]')?.textContent).toContain('来源配置已变更')
  expect(host.querySelector('[title*="来源配置已变更"]')).toBeNull()
})

it('来源页面区分上次有内容、一次空列表和连接成功后的解析异常', async () => {
  expect(host.textContent).toContain('最近有内容 2 小时前')
  expect(host.textContent).toContain('最近 1 次列表为空')
  expect(host.textContent).toContain('已连接，未能解析订阅内容')
  probe.mockResolvedValueOnce({ ok: true, n: 0 })
  await click('测试')
  expect(host.querySelector('[role="status"]')?.textContent).toContain('本次无匹配条目')
})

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
