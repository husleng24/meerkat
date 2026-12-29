// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import App from '../src/renderer/src/App'
import { CompareStrip } from '../src/renderer/src/components/CompareStrip'
import { compareBriefs } from '../src/renderer/src/lib/compareBriefs'
import { parseBrief } from '../src/renderer/src/lib/parseBrief'
import { useFlags, type FlagsApi, type ItemFlagState } from '../src/renderer/src/lib/useFlags'

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  history.replaceState(null, '', '/')
  localStorage.clear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

function article(title: string, slug: string) {
  return '# 测试简报 · 2026-12-17\n\n## 产品\n\n- **' + title + '**\n  [报道](https://example.org/' + slug + ')'
}

describe('两期对账只报告清单上能够确认的变化', () => {
  it.each([
    ['相同报道', '甲公司发布飞行汽车', 'a', '甲公司发布飞行汽车', 'a', 1],
    ['修订数值', '甲公司本月销量为 3200 辆', 'a', '甲公司本月销量为 3250 辆', 'b', 1],
    ['官方辟谣', '传甲公司拟收购乙公司', 'a', '官方否认收购消息', 'a', 1],
    ['同事件换标题和链接', '甲公司发布飞行汽车', 'a', '十年研发首款样机公开亮相', 'b', 0]
  ])('%s', async (_, before, oldSlug, after, newSlug, repeats) => {
    const comparison = compareBriefs(parseBrief(article(after, newSlug)), parseBrief(article(before, oldSlug)))
    const jump = vi.fn()
    await act(async () => root.render(<CompareStrip comparison={comparison} previousDate="2026-12-16" onJump={jump} />))
    expect(host.textContent).toContain('再次提及 ' + repeats)
    expect(host.textContent).toContain('上期未列出 ' + (1 - repeats))
    expect(host.textContent).not.toMatch(/有进展|新增|今天新出现/)
    expect(host.textContent).toContain('标题')
    const current = [...host.querySelectorAll('button')].find(button => button.textContent?.includes(after))!
    await act(async () => current.click())
    expect(jump).toHaveBeenCalledWith('s0-i0')
  })
})

function desktop() {
  const flags: ItemFlagState = { isSaved: false, isRead: false, isHidden: false }
  const first = Promise.withResolvers<{ ok: boolean; error?: string }>()
  const set = vi.fn(async (_id: string, patch: Partial<ItemFlagState>) => {
    const result = set.mock.calls.length === 1 ? await first.promise : { ok: true }
    if (result.ok) Object.assign(flags, patch)
    return result
  })
  const bridge = {
    topics: {
      list: vi.fn(async () => [{
        id: 'ai', name: '测试主题', domainId: 'ai', enabled: true, sourceCount: 2,
        hasBrief: true, todayCount: 1, unreadCount: flags.isRead ? 0 : 1
      }]),
      sourceIds: async () => []
    },
    sources: { list: async () => [] },
    briefLatest: async () => ({
      topicId: 'ai', createdAt: 1, revision: 'current', date: '2026-12-17', kind: 'model', model: 'test',
      urlToIds: { 'https://example.org/main': ['main'], 'https://example.org/second': ['second'] },
      markdown: article('甲公司', 'main') + ' · [证据](https://example.org/second)'
    }),
    flags: { get: vi.fn(async () => ({ main: { ...flags } })), set }
  }
  vi.stubGlobal('meerkat', bridge)
  return { flags, first, bridge }
}

