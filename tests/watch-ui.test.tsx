// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import App from '../src/renderer/src/App'
import { EventPage } from '../src/renderer/src/components/EventPage'
import { StoryProvider } from '../src/renderer/src/lib/useStories'
import type { BriefPayload, StoryNoticePayload, WatchCoverage, WatchResult } from '../src/renderer/src/lib/ipc-types'

const url = 'https://example.org/orbit'
const at = Date.UTC(2026, 11, 18)
const update = {
  storyId: 's1', batchId: at - 100, at, kind: 'condition', previous: '仅开放测试',
  reason: '命中自托管正式版', evidence: {
    itemId: 'b', title: 'Orbit 正式发布', summary: '支持自托管', sourceName: '官方日志', url
  }
}
const story = {
  id: 's1', title: 'Orbit 测试版', topicId: 'ai', itemId: 'a', status: 'active',
  missCount: 3, nodeCount: 0, itemCount: 2, eventKey: 'orbit:key',
  watch: { mode: 'condition', condition: '自托管正式版' }, updates: [update],
  pendingCount: 0, pending: [],
  judgment: '等待自托管', coverageWarning: '发布日志获取失败'
}

let host: HTMLDivElement
let root: Root
let open: (id: string) => void
let updated: () => void
let deliver: (items: StoryNoticePayload[]) => void
function delivery({ storyId, batchId, at, evidence: { itemId, title } } = update): StoryNoticePayload {
  return { storyId, batchId, at, itemId, title }
}
function desktop() {
  const brief: BriefPayload = {
    topicId: 'ai', createdAt: at, revision: 'current', date: '2026-12-18', kind: 'short', model: 'short',
    urlToIds: { [url]: ['a'] },
    markdown: '# 测试简报 · 2026-12-18\n\n## ① 模型与产品发布\n\n- **Orbit 测试版** 说明。[来源](' + url + ')'
  }
  return {
    briefLatest: async () => brief,
    briefByDate: async () => ({ ...brief, date: '2026-12-12', revision: 'previous' }),
    briefList: async () => [{ date: '2026-12-12', createdAt: 1, kind: 'short', model: 'short', linkCheck: '', chars: 40, summary: '历史稿' }],
    topics: {
      list: async () => [{ id: 'ai', name: 'AI', domainId: 'ai', enabled: true, sourceCount: 1, hasBrief: true, todayCount: 1, unreadCount: 1 }],
      sourceIds: async () => []
    },
    decisions: { list: async () => [{ itemId: 'a', note: '等待自托管' }] },
    sources: { list: async () => [] },
    stories: {
      coverage: vi.fn(async () => ({
        topicId: 'ai',
        topics: [{ id: 'ai', name: 'AI 综合', covered: 1, total: 1, sourceCount: 3 }]
      })),
      needsReview: async () => [],
      list: vi.fn(async (): Promise<unknown[]> => []),
      start: vi.fn(async (): Promise<WatchResult> => ({ ok: true, storyId: 's2' })),
      configure: vi.fn(async () => ({ ok: true, storyId: 's1' })),
      setStatus: vi.fn(async ({ id }: { id: string; status: string }) => ({ id })),
      onOpen: (cb: typeof open) => { open = cb },
      onNotice: (cb: typeof deliver) => { deliver = cb },
      onUpdated: (cb: typeof updated) => { updated = cb }
    },
    events: {
      get: async () => ({ ...story, key: story.eventKey, event: 'product', items: [{ id: 'a', title: '原报道', at, url }],
        decisions: [], note: { note: '原有判断' } }),
      toStory: vi.fn(async () => ({ ok: true, existing: true, storyId: 's1' }))
    }
  }
}

let api: ReturnType<typeof desktop>
beforeEach(() => {
  history.replaceState(null, '', '/')
  localStorage.clear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  deliver = vi.fn()
  api = desktop()
  vi.stubGlobal('meerkat', api)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function button(label: string) {
  const found = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)
  expect(found, label).toBeDefined()
  return found!
}
const click = (label: string) => act(async () => button(label).click())
async function expandReport() {
  const toggle = host.querySelector<HTMLButtonElement>('article h3 button[aria-expanded="false"]')
  expect(toggle).not.toBeNull()
  await act(async () => toggle!.click())
}
async function collapseReport() {
  const toggle = host.querySelector<HTMLButtonElement>('article h3 button[aria-expanded="true"]')!
  await act(async () => toggle.click())
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
}
const input = () => host.querySelector<HTMLInputElement>('input[aria-label="等待的变化"]')!
async function setCondition(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('今日待看独立于简报，关闭、稍后、切页都不确认，标记只作用于已展示的变化', async () => {
  const pending = { ...update, changeKey: 'b' }
  const current = { ...story, pendingCount: 1, pending: [pending] }
  api.briefLatest = async () => ({ ...await desktop().briefLatest(), kind: 'no-change', markdown: '' })
  api.stories.list.mockResolvedValue([current, { ...current, id: 'foreign', topicId: 'other', title: '别的主题' }])
  const markRead = vi.fn().mockRejectedValueOnce(new Error('写入失败')).mockImplementation(async () => {
    api.stories.list.mockResolvedValue([story])
    updated()
    return true
  })
  Object.assign(api.stories, { markRead })
  await act(async () => root.render(<App />))
  expect(host.textContent).toContain('本期简报没有新条目')
  expect(host.textContent).toContain('1 条进展待看')
  expect(host.textContent).not.toContain('别的主题')
  expect(host.textContent).toContain('此前 · 仅开放测试')
  expect(host.textContent).toContain('我的判断 · 等待自托管')
  expect(host.textContent).toContain('发布日志获取失败')
  await act(async () => deliver([delivery()]))
  await click('关闭进展提示')
  await click('稍后再看')
  expect(host.textContent).not.toContain('此前 · 仅开放测试')
  await click('展开待看')
  await click('查看跟踪')
  expect(markRead).not.toHaveBeenCalled()
  const row = () => host.querySelector('#story-s1')!
  expect(row().textContent?.match(/此前 · 仅开放测试/g)).toHaveLength(1)
  const read = () => act(async () => [...row().querySelectorAll('button')].find(b => b.textContent === '标为已看')!.click())
  await read()
  expect(row().textContent).toContain('未能标为已看')
  await read()
  expect(markRead).toHaveBeenLastCalledWith({ storyId: 's1', batchId: update.batchId, changeKey: 'b' })
  expect(row().textContent).not.toContain('标为已看')
  expect(row().textContent).toContain('此前 · 仅开放测试')
})

it('未成稿时仍能看到结束前的待看，历史简报和周汇总不混入当前提醒', async () => {
  const archived = {
    ...story, status: 'archived', pendingCount: 1, pending: [{ ...update, changeKey: 'b', basisStatus: 'deleted' }]
  }
  api.stories.list.mockResolvedValue([archived, { ...story, id: 'weekly', watch: { mode: 'weekly' } }])
  Object.assign(api, { briefLatest: async () => null })
  await act(async () => root.render(<App />))
  expect(host.textContent).toContain('还没有简报')
  expect(host.textContent).toContain('1 条进展待看')
  expect(host.textContent).toContain('原判断已删除')
  expect(host.textContent).not.toContain('我的判断 · 等待自托管')
  expect(host.textContent).not.toContain('发布日志获取失败')
  await click('查看跟踪')
  expect(document.activeElement?.id).toBe('story-s1')
  await click('资料库')
  await click('历史简报')
  await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent?.includes('2026-12-12'))!.click())
  expect(host.querySelector('[aria-label="本主题跟踪"]')).toBeNull()
  expect(host.querySelector('[aria-label="1 条进展待看"]')).not.toBeNull()
})

