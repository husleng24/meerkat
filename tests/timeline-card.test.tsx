// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TimelineCard } from '../src/renderer/src/components/TimelineCard'
import { TimelineOverlay } from '../src/renderer/src/components/TimelineOverlay'
import { StoryProvider } from '../src/renderer/src/lib/useStories'
import type { EventTimeline } from '../src/app/event-timeline'

let root: Root | null = null
let host: HTMLDivElement | null = null

const timeline: EventTimeline = {
  title: '黄仁勋辞职与复职请愿',
  range: { from: '2026-11-12', to: '2026-11-15' },
  summary: '11月12日辞职；11月13日同意作证；11月15日联署要求复职，签名超 11.5 万。',
  mode: 'agent',
  gaps: ['11-10 之后有 1 天没有新进展'],
  openQuestions: ['英伟达是否回应请愿？', '继任者是谁？', '调查结论是什么？'],
  items: [
    { id: 'i1', title: 'a', url: 'https://a.com/1', sourceName: 'The Verge', date: '2026-11-12', summary: '' },
    { id: 'i2', title: 'b', url: 'https://b.com/1', sourceName: 'Reuters', date: '2026-11-13', summary: '' },
    { id: 'i3', title: 'c', url: 'https://c.com/1', sourceName: 'TechCrunch', date: '2026-11-15', summary: '' }
  ],
  phases: [
    {
      date: '2026-11-12',
      headline: '辞任 CEO，CFO 临时接任',
      detail: '多家媒体确认辞职与临时继任安排。',
      status: 'reported',
      confidence: 'multi-source',
      sourceItemIds: ['i1']
    },
    {
      date: '2026-11-13',
      headline: '同意赴国会作证',
      detail: '具体日期尚未公布。',
      status: 'reported',
      confidence: 'single-source',
      sourceItemIds: ['i2']
    },
    {
      date: '2026-11-15',
      headline: '联署请愿要求复职',
      detail: '签名超过 11.5 万。',
      status: 'reported',
      confidence: 'single-source',
      sourceItemIds: ['i3']
    }
  ]
}

async function render(): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => root!.render(<TimelineCard timeline={timeline} />))
  return host
}

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('时间线卡', () => {
  it.each(['最新在上', '从头看'])('%s时只在当前卡片内定位，展开后也能跳到原本折叠的节点', async (order) => {
    const el = await render()
    const first = timeline.phases[0]
    const last = { ...first, date: '2026-11-16', headline: '董事会回应' }
    const four = { ...timeline, phases: [...timeline.phases, last] }
    await act(async () => root!.render(<><TimelineCard timeline={four} /><TimelineCard timeline={four} /></>))
    const [other, card] = [...el.children]
    const targets: Element[] = []
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true, value(this: Element) { targets.push(this) }
    })
    try {
      const buttons = [...card.querySelectorAll('button')]
      await act(async () => buttons.find((b) => b.textContent === order)!.click())
      const [visible, hidden] = order === '最新在上' ? [last, first] : [first, last]
      await act(async () => buttons.find((b) => b.title === visible.headline)!.click())
      expect(card.querySelectorAll('ol li')).toHaveLength(3)
      expect(targets[0]).toBe(card.querySelector('ol li'))
      await act(async () => buttons.find((b) => b.title === hidden.headline)!.click())
      expect(card.querySelectorAll('ol li')).toHaveLength(4)
      expect(other.querySelectorAll('ol li')).toHaveLength(3)
      expect(targets).toHaveLength(2)
      expect(targets[1]).toBe(card.querySelector('ol li:last-child'))
      expect(targets[1].textContent).toContain(hidden.headline)
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'scrollIntoView', original)
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })

  it('卡片和完整时间线共享订阅快照，暂停、恢复、结束都即时反映', async () => {
    let refresh: () => void = () => {}
    let status = 'paused'
    const list = vi.fn(async () => [{ id: 's', status }])
    vi.stubGlobal('meerkat', { stories: {
      list, onUpdated: (cb: () => void) => { refresh = cb },
      setStatus: async () => { status = 'archived'; refresh(); return { id: 's' } }
    } })
    const el = await render()
    await act(async () => root!.render(
      <StoryProvider>
        <TimelineCard storyId="s" timeline={timeline} />
        <TimelineCard storyId="s" timeline={timeline} />
        <TimelineOverlay />
      </StoryProvider>
    ))
    expect(list).toHaveBeenCalledOnce()
    expect(el.textContent?.match(/已暂停/g)).toHaveLength(2)
    const buttons = () => [...el.querySelectorAll('button')]
    await act(async () => buttons().find((b) => b.textContent?.includes('展开完整时间线'))!.click())
    expect(el.textContent?.match(/已暂停/g)).toHaveLength(3)
    status = 'active'
    await act(async () => refresh())
    expect(el.textContent?.match(/跟踪中/g)).toHaveLength(3)
    await act(async () => buttons().find((b) => b.textContent === '停止跟踪')!.click())
    expect(el.textContent?.match(/已停止跟踪/g)).toHaveLength(3)
    expect(list).toHaveBeenCalledTimes(3)
  })

  it('先给现在和节点/报道计数，默认最新在上', async () => {
    const el = await render()
    expect(el.textContent).toContain('现在：11月15日联署要求复职')
    expect(el.textContent).toContain('3 个节点')
    expect(el.textContent).toContain('3 篇报道')
    const dates = [...el.querySelectorAll('li')].map((li) => li.textContent?.match(/2026-11-\d\d/)?.[0])
    expect(dates[0]).toBe('2026-11-15')
    expect(dates.at(-1)).toBe('2026-11-12')
  })

  it('切到从头看后顺序反转', async () => {
    const el = await render()
    const btn = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === '从头看')!
    await act(async () => btn.click())
    const dates = [...el.querySelectorAll('li')].map((li) => li.textContent?.match(/2026-11-\d\d/)?.[0])
    expect(dates[0]).toBe('2026-11-12')
  })

  it('可以打开完整时间线页', async () => {
    const el = await render()
    const heard = vi.fn()
    window.addEventListener('meerkat:open-timeline', heard as EventListener, { once: true })
    const btn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('展开完整时间线'))!
    await act(async () => btn.click())
    expect(heard).toHaveBeenCalled()
    expect((heard.mock.calls[0]![0] as CustomEvent).detail.timeline.title).toBe('黄仁勋辞职与复职请愿')
  })

  it('缺口与待确认可见，待确认可展开', async () => {
    const el = await render()
    expect(el.textContent).toContain('没有新进展')
    expect(el.textContent).toContain('待确认 3 项')
    const toggle = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('待确认'))!
    await act(async () => toggle.click())
    expect(el.textContent).toContain('调查结论是什么？')
  })
})
