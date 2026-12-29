// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { StoriesPage } from '../src/renderer/src/components/StoriesPage'
import { TodayTracking, topicProgress } from '../src/renderer/src/components/PendingProgress'
import type { StoryPayload } from '../src/renderer/src/lib/ipc-types'
import { StoryProvider } from '../src/renderer/src/lib/useStories'

let root: Root | null = null
let host: HTMLDivElement | null = null

const story = (over: Partial<StoryPayload>): StoryPayload => ({
  id: 'st-1',
  title: '黄仁勋辞职',
  query: '黄仁勋辞职',
  aliases: ['黄仁勋', 'Jensen Huang'],
  topicId: 'ai',
  itemId: 'i1',
  threadId: 'ct-1',
  status: 'active',
  missCount: 0,
  createdAt: Date.now() - 86_400_000,
  updatedAt: Date.now(),
  itemCount: 3,
  nodeCount: 4,
  latest: { title: '联署要求复职，签名超 11.5 万', at: Date.now() - 7_200_000, url: 'https://example.org/report', sourceName: '官方日志' },
  latestEvent: { title: '联署要求复职，签名超 11.5 万', date: '2026-11-15' },
  lastMatchAt: Date.now() - 3_600_000,
  updates: [],
  pendingCount: 0,
  pending: [],
  hasEarlier: false,
  ...over
})

async function render(el: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => root!.render(<StoryProvider>{el}</StoryProvider>))
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  return host
}

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  vi.restoreAllMocks()
})