it('较早待看按需读取，列表变化后不能展示迟到的旧判断，翻页不确认消息', async () => {
  const pending = [6, 5, 4, 3, 2].map(batchId => ({ ...update, changeKey: 'b', batchId }))
  const older = { ...pending[0], batchId: 1, reason: '第一条进展' }
  const current = { ...story, pendingCount: 6, pending }
  api.stories.list.mockResolvedValue([current])
  const pendingPage = vi.fn().mockResolvedValue([older])
  const markRead = vi.fn()
  Object.assign(api.stories, { pendingPage, markRead })
  await act(async () => root.render(<App />))
  await click('展开其他 5 条')
  expect(pendingPage).not.toHaveBeenCalled()
  await click('更早待看')
  expect(pendingPage).toHaveBeenCalledWith({ id: story.id, offset: 5 })
  expect(host.textContent).toContain('第一条进展')
  await click('较新待看')
  let finish!: (value: unknown[]) => void
  pendingPage.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await click('更早待看')
  api.stories.list.mockResolvedValue([{ ...current, pendingCount: 5 }])
  await act(async () => updated())
  await act(async () => finish([older]))
  expect(host.textContent).not.toContain('第一条进展')
  expect(markRead).not.toHaveBeenCalled()
})

it('关键来源只从主题内已启用的来源中选择，保存时保留已有规则', async () => {
  location.hash = 'stories'
  api.stories.list.mockResolvedValue([story])
  Object.assign(api.topics, { sourceIds: async () => ['official', 'disabled'] })
  Object.assign(api.sources, { list: async () => [
    { id: 'official', name: '官方公告', enabled: true }, { id: 'other', name: '无关', enabled: true },
    { id: 'disabled', name: '已停用', enabled: false }
  ] })
  await act(async () => root.render(<App />))
  await click('编辑提醒')
  const picker = host.querySelector('details')!
  expect(picker.textContent).not.toMatch(/无关|已停用/)
  await act(async () => picker.querySelector('input')!.click())
  await click('保存提醒')
  expect(api.stories.configure).toHaveBeenCalledWith({ id: 's1', watch: { ...story.watch, criticalSourceIds: ['official'] } })
})

it.each(['today', 'timeline'])('从 %s 的有效卡片直接跟踪，异步更新后保留跟踪状态', async (nav) => {
  location.hash = nav
  await act(async () => root.render(<App />))
  if (nav === 'timeline') {
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent?.includes('2026-12-12'))!.click())
  }
  await expandReport()
  await click('有实质进展再告诉我')
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({ itemId: 'a', topicId: 'ai', watch: 'quick' })
  expect(api.stories.coverage).not.toHaveBeenCalled()
  expect(host.querySelector('article')?.textContent).toContain('已跟踪')
  api.stories.list.mockResolvedValue([{ ...story, eventKey: undefined, watch: { mode: 'progress' } }])
  await act(async () => updated())
  expect(host.querySelector('article')?.textContent).toContain('跟踪中')
  expect(api.stories.list).toHaveBeenCalledTimes(2)
  await click('管理跟踪')
  expect(document.activeElement?.id).toBe('story-s1')
})

