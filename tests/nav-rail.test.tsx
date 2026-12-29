// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { LibraryNavigation, NavRail } from '../src/renderer/src/components/NavRail'

let root: Root | null = null
let host: HTMLDivElement | null = null

async function render(el: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => {
    root!.render(el)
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

describe('左侧常驻导航栏', () => {
  it('一级入口显示文字，资料库默认打开搜索', async () => {
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: { latest: async () => null, onAvailable: () => () => {}, open: vi.fn() }
    }
    const onNavigate = vi.fn()
    const el = await render(<NavRail active="today" attentionSources={0} onNavigate={onNavigate} />)
    const buttons = [...el.querySelectorAll('nav button')]
    expect(buttons.map(b => b.textContent)).toEqual(['今日', '跟踪', '周回顾', '资料库', '设置'])
    for (const button of buttons) await act(async () => (button as HTMLButtonElement).click())
    expect(onNavigate.mock.calls).toEqual([['today'], ['stories'], ['review'], ['search'], ['settings']])
  })

  it.each(['search', 'timeline', 'videos', 'entities'])('资料库的 %s 高亮所属分组，子页都可以直达', async (active) => {
    const go = vi.fn()
    const el = await render(<>
      <NavRail active={active} attentionSources={0} onNavigate={go} />
      <LibraryNavigation active={active} onNavigate={go} />
    </>)
    expect(el.querySelector('[aria-label="全局导航"] [aria-current="page"]')?.textContent).toBe('资料库')
    const links = [...el.querySelectorAll<HTMLButtonElement>('nav[aria-label="资料库"] button')]
    expect(links.map(b => b.textContent)).toEqual(['搜索', '历史简报', '视频解读', '实体'])
    for (const link of links) await act(async () => link.click())
    expect(go.mock.calls).toEqual([['search'], ['timeline'], ['videos'], ['entities']])
    expect(links.filter(b => b.hasAttribute('aria-current'))).toEqual([links[go.mock.calls.findIndex(([route]) => route === active)]])
  })

  it('当前页高亮，事实源告警带红点', async () => {
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: { latest: async () => null, onAvailable: () => () => {}, open: vi.fn() }
    }
    const go = vi.fn()
    const el = await render(<NavRail active="sources" attentionSources={3} onNavigate={go} />)
    expect(el.querySelector('button[aria-label="设置"]')?.getAttribute('aria-current')).toBe('page')
    const alert = el.querySelector<HTMLButtonElement>('[aria-label="3 个事实源需关注"]')
    expect(alert).not.toBeNull()
    await act(async () => alert!.click())
    expect(go).toHaveBeenCalledWith('sources')
  })

  it('跟踪入口显示待看条数，悬停可查进行中数量，保留很久没进展红点', async () => {
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: { latest: async () => null, onAvailable: () => () => {}, open: vi.fn() }
    }
    const onNavigate = vi.fn()
    const el = await render(
      <NavRail active="today" attentionSources={0} tracking={{ active: 2, quiet: 1, pendingCount: 4 }} onNavigate={onNavigate} />
    )
    expect(el.querySelector('[aria-label="4 条进展待看"]')?.textContent).toBe('4')
    expect(el.querySelector('button[aria-label="跟踪"]')?.getAttribute('title')).toContain('2 个进行中')
    expect(el.querySelector('[aria-label="1 个跟踪很久没有新进展"]')).not.toBeNull()
    await act(async () => (el.querySelector('button[aria-label="跟踪"]') as HTMLButtonElement).click())
    expect(onNavigate).toHaveBeenCalledWith('stories')
  })
})