describe('跟踪总览', () => {
  const at = Date.UTC(2026, 11, 18, 3)
  const check = { at, verifiedAt: at, covered: 1, total: 1, basis: { ruleRevision: 1 }, outcome: 'unchanged' as const }
  const watch = { mode: 'progress' } as const
  const pending = {
    storyId: 'st-1', batchId: at - 10, at: at - 10, changeKey: 'first', reason: '已开放',
    previous: '仅测试', kind: 'progress' as const,
    evidence: { itemId: 'entry', title: '离线编辑正式发布', summary: '', url: 'https://example.org', sourceName: '公告' }
  }
  const today = (rows: StoryPayload[]) => <TodayTracking progress={topicProgress(rows, 'ai')}
    refreshing={false} onOpen={vi.fn()} onSources={vi.fn()} onManage={vi.fn()} onRefresh={vi.fn()} />

  it('只有即时跟踪全部查完且无待看进展时才提供精简摘要', () => {
    const checked = story({ id: 'checked', watch, check })
    const compact = (...rows: StoryPayload[]) => topicProgress(rows, 'ai').quietSummary
    expect(compact(checked)).toBe('暂无待看进展')
    expect(compact()).toBeUndefined()
    expect(compact(story({ watch: { mode: 'weekly' } }))).toBeUndefined()
    expect(compact(checked, story({ watch }))).toBeUndefined()
    expect(compact(checked, story({ watch, check, coverageWarning: '来源失败' }))).toBeUndefined()
    expect(compact(checked, story({ watch, check, pending: [pending], pendingCount: 1 }))).toBeUndefined()
  })

  it('首页常驻摘要分别计算完整检查、缺口和待查，不用来源数或其他主题补齐', async () => {
    const product = story({ watch, productId: 'claude-code', check: { ...check, verifiedAt: at - 500 } })
    const rows = [
      product,
      story({ id: 'missing', watch, check: { ...check, verifiedAt: at - 3600000, covered: 1, total: 3 } }),
      story({ id: 'fresh', watch, lastMatchAt: undefined }),
      story({ id: 'weekly', watch: { mode: 'weekly' }, coverageWarning: '仅周汇总' }),
      story({ id: 'outside', topicId: 'other', watch, coverageWarning: '别的主题' })
    ]
    vi.stubGlobal('meerkat', { stories: { list: async () => rows } })
    const el = await render(today(rows))
    expect(el.textContent).toContain('1 项已检查')
    expect(el.textContent).toContain('1 项检查不完整')
    expect(el.textContent).toContain('1 项尚未检查')
    expect(el.textContent).not.toMatch(/仅周汇总|别的主题|暂无待看进展/)
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="检查详情"]')!.click())
    expect(el.textContent).toContain('10:00')
    expect(el.textContent).toContain('原始来源 1/3')
    expect(el.textContent).toContain('等待首次检查')
    await act(async () => root!.render(<StoryProvider>{today([product])}</StoryProvider>))
    expect(el.textContent).toContain('1 项已检查')
    expect(el.textContent).toContain('暂无待看进展')
    await act(async () => root!.render(<StoryProvider>{today([])}</StoryProvider>))
    expect(el.textContent).toContain('暂无跟踪')
    await act(async () => root!.render(<StoryProvider>{today([rows[3]!])}</StoryProvider>))
    expect(el.textContent).toContain('每周汇总')
    expect(el.textContent).not.toContain('暂无跟踪')
  })

  it('无法核对跟踪对象时单独说明规则问题，来源缺口不会遮住提示', async () => {
    const unsupported = { ...check, verifiedAt: undefined, outcome: 'unsupported' as const }
    const rows = [story({ watch, check: unsupported })]
    vi.stubGlobal('meerkat', { stories: { list: async () => rows } })
    const el = await render(today(rows))
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="检查详情"]')!.click())
    expect(el.textContent).toContain('1 项检查不完整')
    expect(el.textContent).toContain('无法核对跟踪对象')
    expect(el.textContent).toContain('原始来源 1/1')
    expect(el.textContent).not.toContain('覆盖不全')
    const gap = story({ watch, coverageWarning: '官方来源采集异常', check: { ...unsupported, covered: 0 } })
    await act(async () => root!.render(<StoryProvider>{today([gap])}</StoryProvider>))
    expect(el.textContent).toContain('无法核对跟踪对象')
    expect(el.textContent).toContain('官方来源采集异常')
  })

  it('重复检查不遮住尚未读的首次发布，待看标题区别于跟踪原题与最新原材料', async () => {
    const rows = [story({ watch, check, title: '仍在测试', pending: [pending], pendingCount: 1, updates: [pending] })]
    vi.stubGlobal('meerkat', { stories: { list: async () => rows } })
    const el = await render(today(rows))
    expect(el.querySelector('h3')?.textContent).toContain(pending.evidence.title)
    expect(el.textContent).toContain('1 条进展待看')
    expect(el.textContent).not.toContain('暂无待看进展')
    const card = el.querySelector('[aria-label="待看进展"]')!
    expect(card.textContent).not.toContain('1 条待看')
    expect(card.querySelector('summary')?.textContent).toContain('查看依据 · 公告')
    expect([...card.querySelectorAll('button')].map(button => button.textContent?.trim())).toEqual(['稍后再看', '标为已看'])
    await act(async () => root!.render(<StoryProvider><StoriesPage onOpen={vi.fn()} /></StoryProvider>))
    expect(el.querySelector('button[title="打开完整时间线"]')?.textContent).toContain(pending.evidence.title)
    expect(el.textContent).toContain('跟踪对象 · 仍在测试')
    expect(el.textContent).toContain('最近检查')
    expect(el.textContent).not.toContain('未改变已知进展')
  })

  it('今日和跟踪标题同步显示未读发布的后续撤回，展开仍可核对原始说明', async () => {
    const title = 'Claude Code v2.0.1'
    const release = { tag: 'v2.0.1', releaseId: '1', phase: 'stable' as const, title, summary: '最初的发布说明',
      observedAt: at, lastObservedAt: at, url: 'https://github.com/anthropics/claude-code/releases/tag/v2.0.1' }
    const rows = [story({ watch, check, title: 'Claude Code', productId: 'claude-code', pendingCount: 1,
      pending: [{ ...pending, releaseChange: 'withdrawn',
        evidence: { ...pending.evidence, release, title, summary: release.summary, url: release.url } }] })]
    vi.stubGlobal('meerkat', { stories: { list: async () => rows } })
    const el = await render(today(rows))
    const headline = title + ' 正式发布 · 后已撤回'
    expect(el.querySelector('h3')?.textContent).toBe(headline)
    await act(async () => root!.render(<StoryProvider><StoriesPage onOpen={vi.fn()} /></StoryProvider>))
    expect(el.querySelector('button[title="查看发布历史"]')?.textContent).toContain(headline)
    const detail = el.querySelector('[aria-label="待看进展"]')!
    expect(detail.textContent).toContain('后已撤回')
    expect(detail.textContent).toContain(release.summary)
  })

  it('读取失败时可重试，不能当作空列表或无待看', async () => {
    const list = vi.fn().mockRejectedValueOnce(new Error('不可用')).mockResolvedValue([])
    vi.stubGlobal('meerkat', { stories: { list } })
    const el = await render(today([]))
    expect(el.textContent).toContain('暂时无法确认')
    expect(el.textContent).not.toMatch(/暂无跟踪|暂无待看/)
    await act(async () => el.querySelector('button')!.click())
    expect(el.textContent).toContain('暂无跟踪')
  })
  it('区分最近采集与上次有效检查，保留覆盖范围与静默原因', async () => {
    const at = Date.UTC(2026, 11, 18, 3)
    const check = { at, verifiedAt: at - 3_600_000, covered: 1, total: 2, basis: { ruleRevision: 1 } }
    const watch = { mode: 'progress' } as const
    const rows = [
      story({ watch, check: { ...check, outcome: 'unverified' }, coverageWarning: '开发日志未参与本轮采集' }),
      story({ id: 'b', watch, check: { ...check, covered: 2, outcome: 'belowThreshold', verifiedAt: at } }),
      story({ id: 'c', watch }),
      story({ id: 'd', watch, lastMatchAt: undefined })
    ]
    vi.stubGlobal('meerkat', { stories: { list: async () => rows } })
    try {
      const el = await render(<StoriesPage onOpen={vi.fn()} />)
      const [gap, full, old, fresh] = [...el.querySelectorAll('li')].map((li) => li.textContent!)
      expect(gap).toContain('11:00')
      expect(gap).toContain('原始来源 1/2')
      expect(gap).toContain('上次有效检查')
      expect(gap).toContain('10:00')
      expect(gap).toContain('暂时无法确认是否有进展')
      expect(gap).toContain('开发日志未参与')
      expect(full).toContain('尚未达到提醒条件')
      expect(full).toContain('最近材料')
      expect(el.querySelector('#story-b a')?.getAttribute('href')).toBe('https://example.org/report')
      expect(full).not.toContain('上次有效检查')
      expect(old).toContain('等待按当前设置检查')
      expect(old).toContain('无法回溯')
      expect(fresh).toContain('等待首次检查')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('列出跟踪中的事件和素材数', async () => {
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      stories: {
        list: async () => [story({ missCount: 3 })],
        setStatus: vi.fn(),
        timeline: vi.fn(async () => null),
        onReview: () => () => {}
      }
    }
    const el = await render(<StoriesPage onOpen={vi.fn()} />)
    expect(el.textContent).toContain('黄仁勋辞职')
    expect(el.textContent).toContain('联署要求复职')
    expect(el.textContent).toContain('4 个节点')
    expect(el.textContent).toContain('3 篇报道')
    expect(el.textContent).toContain('连续 3 次无新进展')
  })

  it('暂停、继续、放弃都会调用状态接口', async () => {
    const setStatus = vi.fn(async () => null)
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      stories: {
        list: async () => [story({}), story({ id: 'st-2', title: '旧事件', status: 'archived' })],
        setStatus,
        timeline: vi.fn(async () => null),
        onReview: () => () => {}
      }
    }
    const el = await render(<StoriesPage onOpen={vi.fn()} />)
    const click = async (label: string): Promise<void> => {
      const btn = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
      await act(async () => (btn as HTMLButtonElement).click())
    }
    await click('暂停')
    expect(setStatus).toHaveBeenCalledWith({ id: 'st-1', status: 'paused' })
    await click('放弃')
    expect(setStatus).toHaveBeenCalledWith({ id: 'st-1', status: 'archived' })
  })

  it('点标题直接打开完整时间线', async () => {
    const timeline = {
      title: '黄仁勋辞职与复职请愿',
      range: { from: '2026-11-12', to: '2026-11-15' },
      phases: [],
      gaps: [],
      openQuestions: [],
      mode: 'agent'
    }
    const timelineApi = vi.fn(async () => ({ timeline, storyId: 'st-1', tracking: true }))
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      stories: {
        list: async () => [story({})],
        setStatus: vi.fn(),
        timeline: timelineApi,
        onReview: () => () => {}
      }
    }
    const el = await render(<StoriesPage onOpen={vi.fn()} />)
    const heard = vi.fn()
    window.addEventListener('meerkat:open-timeline', heard as EventListener, { once: true })
    const btn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('黄仁勋辞职'))!
    await act(async () => btn.click())
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(timelineApi).toHaveBeenCalledWith({ id: 'st-1' })
    expect(heard).toHaveBeenCalled()
    expect((heard.mock.calls[0]![0] as CustomEvent).detail.storyId).toBe('st-1')
  })

  it('点「评论」打开评论串', async () => {
    const onOpen = vi.fn()
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      stories: {
        list: async () => [story({})],
        setStatus: vi.fn(),
        timeline: vi.fn(async () => null),
        onReview: () => () => {}
      }
    }
    const el = await render(<StoriesPage onOpen={onOpen} />)
    const comment = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === '评论')
    await act(async () => (comment as HTMLButtonElement).click())
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'st-1' }))
  })
})