async function selectReport(id: string) {
  const picker = host.querySelector<HTMLSelectElement>('article select[aria-label="关联报道"]')
  expect(picker).not.toBeNull()
  await act(async () => {
    picker!.value = id
    picker!.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

it('合并卡片先选报道，不能把首条的跟踪、判断和评论身份套给其他报道', async () => {
  const brief = await api.briefLatest()
  const other = url + '/official'
  api.briefLatest = async () => ({
    ...brief,
    markdown: brief.markdown + ' [产品公告](' + other + ')',
    urlToIds: { [url]: ['a'], [other]: ['b'] }
  })
  api.stories.list.mockResolvedValue([{ ...story, eventKey: undefined, status: 'paused' }])
  await act(async () => root.render(<App />))
  await expandReport()
  const card = host.querySelector('article')!
  expect(card.textContent).not.toMatch(/已暂停|有实质进展再告诉我|设置提醒/)
  expect(card.dataset.itemId).toBeUndefined()
  await selectReport('a')
  expect(card.textContent).toContain('已暂停')
  expect(card.textContent).toContain('等待自托管')
  await selectReport('b')
  expect(card.textContent).not.toContain('等待自托管')
  expect(card.dataset.itemId).toBe('b')
  expect(api.stories.start).not.toHaveBeenCalled()
  await click('设置提醒')
  expect(card.querySelector('[aria-label="关联报道"]')?.matches(':disabled')).toBe(true)
  expect(api.stories.coverage).toHaveBeenCalledWith({ itemId: 'b', topicId: 'ai' })
  expect(button('出现反证').disabled).toBe(true)
  await click('取消')
  const comment = vi.fn()
  window.addEventListener('meerkat:comment-item', comment, { once: true })
  await click('评论')
  expect(comment.mock.calls[0]?.[0].detail).toMatchObject({ itemId: 'b', topicId: 'ai' })
  await click('有实质进展再告诉我')
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({ itemId: 'b', topicId: 'ai', watch: 'quick' })
  expect(card.textContent).toContain('已跟踪')
  await selectReport('a')
  expect(card.textContent).toContain('已暂停')
  expect(card.textContent).not.toContain('已跟踪')
})

it('同一报道的多个链接仍可一键跟踪', async () => {
  const brief = await api.briefLatest()
  const second = url + '/second'
  const related = { ...brief, markdown: brief.markdown + ' [同源](' + second + ')' }
  api.briefLatest = async () => ({ ...related, urlToIds: { [url]: ['a'], [second]: ['a'] } })
  await act(async () => root.render(<App />))
  await expandReport()
  expect(host.querySelector('[aria-label="关联报道"]')).toBeNull()
  await click('有实质进展再告诉我')
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({ itemId: 'a', topicId: 'ai', watch: 'quick' })
})

it('另一篇报道可用自己的判断开启反证，提交期间不能切换报道', async () => {
  const brief = await api.briefLatest()
  const second = url + '/second'
  api.briefLatest = async () => ({
    ...brief, markdown: brief.markdown + ' [另一个来源](' + second + ')',
    urlToIds: { [url]: ['a'], [second]: ['b'] }
  })
  api.decisions.list = async () => [{ itemId: 'b', note: 'Orbit 已经支持 SSO' }]
  const response = Promise.withResolvers<WatchResult>()
  api.stories.start.mockReturnValueOnce(response.promise)
  await act(async () => root.render(<App />))
  await expandReport()
  await selectReport('b')
  await click('设置提醒')
  expect(button('出现反证').disabled).toBe(false)
  await click('出现反证')
  await click('开始跟踪')
  expect(host.querySelector('[aria-label="关联报道"]')?.matches(':disabled')).toBe(true)
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({ topicId: 'ai', itemId: 'b', watch: { mode: 'counter' } })
  await act(async () => response.resolve({ ok: false, error: '范围改变' }))
  expect(host.textContent).toContain('范围改变')
  await click('取消')
  expect(host.querySelector('[aria-label="关联报道"]')?.matches(':disabled')).toBe(false)
})

it('缺少一条链接的对应报道时，剩余报道需要明确选择', async () => {
  const brief = await api.briefLatest()
  api.briefLatest = async () => ({ ...brief, markdown: brief.markdown + ' [失效链接](https://example.org/gone)' })
  await act(async () => root.render(<App />))
  await expandReport()
  const card = host.querySelector('article')!
  expect(card.textContent).toContain('无法跟踪')
  expect(card.textContent).not.toContain('有实质进展再告诉我')
  await selectReport('a')
  await click('有实质进展再告诉我')
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({ itemId: 'a', topicId: 'ai', watch: 'quick' })
})

it('覆盖减少时先确认来源，再按手动选择提交', async () => {
  api.stories.start.mockResolvedValueOnce({
    ok: false, error: '请确认跟踪范围',
    coverage: { topicId: 'ai', topics: [{ id: 'ai', name: 'AI 综合', covered: 1, total: 2, sourceCount: 3 }] }
  })
  await act(async () => root.render(<App />))
  await expandReport()
  await click('有实质进展再告诉我')
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({ itemId: 'a', topicId: 'ai', watch: 'quick' })
  expect(host.textContent).toContain('AI 综合')
  expect(host.textContent).toContain('覆盖 1/2 个原始来源')
  expect(host.textContent).toContain('请确认跟踪范围')
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenLastCalledWith({ itemId: 'a', topicId: 'ai', watch: { mode: 'progress' } })
})

it('设置条件时原始来源停用，保留草稿并按最新范围要求确认', async () => {
  await act(async () => root.render(<App />))
  await expandReport()
  await click('设置提醒')
  await click('满足条件')
  await setCondition('自托管正式版')
  api.stories.start.mockResolvedValueOnce({
    ok: false, error: '当前主题未覆盖原始来源',
    coverage: { topicId: 'ai', topics: [{ id: 'ai', name: 'AI 综合', covered: 0, total: 1, sourceCount: 2 }] }
  })
  await click('开始跟踪')
  expect(host.textContent).toContain('覆盖 0/1 个原始来源')
  expect(button('开始跟踪').disabled).toBe(true)
  expect(input().value).toBe('自托管正式版')
  await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="仅跟踪其他来源"]')!.click())
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenLastCalledWith({
    itemId: 'a', topicId: 'ai', allowUncovered: true, watch: { mode: 'condition', condition: '自托管正式版' }
  })
})

it('一键跟踪拒绝后不显示成功，可明确重试', async () => {
  api.stories.start.mockRejectedValueOnce(new Error('通信中断'))
  await act(async () => root.render(<App />))
  await expandReport()
  await click('有实质进展再告诉我')
  expect(host.querySelector('article [role="alert"]')?.textContent).toContain('重试')
  expect(host.querySelector('article')?.textContent).not.toContain('已跟踪')
  await click('有实质进展再告诉我')
  expect(api.stories.start).toHaveBeenCalledTimes(2)
  expect(host.querySelector('article')?.textContent).toContain('已跟踪')
})

it('收起条目后收到跟踪失败，重新展开仍可查看原因并重试', async () => {
  const response = Promise.withResolvers<WatchResult>()
  api.stories.start.mockReturnValueOnce(response.promise)
  await act(async () => root.render(<App />))
  expect(host.querySelector('article')?.textContent).not.toContain('设置提醒')
  expect(api.stories.coverage).not.toHaveBeenCalled()
  await expandReport()
  await click('有实质进展再告诉我')
  await collapseReport()
  await act(async () => response.resolve({ ok: false, error: '原始报道已不存在' }))
  await expandReport()
  expect(host.querySelector('article [role="alert"]')?.textContent).toBe('原始报道已不存在')
  expect(button('有实质进展再告诉我').disabled).toBe(false)
  expect(api.stories.start).toHaveBeenCalledTimes(1)
})

it('快捷跟踪请求期间展开不重复提交，折叠期间返回的来源缺口仍要求确认', async () => {
  const response = Promise.withResolvers<WatchResult>()
  api.stories.start.mockReturnValueOnce(response.promise)
  await act(async () => root.render(<App />))
  await expandReport()
  await click('有实质进展再告诉我')
  await collapseReport()
  await expandReport()
  expect(button('有实质进展再告诉我').disabled).toBe(true)
  await collapseReport()
  await act(async () => response.resolve({
    ok: false, error: '请确认跟踪范围',
    coverage: { topicId: 'ai', topics: [{ id: 'ai', name: 'AI 综合', covered: 1, total: 2, sourceCount: 2 }] }
  }))
  await expandReport()
  expect(host.textContent).toContain('覆盖 1/2 个原始来源')
  expect(button('开始跟踪').disabled).toBe(false)
  expect(api.stories.start).toHaveBeenCalledTimes(1)
})

it('读取来源时折叠条目，条件草稿和稍后返回的范围都保留', async () => {
  const response = Promise.withResolvers<WatchCoverage>()
  api.stories.coverage.mockReturnValueOnce(response.promise)
  await act(async () => root.render(<App />))
  await expandReport()
  await click('设置提醒')
  await click('满足条件')
  await setCondition('自托管正式版')
  await collapseReport()
  await act(async () => response.resolve(await desktop().stories.coverage()))
  await expandReport()
  expect(input().value).toBe('自托管正式版')
  expect(button('满足条件').getAttribute('aria-pressed')).toBe('true')
  expect(host.textContent).toContain('覆盖 1/1 个原始来源')
  expect(api.stories.coverage).toHaveBeenCalledTimes(1)
  expect(api.stories.start).not.toHaveBeenCalled()
})

it('主题没有启用来源时提示去订阅，不能授权跟踪其他来源', async () => {
  api.stories.start.mockResolvedValueOnce({
    ok: false, error: '当前主题没有启用的信息源',
    coverage: { topicId: 'ai', topics: [{ id: 'ai', name: 'AI', sourceCount: 0, covered: 0, total: 1 }] }
  })
  await act(async () => root.render(<App />))
  await expandReport()
  await click('有实质进展再告诉我')
  expect(host.textContent).toContain('请先为主题启用信息源')
  expect(host.querySelector('[aria-label="仅跟踪其他来源"]')).toBeNull()
  expect(button('开始跟踪').disabled).toBe(true)
  await click('取消')
  expect(api.stories.start).toHaveBeenCalledTimes(1)
})

it('已暂停的条目只能查看跟踪，展开不会恢复或覆盖设置', async () => {
  api.stories.list.mockResolvedValue([{ ...story, status: 'paused', eventKey: undefined }])
  await act(async () => root.render(<App />))
  await expandReport()
  const card = host.querySelector('article')!
  expect(card.textContent).toContain('已暂停')
  expect(card.textContent).not.toContain('有实质进展再告诉我')
  await click('管理跟踪')
  expect(document.activeElement?.id).toBe('story-s1')
  expect(api.stories.setStatus).not.toHaveBeenCalled()
  expect(api.stories.start).not.toHaveBeenCalled()
  expect(api.stories.configure).not.toHaveBeenCalled()
})

it('连点只发送一条请求，切换主题后旧回执不会开启新主题跟踪或替换其状态', async () => {
  addDevTopic()
  let done!: (r: WatchResult) => void
  api.stories.start.mockReturnValueOnce(new Promise(resolve => { done = resolve }))
  await act(async () => root.render(<App />))
  await expandReport()
  const quick = button('有实质进展再告诉我')
  await act(async () => { quick.click(); quick.click() })
  expect(quick.disabled).toBe(true)
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({ itemId: 'a', topicId: 'ai', watch: 'quick' })
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', ctrlKey: true })) })
  await expandReport()
  await act(async () => done({ ok: true, storyId: 's1' }))
  expect(host.querySelector('article')?.textContent).not.toContain('已跟踪')
  expect(button('有实质进展再告诉我').disabled).toBe(false)
  expect(api.stories.start).toHaveBeenCalledTimes(1)
})

it('自定条件非空才可提交，失败后保留输入，允许重试', async () => {
  api.stories.start.mockRejectedValueOnce(new Error('断开'))
  await act(async () => root.render(<App />))
  await expandReport()
  await click('设置提醒')
  expect(api.stories.start).not.toHaveBeenCalled()
  expect(host.textContent).toContain('覆盖 1/1 个原始来源')
  expect(host.textContent?.split('等待自托管')).toHaveLength(2)
  await click('满足条件')
  expect(button('开始跟踪').disabled).toBe(true)
  await setCondition('  自托管正式版  ')
  await click('开始跟踪')
  expect(host.querySelector('[role=alert]')?.textContent).toContain('重试')
  expect(input().value.trim()).toBe('自托管正式版')
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenLastCalledWith({ itemId: 'a', topicId: 'ai', watch: { mode: 'condition', condition: '自托管正式版' } })
})

it('等待条件预览会阻止无法识别的条件，修正为明确的撤回目标后可保存', async () => {
  await act(async () => root.render(<App />))
  await expandReport()
  await click('设置提醒')
  await click('满足条件')
  await setCondition('自托管版尚未支持 SAML')
  expect(host.textContent).toContain('无法识别等待条件')
  expect(button('开始跟踪').disabled).toBe(true)
  expect(api.stories.start).not.toHaveBeenCalled()
  await setCondition('撤回 SAML 支持')
  expect(host.textContent).not.toContain('无法识别等待条件')
  expect(host.textContent).toContain('撤回或停止支持')
  expect(button('开始跟踪').disabled).toBe(false)
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenCalledExactlyOnceWith({
    itemId: 'a', topicId: 'ai', watch: { mode: 'condition', condition: '撤回 SAML 支持' }
  })
})

it('事件页展示唯一覆盖主题，评论和跟踪都沿用可见选择', async () => {
  api.stories.coverage.mockResolvedValue({
    topicId: 'dev',
    topics: [
      { id: 'ai', name: 'AI 综合', sourceCount: 2, covered: 0, total: 2 },
      { id: 'dev', name: '开发工具', sourceCount: 3, covered: 2, total: 2 }
    ]
  })
  await act(async () => root.render(
    <StoryProvider><EventPage eventKey={story.eventKey} entityId="orbit" topicId="ai" onBack={vi.fn()} /></StoryProvider>
  ))
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="跟踪主题"]')!
  expect(select.value).toBe('dev')
  expect(host.textContent).toContain('覆盖 2/2 个原始来源')
  const comment = vi.fn()
  window.addEventListener('meerkat:comment-event', comment, { once: true })
  await click('评论 / 时间线')
  expect(comment.mock.calls[0]?.[0].detail.topicId).toBe('dev')
  await click('有实质进展再告诉我')
  expect(api.events.toStory).toHaveBeenCalledWith(expect.objectContaining({ topicId: 'dev' }))
})

it('主题没有可用来源时不允许跟踪，仍可打开当前主题的事件评论', async () => {
  api.stories.coverage.mockResolvedValue({
    topicId: '',
    topics: [{ id: 'ai', name: 'AI 综合', sourceCount: 0, covered: 0, total: 1 }]
  })
  await act(async () => root.render(
    <StoryProvider><EventPage eventKey={story.eventKey} entityId="orbit" topicId="ai" onBack={vi.fn()} /></StoryProvider>
  ))
  expect(button('有实质进展再告诉我').disabled).toBe(true)
  const comment = vi.fn()
  window.addEventListener('meerkat:comment-event', comment, { once: true })
  await click('评论 / 时间线')
  expect(comment.mock.calls[0]?.[0].detail.topicId).toBe('ai')
})

it('卡片改选覆盖主题后，列表更新仍显示所选主题中的跟踪状态', async () => {
  api.stories.start.mockResolvedValueOnce({
    ok: false, error: '当前主题未覆盖原始来源',
    coverage: { topicId: 'ai', topics: [
      { id: 'ai', name: 'AI 综合', sourceCount: 1, covered: 0, total: 1 },
      { id: 'dev', name: '开发工具', sourceCount: 3, covered: 1, total: 1 }
    ] }
  })
  await act(async () => root.render(<App />))
  await expandReport()
  await click('有实质进展再告诉我')
  expect(host.querySelector<HTMLSelectElement>('select[aria-label="跟踪主题"]')?.value).toBe('ai')
  expect(button('开始跟踪').disabled).toBe(true)
  await chooseDev()
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenCalledWith(expect.objectContaining({ topicId: 'dev' }))
  expect(host.querySelector('article')?.textContent).toContain('开发工具')
  api.stories.list.mockResolvedValue([{ ...story, topicId: 'dev', eventKey: undefined }])
  await act(async () => updated())
  expect(host.querySelector('article')?.textContent).toContain('跟踪中')
  expect(host.querySelector('article')?.textContent).toContain('开发工具')

  api.stories.list.mockResolvedValue([{ ...story, topicId: 'dev', status: 'archived', eventKey: undefined }])
  await act(async () => updated())
  await click('有实质进展再告诉我')
  expect(api.stories.start).toHaveBeenCalledTimes(2)
  expect(host.querySelector<HTMLSelectElement>('select[aria-label="跟踪主题"]')?.value).toBe('dev')
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenLastCalledWith({ topicId: 'dev', itemId: 'a', watch: { mode: 'progress' } })
})

function addDevTopic() {
  const list = api.topics.list
  api.topics.list = async () => {
    const [ai] = await list()
    return [ai, { ...ai, id: 'dev', name: '开发工具' }]
  }
  api.stories.coverage.mockResolvedValue({
    topicId: 'ai',
    topics: [
      { id: 'ai', name: 'AI', sourceCount: 2, covered: 1, total: 1 },
      { id: 'dev', name: '开发工具', sourceCount: 3, covered: 1, total: 1 }
    ]
  })
}

async function chooseDev() {
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="跟踪主题"]')!
  await act(async () => {
    select.value = 'dev'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

it('选了其他主题后取消设置，评论恢复原阅读主题', async () => {
  addDevTopic()
  await act(async () => root.render(<App />))
  await expandReport()
  await click('设置提醒')
  await chooseDev()
  await click('取消')
  const comment = vi.fn()
  window.addEventListener('meerkat:comment-item', comment, { once: true })
  await click('评论')
  expect(comment.mock.calls[0]?.[0].detail).toMatchObject({ topicId: 'ai', itemId: 'a' })
  expect(api.stories.start).not.toHaveBeenCalled()
})

it.each(['评论', '选中文字跟踪'])('卡片自选主题后，%s 使用相同主题的会话', async (action) => {
  addDevTopic()
  const { scrollTo } = HTMLElement.prototype
  HTMLElement.prototype.scrollTo = vi.fn()
  onTestFinished(() => { HTMLElement.prototype.scrollTo = scrollTo })
  const ensureItem = vi.fn(async (input) => ({ ...input, scope: 'item', id: 'item-thread' }))
  Object.assign(api, { chat: { ensureItem, models: async () => [], messages: async () => [] } })
  await act(async () => root.render(<App />))
  await expandReport()
  await click('设置提醒')
  await chooseDev()
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenCalledWith(expect.objectContaining({ topicId: 'dev', itemId: 'a' }))
  api.stories.list.mockResolvedValue([{ ...story, topicId: 'dev', eventKey: undefined }])
  await act(async () => updated())
  await click('编辑')
  await click('取消')
  if (action === '评论') {
    await click('评论')
  } else {
    const range = document.createRange()
    range.selectNodeContents(host.querySelector('article h3')!)
    range.getBoundingClientRect = () => new DOMRect(10, 20, 100, 16)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    await act(async () => {
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 10))
    })
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('[data-selection-agent] button')]
    await act(async () => buttons.find(b => b.textContent === '跟踪')!.click())
  }
  expect(ensureItem).toHaveBeenCalledWith(expect.objectContaining({ topicId: 'dev', itemId: 'a' }))
  expect(host.querySelector('[aria-label="AI 对话"]')?.textContent).toContain('开发工具')
  expect(host.querySelector('article')?.textContent).toContain('开发工具')
})

