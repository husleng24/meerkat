// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { StoriesPage } from '../src/renderer/src/components/StoriesPage'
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
