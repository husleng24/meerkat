// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { StoriesPage } from '../src/renderer/src/components/StoriesPage'
import { StoryProvider } from '../src/renderer/src/lib/useStories'
import { TopicNames } from '../src/renderer/src/lib/useTopics'
import type { StoriesBridge, StoryPayload } from '../src/renderer/src/lib/ipc-types'
import type { ProductHistoryEntry, ProductPreview } from '../src/core/domain/product'

const topics = ['研究', '开发', '暂停'].map(name => ({
  id: name, name, domainId: 'all', enabled: name !== '暂停', hour: 9, minute: 0,
  sourceCount: 0, todayCount: 0, unreadCount: 0, hasBrief: false
}))
const at = Date.UTC(2026, 11, 20, 8)
const release: ProductHistoryEntry = {
  title: 'Claude Code 更新', tag: 'v2.1.0', label: '正式发布', url: 'https://github.com/anthropics/claude-code/releases/tag/v2.1.0',
  publishedAt: at, observedAt: at, explanation: '已在开启前发布，只保留历史。'
}
const observation = {
  releaseId: '10', tag: release.tag, phase: 'stable' as const, publishedAt: at - 86_400_000, url: release.url,
  title: release.title, summary: '发行说明'.repeat(100), observedAt: at, lastObservedAt: at
}
const preview: ProductPreview = {
  sourceName: '官方发布记录', sourceUrl: 'https://github.com/anthropics/claude-code/releases.atom', token: 'local',
  change: '将新增来源并加入开发主题', sample: release
}
const productStory: StoryPayload = {
  id: 'code', productId: 'claude-code', title: 'Claude Code', topicId: '开发',
  query: '', aliases: [], status: 'active', watch: { mode: 'progress' }, createdAt: at, updatedAt: at,
  itemCount: 0, nodeCount: 0, pendingCount: 0, pending: [], updates: [], hasEarlier: false, missCount: 0
}

let root: Root
let host: HTMLDivElement
const open = vi.fn()
const productPreview = vi.fn<StoriesBridge['productPreview']>()
const startProduct = vi.fn<StoriesBridge['startProduct']>()
const productHistory = vi.fn<StoriesBridge['productHistory']>()
const markRead = vi.fn<StoriesBridge['markRead']>()
const setStatus = vi.fn<StoriesBridge['setStatus']>()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  root = createRoot(host)
  productPreview.mockResolvedValue(preview)
  startProduct.mockResolvedValue({ ok: true, storyId: 'code', title: 'Claude Code' })
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

async function render(stories: StoryPayload[] = []) {
  vi.stubGlobal('meerkat', { stories: {
    list: async () => stories, productPreview, startProduct, productHistory, markRead, setStatus
  } })
  await act(async () => root.render(
    <TopicNames.Provider value={topics}><StoryProvider>
      <StoriesPage topics={topics} activeTopic="开发" onOpen={vi.fn()} onOpenProduct={open} />
    </StoryProvider></TopicNames.Provider>
  ))
}

function button(label: string) {
  return [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)
}

async function click(label: string) {
  expect(button(label), label).toBeDefined()
  await act(async () => button(label)!.click())
}