it('同名跟踪分别标明主题，时间线沿用所选跟踪，停止不会作用于另一主题', async () => {
  addDevTopic()
  location.hash = 'stories'
  const dev = { ...story, id: 'dev-watch', topicId: 'dev', nodeCount: 1 }
  api.stories.list.mockResolvedValue([story, dev])
  const timeline = vi.fn(async () => ({
    storyId: dev.id, timeline: { title: story.title, range: { from: '2026-12-18', to: '2026-12-18' },
      phases: [], items: [], gaps: [], openQuestions: [] }
  }))
  Object.assign(api.stories, { timeline })
  await act(async () => root.render(<App />))
  expect(host.querySelector('#story-s1')?.textContent).toContain('AI')
  expect(host.querySelector('#story-dev-watch')?.textContent).toContain('开发工具')
  await click('时间线')
  expect(timeline).toHaveBeenCalledExactlyOnceWith({ id: dev.id })
  expect(button('关闭时间线').closest('header')?.textContent).toContain('开发工具')
  await click('停止跟踪')
  expect(api.stories.setStatus).toHaveBeenCalledExactlyOnceWith({ id: dev.id, status: 'archived' })
})

it('无默认覆盖主题时须显式选择，未覆盖来源的选择需主动确认', async () => {
  api.stories.coverage.mockResolvedValue({
    topicId: '',
    topics: [
      { id: 'ai', name: 'AI 综合', sourceCount: 2, covered: 0, total: 1 },
      { id: 'empty', name: '已停用', sourceCount: 0, covered: 0, total: 1 }
    ]
  })
  await act(async () => root.render(<App />))
  expect(api.stories.coverage).not.toHaveBeenCalled()
  await expandReport()
  await click('设置提醒')
  expect(button('开始跟踪').disabled).toBe(true)
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="跟踪主题"]')!
  expect(select.querySelector<HTMLOptionElement>('[value="empty"]')?.disabled).toBe(true)
  await act(async () => {
    select.value = 'ai'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(host.textContent).toContain('未覆盖原始来源')
  expect(button('开始跟踪').disabled).toBe(true)
  await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox][aria-label="仅跟踪其他来源"]')!.click())
  await click('开始跟踪')
  expect(api.stories.start).toHaveBeenCalledWith(expect.objectContaining({ topicId: 'ai', allowUncovered: true }))
})