async function key(...keys: string[]) {
  await act(async () => {
    for (const key of keys) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}

async function focusFirstCard() {
  await act(async () => root.render(<App />))
  await act(async () => host.querySelector<HTMLButtonElement>('article h3 button')!.focus())
}

describe('卡片标记的最终状态', () => {
  it.each(['首次读取期间', '重试期间'])('%s标读，重新进入后恢复原收藏并合并写入', async (timing) => {
    const { bridge, flags, first } = desktop()
    flags.isSaved = true
    const initial = Promise.withResolvers<{ main: ItemFlagState }>()
    const pending = Promise.withResolvers<{ main: ItemFlagState }>()
    bridge.flags.get.mockReturnValueOnce(initial.promise).mockReturnValueOnce(pending.promise)
    const { markdown, urlToIds } = await bridge.briefLatest()
    const brief = parseBrief(markdown)
    let current: FlagsApi
    function View({ open }: { open: boolean }) {
      current = useFlags(open ? brief : null, urlToIds)
      return null
    }
    const show = (open: boolean) => act(async () => root.render(<View open={open} />))
    await show(true)
    if (timing === '首次读取期间') await act(async () => current!.markRead('main'))
    await act(async () => initial.reject(new Error('暂时无法读取')))
    expect(current!.error).toContain('未能同步')
    await show(false)
    await show(true)
    if (timing === '重试期间') await act(async () => current!.markRead('main'))
    expect(bridge.flags.get).toHaveBeenCalledTimes(2)
    expect(bridge.flags.set).not.toHaveBeenCalled()
    await act(async () => pending.resolve({ main: { ...flags } }))
    await act(async () => first.resolve({ ok: true }))
    expect(bridge.flags.set.mock.calls).toEqual([['main', { isRead: true }]])
    expect(current!.of('main')).toEqual({ ...flags, isSaved: true, isRead: true })
    expect(current!.error).toBe('')
    await show(false)
    await show(true)
    expect(bridge.flags.get).toHaveBeenCalledTimes(2)
  })

  it('标记读取失败后直接改已读，仍要恢复未改动的收藏', async () => {
    const { bridge, flags, first } = desktop()
    flags.isSaved = true
    bridge.flags.get.mockRejectedValueOnce(new Error('暂时无法读取'))
    await focusFirstCard()
    expect(host.textContent).toContain('未能同步')
    await key('m')
    await act(async () => first.resolve({ ok: true }))
    expect(bridge.flags.set.mock.calls).toEqual([['main', { isRead: true }]])
    expect(host.textContent).toContain('已读 1 / 1 · 收藏 1')
    expect(host.textContent).not.toContain('未能同步')
  })

  it('从对比条跳至第二张卡片后，键盘收藏作用于跳转目标', async () => {
    const { bridge, first } = desktop()
    const current = await bridge.briefLatest()
    bridge.briefLatest = async () => ({
      ...current,
      markdown: article('第一张', 'main') + '\n- **重复提到的第二张**\n  [证据](https://example.org/second)',
      previous: { date: '2026-12-16', markdown: article('上期标题', 'second') }
    })
    Element.prototype.scrollIntoView = vi.fn()
    await act(async () => root.render(<App />))
    const click = (text: string) => act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes(text))!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="简报详情与操作"]')!.click())
    await click('与上期对比')
    expect(host.textContent).toContain('再次提及 1')
    await click('重复提到的第二张')
    expect(document.activeElement?.id).toBe('card-s0-i1')
    await key('s')
    await act(async () => first.resolve({ ok: true }))
    expect(bridge.flags.set).toHaveBeenCalledWith('second', { isSaved: true })
  })

  it('快速收藏又取消，延迟返回后只补写一次取消操作', async () => {
    const { flags, first, bridge } = desktop()
    await focusFirstCard()
    await key('s')
    await key('s')
    await act(async () => first.resolve({ ok: true }))
    expect(bridge.flags.set.mock.calls).toEqual([['main', { isSaved: true }], ['main', { isSaved: false }]])
    expect(flags.isSaved).toBe(false)
  })

  it('读取旧标记尚未完成时点击已读，保留原收藏状态', async () => {
    const { flags, first, bridge } = desktop()
    flags.isSaved = true
    const pending = Promise.withResolvers<{ main: ItemFlagState }>()
    bridge.flags.get.mockReturnValue(pending.promise)
    await focusFirstCard()
    await key('m')
    expect(bridge.flags.set).not.toHaveBeenCalled()
    await act(async () => pending.resolve({ main: { ...flags } }))
    await act(async () => first.resolve({ ok: true }))
    expect(host.textContent).toContain('已读 1 / 1 · 收藏 1')
    expect(bridge.flags.set.mock.calls).toEqual([['main', { isRead: true }]])
  })

  it('首个保存仍在进行时取消收藏并标为已读，保存完成后主题菜单和重载都显示最后选择', async () => {
    const { flags, first, bridge } = desktop()
    await focusFirstCard()
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="切换主题"]')!
    await act(async () => trigger.click())
    expect(host.querySelector('[aria-label="1 条未读"]')).not.toBeNull()
    await act(async () => trigger.click())
    await act(async () => host.querySelector<HTMLButtonElement>('article h3 button')!.focus())
    await key('s')
    await key('s')
    await key('m')
    expect(bridge.flags.set).toHaveBeenCalledTimes(1)
    await act(async () => first.resolve({ ok: true }))
    expect(flags).toMatchObject({ isSaved: false, isRead: true })
    await act(async () => trigger.click())
    expect(host.querySelector('aside[aria-label="主题列表"]')?.textContent).toContain('测试主题')
    expect(host.querySelector('[aria-label="1 条未读"]')).toBeNull()
    await act(async () => root.render(null))
    await act(async () => root.render(<App />))
    expect(host.textContent).toContain('已读 1 / 1 · 收藏 0')
  })

  it('同一帧的连续操作以最新意图为准，中间状态不必反复写入', async () => {
    const { flags, first, bridge } = desktop()
    await focusFirstCard()
    await key('s', 'm', 's', 's')
    await act(async () => first.resolve({ ok: true }))
    expect(flags).toMatchObject({ isSaved: true, isRead: true })
    expect(bridge.flags.set).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])('写入失败时回滚并说明失败（异常 %s）', async (reject) => {
    const { first } = desktop()
    await focusFirstCard()
    await key('s')
    await act(async () => reject ? first.reject(new Error('写入失败')) : first.resolve({ ok: false, error: '写入失败' }))
    expect(host.textContent).toContain('收藏 0')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('标记')
  })

  it('旧写入失败也要继续提交用户之后选择的状态', async () => {
    const { flags, first } = desktop()
    await focusFirstCard()
    await key('s')
    await key('m')
    await act(async () => first.resolve({ ok: false, error: '写入失败' }))
    expect(flags).toMatchObject({ isSaved: true, isRead: true })
  })

  it('点开第二个证据仍标读同一张卡，不按第二个链接单独标读', async () => {
    const { first, bridge } = desktop()
    await act(async () => root.render(<App />))
    await act(async () => host.querySelector<HTMLButtonElement>('article h3 button')!.click())
    const anchor = host.querySelector<HTMLAnchorElement>('article a[href$="/second"]')!
    anchor.addEventListener('click', (event) => event.preventDefault())
    await act(async () => anchor.click())
    await act(async () => first.resolve({ ok: true }))
    expect(bridge.flags.set).toHaveBeenCalledWith('main', expect.objectContaining({ isRead: true }))
  })
})