async function select(name: string, value: string) {
  const field = host.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!
  await act(async () => {
    field.value = value
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

it('没有文章也可只读预览本地样本，取消无写入，仅在明确确认后提交来源增补', async () => {
  await render()
  expect(productPreview).not.toHaveBeenCalled()
  await click('跟踪产品')
  expect(productPreview).toHaveBeenCalledWith({ topicId: '开发', productId: 'claude-code' })
  expect(host.textContent).toContain(preview.change)
  expect(host.textContent).toContain(release.explanation)
  expect(host.querySelector(`a[href="${release.url}"]`)).toBeTruthy()
  await select('跟踪主题', '暂停')
  expect(host.textContent).toContain('未启用定时采集')
  await click('取消')
  expect(startProduct).not.toHaveBeenCalled()
  await click('跟踪产品')
  await click('确认变更并开启')
  expect(startProduct).toHaveBeenCalledExactlyOnceWith({ topicId: '开发', productId: 'claude-code', token: 'local' })
  expect(open).toHaveBeenCalledWith('code')
  expect(host.querySelector('select')).toBeNull()
})

it('切换产品或主题后拒绝旧预览，启用失败需重新预览，重复跟踪直接打开', async () => {
  let finish!: (value: ProductPreview) => void
  const { change, sample, ...unchanged } = preview
  productPreview.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce({ ...unchanged, error: '官方来源已停用，无法开启' })
    .mockResolvedValueOnce({ ...unchanged, token: 'verified' })
    .mockResolvedValueOnce({ ...unchanged, storyId: 'existing' })
  startProduct.mockResolvedValueOnce({ ok: false, error: '来源已变化' })
  await render()
  await click('跟踪产品')
  await select('跟踪产品', 'codex-cli')
  await act(async () => finish(preview))
  expect(host.textContent).toContain('官方来源已停用，无法开启')
  expect(host.textContent).not.toContain(release.tag)
  expect(button('确认开启跟踪')).toBeUndefined()
  await select('跟踪主题', '研究')
  expect(host.textContent).toContain('暂无本地样本')
  await click('确认开启跟踪')
  expect(startProduct).toHaveBeenCalledExactlyOnceWith({ productId: 'codex-cli', topicId: '研究', token: 'verified' })
  expect(host.textContent).toContain('来源已变化')
  expect(button('确认开启跟踪')).toBeUndefined()
  await click('重新预览')
  await click('查看已有跟踪')
  expect(open).toHaveBeenCalledWith('existing')
  expect(startProduct).toHaveBeenCalledTimes(1)
})

it('确认期间禁止重复提交，已离开跟踪页时迟到的成功不抢回焦点', async () => {
  let finish!: (value: Awaited<ReturnType<StoriesBridge['startProduct']>>) => void
  startProduct.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await render()
  await click('跟踪产品')
  await click('确认变更并开启')
  expect(button('开启中…')?.disabled).toBe(true)
  expect(button('取消')?.disabled).toBe(true)
  await act(async () => root.render(<p>今日简报</p>))
  await act(async () => finish({ ok: true, storyId: 'code', title: 'Claude Code' }))
  expect(open).not.toHaveBeenCalled()
})

it('产品跟踪保留待看与缺口，只在展开时分页读取发布记录，已看操作仍定位到单条更正', async () => {
  const correction = {
    storyId: 'code', batchId: 2, changeKey: 'correct', at, kind: 'correction' as const, previous: '已发布',
    reason: '官方调整发布状态', subject: { version: 'v2.0.8' },
    evidence: { itemId: 'entry', title: '改为预发布', summary: '', url: release.url, sourceName: '官方', release: observation }
  }
  productHistory.mockResolvedValueOnce({ entries: [release], hasMore: true })
    .mockResolvedValueOnce({ entries: [{ ...release, tag: 'v2.0.1-beta', label: '预发布', explanation: '仅保留历史' }], hasMore: false })
  markRead.mockResolvedValue(true)
  setStatus.mockResolvedValue(null)
  await render([{ ...productStory, pending: [correction], pendingCount: 1, updates: [correction],
    coverageWarning: '官方来源暂时不可用' }])
  expect(productHistory).not.toHaveBeenCalled()
  expect(host.textContent).toContain('覆盖不全 · 官方来源暂时不可用')
  expect(host.textContent).toContain('更正对象 · v2.0.8')
  expect(host.textContent).toContain('更正来源 · 改为预发布')
  expect(host.textContent).not.toContain('发布于')
  expect(host.textContent).not.toMatch(/0 篇报道|0 个节点|关键词|评论|设置提醒|每周汇总/)
  await click('发布历史')
  expect(productHistory).toHaveBeenCalledWith({ id: 'code', offset: 0 })
  expect(host.textContent).toContain(release.tag)
  await click('更早版本')
  expect(productHistory).toHaveBeenLastCalledWith({ id: 'code', offset: 1 })
  expect(host.textContent).toContain('v2.0.1-beta')
  expect(host.textContent).toContain('仅保留历史')
  expect(host.querySelectorAll('a[href]').length).toBeGreaterThanOrEqual(2)
  expect(markRead).not.toHaveBeenCalled()
  await click('标为已看')
  expect(markRead).toHaveBeenCalledExactlyOnceWith({ storyId: 'code', batchId: 2, changeKey: 'correct' })
  await click('暂停')
  expect(setStatus).toHaveBeenCalledWith({ id: 'code', status: 'paused' })
})

it('历史读取失败可重试，空历史不显示虚构版本', async () => {
  productHistory.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ entries: [], hasMore: false })
  await render([productStory])
  await click('发布历史')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('无法读取发布历史')
  await click('重试')
  expect(host.textContent).toContain('暂无发布记录')
})

it('保存处置后可就近展开原待看列表，只对已展示的单条进展确认，失败只重试标记', async () => {
  const progress = {
    storyId: 'code', batchId: 17, changeKey: 'release', at, kind: 'progress' as const, previous: '',
    reason: '最近正式发布', evidence: { itemId: 'entry', title: 'Claude Code v2.1.0', summary: '',
      url: release.url, sourceName: '官方', release: observation }
  }
  const correction = { ...progress, changeKey: 'correction', kind: 'correction' as const,
    subject: { version: 'v2.0.8' }, reason: 'v2.0.8 已被官方撤回' }
  const entry = { ...observation, quote: '正式公告', truncated: false }
  const view = { id: 'code', product: 'claude-code', token: 'rev', verifiedAt: at,
    preference: { version: '', condition: 'versions', environment: '', requirement: '' },
    assessment: { state: 'none', reason: '仅合并版本' }, sources: [entry], choices: [entry], newer: [], changes: [] }
  let notify!: () => void
  const reviewProduct = vi.fn().mockResolvedValue({ ok: true })
  let pending = [progress, correction]
  vi.stubGlobal('meerkat', { stories: {
    list: async () => [{ ...productStory, pending, pendingCount: pending.length }],
    recheck: async () => view, reviewProduct, markRead, onUpdated(fn: () => void) { notify = fn }
  } })
  await act(async () => root.render(<StoryProvider><StoriesPage onOpen={vi.fn()} /></StoryProvider>))
  await click('稍后再看')
  await click('复核与记录')
  await click('继续等')
  expect(host.textContent).toContain('已记录到周回顾')
  await click('查看待看（2）')
  expect(markRead).not.toHaveBeenCalled()
  expect(host.querySelectorAll('[aria-label="待看进展"]')).toHaveLength(1)
  expect([...host.querySelectorAll('button')].filter(b => b.textContent === '标为已看')).toHaveLength(2)
  markRead.mockRejectedValueOnce(new Error('保存失败')).mockImplementationOnce(async () => {
    pending = [correction]
    notify()
    return true
  })
  await click('标为已看')
  expect(host.textContent).toContain('未能标为已看')
  await click('标为已看')
  expect(markRead).toHaveBeenLastCalledWith({ storyId: 'code', batchId: 17, changeKey: 'release' })
  expect(reviewProduct).toHaveBeenCalledTimes(1)
  expect(button('查看待看（1）')).toBeDefined()
  expect(host.textContent).toContain('v2.0.8 已被官方撤回')
})

it('正式发布时间和发现时间分开展示，正常扫描耗时不触发缺口，长说明可展开', async () => {
  const evidence = {
    itemId: 'entry', title: release.title, url: release.url, sourceName: '官方',
    summary: observation.summary, publishedAt: observation.publishedAt, release: observation
  }
  await render([{ ...productStory,
    check: { basis: { ruleRevision: 1 }, at, verifiedAt: at - 500, covered: 1, total: 1, outcome: 'progress' },
    updates: [{ storyId: 'code', batchId: 1, at, kind: 'progress', reason: '最近正式发布', previous: '', evidence }]
  }])
  expect(host.textContent).toContain('发现于 12/20')
  expect(host.textContent).toContain('发布于 2026/12/19')
  expect(host.textContent).not.toContain('上次有效检查')
  expect(host.querySelector('.line-clamp-3')?.textContent).toBe(observation.summary)
  await click('展开发布说明')
  expect(host.querySelector('.line-clamp-3')).toBeNull()
  await click('收起发布说明')
  expect(host.querySelector('.line-clamp-3')).toBeTruthy()
})

it('从今日打开直接定位复核，刷新保留草稿，撤销失效选文，复制和处置都校验依据', async () => {
  let update!: () => void
  const entry = { ...observation, quote: '正式公告', truncated: false }
  const latest = { ...entry, releaseId: '11', tag: 'v2.1.1', url: release.url.replace('2.1.0', '2.1.1') }
  const preference = { version: '2.1.0', condition: 'versions', environment: 'ENV_MARKER', requirement: 'REQ_MARKER' }
  const assessment = { state: 'none', reason: '仅合并版本' }
  const lastAction = { at, disposition: 'wait', preference, note: 'NOTE_MARKER', assessment, sources: [entry] }
  const view = { id: 'code', product: 'claude-code', token: 'old', verifiedAt: at, preference, lastAction, assessment,
    choices: [latest, entry], sources: [latest], newer: [latest], sinceAction: [latest.tag], sinceCheck: [latest.tag],
    publicText: '官方原文 · 仍需核对适用范围', changes: [] }
  const changed = { ...view, choices: [latest], token: 'new' }
  const recheck = vi.fn().mockResolvedValue(view)
  const reviewProduct = vi.fn().mockResolvedValue({ ok: false, error: '依据已变化' })
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  vi.stubGlobal('meerkat', { stories: { list: async () => [productStory], recheck, reviewProduct,
    onUpdated(fn: () => void) { update = fn } } })
  await act(async () => root.render(<TopicNames.Provider value={topics}><StoryProvider>
    <StoriesPage topics={topics} focusStory={{ id: 'code' }} onOpen={vi.fn()} />
  </StoryProvider></TopicNames.Provider>))
  expect(button('收起复核')).toBeDefined()
  const note = () => host.querySelector<HTMLInputElement>('input[placeholder="可选，写下原因或下一步"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(note(), '留下草稿')
    note().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await select('处置依据', entry.releaseId)
  const preview = [...host.querySelectorAll('details')].find(d => d.textContent?.includes('复制公开说明'))!
  await act(async () => { preview.open = true; preview.dispatchEvent(new Event('toggle')) })
  await click('复制预览文本')
  expect(writeText).toHaveBeenCalledExactlyOnceWith(view.publicText)
  recheck.mockResolvedValue(changed)
  await click('复制预览文本')
  expect(writeText).toHaveBeenCalledTimes(1)
  expect(host.textContent).toContain('依据已变化')
  await act(async () => update())
  expect(note().value).toBe('留下草稿')
  expect(button('继续等')?.disabled).toBe(true)
  expect(host.textContent).toContain('所选原文已变化')
  expect(button('已核对新依据')?.disabled).toBe(true)
  await select('处置依据', latest.releaseId)
  await click('已核对新依据')
  await click('继续等')
  expect(reviewProduct).toHaveBeenCalledExactlyOnceWith({ id: 'code', token: 'new', disposition: 'wait',
    note: '留下草稿', releaseId: latest.releaseId })
  expect(note().value).toBe('留下草稿')
  await click('查看最新预览')
  let finish!: (result: typeof changed) => void
  recheck.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await act(async () => button('复制预览文本')!.click())
  let refresh!: (result: typeof changed) => void
  recheck.mockImplementationOnce(() => new Promise(resolve => { refresh = resolve }))
  await act(async () => update())
  await act(async () => finish(changed))
  expect(writeText).toHaveBeenCalledTimes(1)
  await act(async () => refresh(changed))
  recheck.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await act(async () => button('复制预览文本')!.click())
  await act(async () => root.render(<p>已离开</p>))
  await act(async () => finish(changed))
  expect(writeText).toHaveBeenCalledTimes(1)
})