it('事件反证使用事件判断，重复跟踪不重设已有提醒', async () => {
  await act(async () => root.render(
    <StoryProvider><EventPage eventKey={story.eventKey} entityId="orbit" topicId="ai" onBack={vi.fn()} /></StoryProvider>
  ))
  await click('设置提醒')
  await click('出现反证')
  await click('开始跟踪')
  expect(api.events.toStory).toHaveBeenCalledWith({ topicId: 'ai', key: story.eventKey, entityId: 'orbit', watch: { mode: 'counter' } })
  expect(host.textContent).toContain('已在跟踪')
  expect(api.stories.configure).not.toHaveBeenCalled()

  api.stories.list.mockResolvedValue([{ ...story, status: 'paused' }])
  await act(async () => updated())
  expect(host.textContent).toContain('已暂停')
  api.stories.list.mockResolvedValue([{ ...story, status: 'archived' }])
  await act(async () => updated())
  expect(host.textContent).not.toContain('已在跟踪')
  expect(button('有实质进展再告诉我').disabled).toBe(false)
})

it('没有判断时不能启用反证提醒，重复报道和空跑不会触发旧跟踪红点', async () => {
  api.decisions.list = async () => []
  api.stories.list.mockResolvedValue([story])
  await act(async () => root.render(<App />))
  expect(host.querySelector('[aria-label*="跟踪很久"]')).toBeNull()
  await expandReport()
  await click('设置提醒')
  expect(button('出现反证').disabled).toBe(true)
  expect(host.textContent).toContain('先保存判断')
})

it('通知打开对应跟踪，显示变化、判断、依据和覆盖缺口，编辑后刷新，评论沿用事件身份', async () => {
  api.stories.list.mockResolvedValue([story])
  await act(async () => root.render(<App />))
  await act(async () => open('s1'))
  expect(api.stories.list).toHaveBeenCalledOnce()
  expect(location.hash).toBe('#stories')
  for (const text of ['Orbit 正式发布', '仅开放测试', '等待自托管', '命中自托管正式版', '官方日志', '发布日志获取失败']) {
    expect(host.textContent).toContain(text)
  }
  expect(host.querySelector('main a')?.getAttribute('href')).toBe(url)
  await click('编辑提醒')
  expect(input().value).toBe('自托管正式版')
  await setCondition('')
  await click('每周汇总')
  await click('保存提醒')
  expect(api.stories.configure).toHaveBeenCalledWith({ id: 's1', watch: { mode: 'weekly' } })
  api.stories.list.mockResolvedValue([{ ...story, watch: { mode: 'weekly' } }])
  await act(async () => updated())
  expect(host.textContent).toContain('每周汇总')
  const onComment = vi.fn()
  window.addEventListener('meerkat:comment-event', onComment, { once: true })
  await click('评论')
  expect(onComment.mock.calls[0]?.[0].detail).toMatchObject({ eventKey: story.eventKey, topicId: 'ai' })
})

it('历史判断与条件变化标在对应进展上，只有展开跟踪时才读更早记录', async () => {
  location.hash = 'stories'
  const history = vi.fn().mockResolvedValue([{ ...update, batchId: 55, basisStatus: 'deleted', kind: 'counter' }])
  Object.assign(api.stories, { history })
  api.stories.list.mockResolvedValue([{ ...story, hasEarlier: true, updates: [{ ...update, basisStatus: 'changed' }] }])
  await act(async () => root.render(<App />))
  expect(host.textContent).toContain('依据已更改')
  expect(host.textContent).toContain('当时报道 · ' + update.evidence.title)
  expect(host.textContent).not.toContain('原判断已删除')
  expect(history).not.toHaveBeenCalled()
  await click('更早的进展')
  expect(history).toHaveBeenCalledExactlyOnceWith({ id: 's1' })
  expect(host.textContent).toContain('原判断已删除')
  let finish!: (value: unknown) => void
  history.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    .mockResolvedValue([{ ...update, batchId: 55, basisStatus: 'changed', kind: 'counter' }])
  await act(async () => updated())
  await act(async () => updated())
  await act(async () => finish([{ ...update, batchId: 55, basisStatus: 'deleted', kind: 'counter' }]))
  expect(host.textContent).not.toContain('原判断已删除')
  expect(host.textContent?.match(/依据已更改/g)).toHaveLength(2)
  history.mockRejectedValueOnce(new Error('读取失败'))
  await act(async () => updated())
  expect(host.textContent).toContain('读取失败，请收起后重试。')
  await click('收起进展')
  await click('更早的进展')
  expect(host.textContent).not.toContain('读取失败，请收起后重试。')
  expect(host.textContent?.match(/依据已更改/g)).toHaveLength(2)
})

it('即使没有判断，周回顾也会展示本周跟踪变化和原文', async () => {
  location.hash = 'review'
  const base = { from: '2026-12-12', through: '2026-12-18', activeDays: 0, briefCount: 1, noChangeCount: 0, decisions: [], eventNotes: [] }
  const reviewWeek = vi.fn().mockResolvedValueOnce(base)
    .mockResolvedValue({ ...base, storyUpdates: [{ ...update, storyTitle: story.title, basisStatus: 'changed' }] })
  const onUpdated = vi.spyOn(api.stories, 'onUpdated')
  Object.assign(api, { reviewWeek })
  await act(async () => root.render(<App />))
  expect(host.textContent).toContain('还没有判断记录')
  await act(async () => updated())
  expect(onUpdated).toHaveBeenCalledOnce()
  expect(reviewWeek).toHaveBeenCalledTimes(2)
  expect(host.textContent).toContain('跟踪进展')
  expect(host.textContent).toContain('依据已更改')
  expect(host.textContent).toContain('Orbit 正式发布')
  expect(host.textContent).not.toContain('还没有判断记录')
  expect(host.querySelector('main a')?.getAttribute('href')).toBe(url)
})

it('没有条目编号的简报链接不能创建跟踪', async () => {
  const brief = await api.briefLatest()
  api.briefLatest = async () => ({ ...brief, urlToIds: {} })
  await act(async () => root.render(<App />))
  expect(host.querySelector('article')?.textContent).toContain('Orbit 测试版')
  await expandReport()
  expect(host.textContent).toContain('暂时无法跟踪')
  expect(host.textContent).not.toContain('有实质进展再告诉我')
})

it('迟到的旧列表不能覆盖新的暂停状态，通知能定位暂停项，恢复和结束后侧栏同步', async () => {
  let complete!: (list: unknown[]) => void
  api.stories.list.mockReturnValueOnce(new Promise((resolve) => { complete = resolve }))
  api.stories.list.mockResolvedValue([{ ...story, status: 'paused' }])
  await act(async () => root.render(<App />))
  await act(async () => updated())
  await act(async () => complete([story]))
  await act(async () => open('s1'))
  expect(document.activeElement?.id).toBe('story-s1')
  const tab = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('aside button')].find((b) => b.textContent?.includes(label))!
  expect(tab('已暂停').getAttribute('aria-current')).toBe('page')
  api.stories.setStatus.mockImplementation(async ({ id, status }) => {
    api.stories.list.mockResolvedValue([{ ...story, status }])
    updated()
    return { id }
  })
  await click('继续')
  expect(tab('进行中').textContent).toContain('1')
  await act(async () => tab('进行中').click())
  await click('暂停')
  expect(tab('已暂停').textContent).toContain('1')
  await act(async () => tab('已暂停').click())
  await click('结束')
  expect(tab('已结束').textContent).toContain('1')
  expect(api.stories.setStatus.mock.calls.map(([input]) => input.status)).toEqual(['active', 'paused', 'archived'])
  expect(api.stories.list).toHaveBeenCalledTimes(5)
})

it('旧跟踪保留关键词和无进展提示，可显式升级提醒', async () => {
  location.hash = 'stories'
  api.stories.list.mockResolvedValue([{ ...story, watch: undefined, updates: [] }])
  await act(async () => root.render(<App />))
  expect(host.textContent).toContain('关键词提醒')
  expect(host.querySelector('[aria-label*="跟踪很久"]')).not.toBeNull()
  await click('编辑提醒')
  await click('保存提醒')
  expect(api.stories.configure).toHaveBeenCalledWith({ id: 's1', watch: { mode: 'progress' } })
})

it('原判断删除时提示反证提醒不可用，补回后只保留覆盖缺口', async () => {
  location.hash = 'stories'
  const counter = { ...story, watch: { mode: 'counter' } }
  api.stories.list.mockResolvedValue([{ ...counter, judgment: undefined }])
  await act(async () => root.render(<App />))
  expect(host.textContent).toContain('原判断已移除，请重新保存判断或调整提醒方式')
  await click('编辑提醒')
  expect(button('保存提醒').disabled).toBe(true)
  api.stories.list.mockResolvedValue([counter])
  await act(async () => updated())
  expect(button('保存提醒').disabled).toBe(false)
  expect(host.textContent).not.toContain('原判断已移除')
  expect(host.textContent).toContain('发布日志获取失败')
})

it('前台只提示本次新增进展，多项合并为一条，可关闭或定位到最新一项', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const second = { ...story, id: 's2', eventKey: 'other:key', updates: [] }
  api.stories.list.mockResolvedValue([story, second])
  await act(async () => root.render(<App />))
  const notice = () => host.querySelector('[aria-label="查看跟踪进展"]')
  expect(notice()).toBeNull()
  const firstChange = { ...story, updates: [{ ...update, batchId: update.batchId + 1, at: at + 1 }] }
  api.stories.list.mockResolvedValue([firstChange, second])
  await act(async () => { updated(); deliver([delivery(firstChange.updates[0])]) })
  expect(notice()?.textContent).toContain(update.evidence.title)
  api.stories.list.mockResolvedValue([firstChange, second])
  await act(async () => updated())
  expect(notice()?.textContent).toContain(update.evidence.title)
  await click('关闭进展提示')
  await act(async () => { updated(); deliver([delivery(firstChange.updates[0])]) })
  expect(notice()).toBeNull()
  const next = [
    { ...story, updates: [{ ...update, batchId: update.batchId + 2, at: at + 2 }] },
    { ...second, updates: [{ ...update, storyId: 's2', batchId: update.batchId + 2, at: at + 3 }] }
  ]
  api.stories.list.mockResolvedValue(next)
  const batch = next.map(row => delivery(row.updates[0]))
  await act(async () => { updated(); deliver(batch) })
  expect(notice()?.textContent).toContain('2 项跟踪有进展')
  await click('查看跟踪进展')
  expect(document.activeElement?.id).toBe('story-s2')
  expect(notice()?.textContent).toContain('1 项跟踪有进展')
  await click('查看跟踪进展')
  expect(document.activeElement?.id).toBe('story-s1')
  expect(notice()).toBeNull()
  expect(location.hash).toBe('#stories')
  expect(api.stories.list).toHaveBeenCalledTimes(5)
  await act(async () => deliver(batch))
  expect(notice()).toBeNull()
})

it('前台投递后即使切走焦点和列表仍在加载，未读进展也不会因刷新或保存判断消失', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  api.stories.list.mockResolvedValue([story])
  await act(async () => root.render(<App />))
  let resolve!: (rows: unknown[]) => void
  api.stories.list.mockReturnValueOnce(new Promise(done => { resolve = done }))
  await act(async () => updated())
  focus.mockReturnValue(false)
  await act(async () => deliver([delivery()]))
  const notice = () => host.querySelector('[aria-label="查看跟踪进展"]')?.textContent
  expect(notice()).toContain(update.evidence.title)
  await act(async () => resolve([story]))
  focus.mockReturnValue(true)
  api.stories.list.mockResolvedValue([{ ...story, judgment: '更新了判断' }])
  await act(async () => updated())
  expect(notice()).toContain(update.evidence.title)
  const next = { ...delivery(), storyId: 's2', at: at + 1, title: '另一个主题也有进展' }
  await act(async () => deliver([next]))
  expect(notice()).toContain('2 项跟踪有进展')
  expect(notice()).toContain(next.title)
  await act(async () => deliver([delivery(), next]))
  expect(notice()).toContain('2 项跟踪有进展')
  await click('关闭进展提示')
  await act(async () => updated())
  expect(notice()).toBeUndefined()
})

it('同一跟踪多轮更新只展示最新标题，查看后确认此前各轮，时间相同的新条目仍能收到', async () => {
  api.stories.list.mockResolvedValue([story])
  await act(async () => root.render(<App />))
  const first = delivery()
  const second = { ...first, batchId: first.batchId + 1, itemId: 'c', at: at + 1, title: 'Orbit 撤回发布公告' }
  const third = { ...second, batchId: second.batchId + 1, itemId: 'd', title: 'Orbit 重新发布' }
  await act(async () => {
    deliver([first])
    deliver([second])
    deliver([first])
  })
  expect(button('查看跟踪进展').textContent).toContain('1 项跟踪有进展')
  expect(button('查看跟踪进展').textContent).toContain(second.title)
  await click('查看跟踪进展')
  expect(document.activeElement?.id).toBe('story-s1')
  await act(async () => deliver([second, first]))
  expect(host.querySelector('[aria-label="查看跟踪进展"]')).toBeNull()
  await act(async () => deliver([third]))
  expect(button('查看跟踪进展').textContent).toContain(third.title)
  await click('关闭进展提示')
  await act(async () => deliver([first, second, third]))
  expect(host.querySelector('[aria-label="查看跟踪进展"]')).toBeNull()
})

it('关闭时只确认已呈现的批次，同一毫秒原址更正仍能查看，旧提示不覆盖更正', async () => {
  await act(async () => root.render(<App />))
  const earlier = delivery()
  const correction = { ...earlier, batchId: earlier.batchId + 1, title: 'Orbit 撤回发布公告' }
  await act(async () => deliver([earlier]))
  await act(async () => {
    deliver([correction])
    button('关闭进展提示').click()
  })
  await act(async () => deliver([earlier]))
  expect(button('查看跟踪进展').textContent).toContain(correction.title)
  await click('关闭进展提示')
  await act(async () => deliver([correction, earlier]))
  expect(host.querySelector('[aria-label="查看跟踪进展"]')).toBeNull()
})

it('切换偏好、恢复、归档、旧跟踪、周汇总和后台进展均不弹站内提示', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const rows = [
    story, { ...story, status: 'paused' }, story, { ...story, watch: undefined },
    { ...story, watch: { mode: 'weekly' } }, story
  ].map((s, i) => ({ ...s, id: 's' + i, updates: [] }))
  api.stories.list.mockResolvedValue(rows)
  await act(async () => root.render(<App />))
  const next = rows.map((s, i) => ({
    ...s, status: i === 2 ? 'archived' : 'active',
    watch: i === 0 ? { mode: 'condition', condition: '新条件' } : s.watch,
    updates: [{ ...update, storyId: s.id, weekly: i === 5 }]
  }))
  api.stories.list.mockResolvedValue(next)
  await act(async () => updated())
  expect(host.querySelector('[aria-label="查看跟踪进展"]')).toBeNull()
  focus.mockReturnValue(false)
  api.stories.list.mockResolvedValue([{ ...next[1], updates: [{ ...update, at: at + 1 }] }])
  await act(async () => updated())
  focus.mockReturnValue(true)
  expect(host.querySelector('[aria-label="查看跟踪进展"]')).toBeNull()
  await act(async () => updated())
  expect(host.querySelector('[aria-label="查看跟踪进展"]')).toBeNull()
})

it('从复核返回今日时从待看区开始，同页后台刷新不重置阅读位置', async () => {
  api.stories.list.mockResolvedValue([{ ...story, pendingCount: 1, pending: [{ ...update, changeKey: 'c' }] }])
  await act(async () => root.render(<App />))
  const scroll = () => host.querySelector<HTMLElement>('main > .overflow-y-auto')!
  await click('查看跟踪')
  scroll().scrollTop = 450
  await click('今日')
  expect(host.querySelector('[aria-label="本主题跟踪"]')).not.toBeNull()
  expect(scroll().scrollTop).toBe(0)
  scroll().scrollTop = 80
  await act(async () => updated())
  expect(scroll().scrollTop).toBe(80)
})
