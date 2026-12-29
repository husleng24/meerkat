// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TopicPicker } from '../src/renderer/src/components/TopicPicker'
import type { TopicPayload } from '../src/renderer/src/lib/ipc-types'

function topic(over: Partial<TopicPayload> = {}): TopicPayload {
  return {
    id: 'a',
    name: '模型与产品',
    domainId: 'ai',
    enabled: true,
    hour: 8,
    minute: 30,
    sourceCount: 35,
    hasBrief: true,
    todayCount: 23,
    unreadCount: 0,
    ...over
  }
}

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
})

function baseProps(over: Partial<React.ComponentProps<typeof TopicPicker>> = {}): React.ComponentProps<typeof TopicPicker> {
  return {
    topics: [
      topic({ id: 'a', name: '模型与产品', todayCount: 23, unreadCount: 2 }),
      topic({ id: 'b', name: '芯片与算力', todayCount: 12 }),
      topic({ id: 'c', name: '具身智能', domainId: 'robot', todayCount: 4 })
    ],
    activeTopic: 'a',
    onPickTopic: vi.fn(),
    topicsAvailable: true,
    onCreateTopic: vi.fn().mockResolvedValue({ ok: false, error: '无法创建主题' }),
    ...over
  }
}

const topicButton = (el: HTMLElement, name: string): HTMLButtonElement =>
  [...el.querySelectorAll('aside button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement

const trigger = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('button[aria-label="切换主题"]')!

async function openPicker(picker: React.ReactElement) {
  const el = await render(picker)
  await act(async () => trigger(el).click())
  return el
}

describe('主题选择器', () => {
  it('默认仅展示当前主题，展开后可按 Escape 收起并返回焦点', async () => {
    const props = baseProps()
    const el = await render(<TopicPicker {...props} />)
    const button = trigger(el)
    expect(button.textContent).toBe('模型与产品')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(el.querySelector('aside')).toBeNull()
    await act(async () => button.click())
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.getAttribute('aria-controls')).toBe(el.querySelector('aside')?.id)
    const topic = topicButton(el, '具身智能')
    topic.focus()
    await act(async () => {
      topic.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(props.onPickTopic).not.toHaveBeenCalled()
    expect(el.querySelector('aside')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('面板外点击或焦点离开会收起，保留外部焦点', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(el.querySelector('aside')).toBeNull()
    await act(async () => trigger(el).click())
    const other = el.appendChild(document.createElement('button'))
    await act(async () => other.focus())
    expect(el.querySelector('aside')).toBeNull()
    expect(document.activeElement).toBe(other)
  })

  it('打开时阻止简报阅读快捷键，但保留全局主题切换', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    const button = topicButton(el, '芯片与算力')
    const keys: string[] = []
    function capture(event: KeyboardEvent) { keys.push(event.key) }
    document.body.addEventListener('keydown', capture)
    try {
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
      button.dispatchEvent(new KeyboardEvent('keydown', { key: '2', ctrlKey: true, bubbles: true }))
      expect(keys).toEqual(['2'])
    } finally {
      document.body.removeEventListener('keydown', capture)
    }
  })

  it('全部主题平铺显示，不再有领域标签', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    expect(el.textContent).toContain('模型与产品')
    expect(el.textContent).toContain('芯片与算力')
    expect(el.textContent).toContain('具身智能')
    expect(el.textContent).not.toContain('机器人')
  })

  it('没有领域切换器', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    expect(el.querySelector('button[aria-haspopup="listbox"]')).toBeNull()
  })

  it('点主题直接切换', async () => {
    const onPick = vi.fn()
    const el = await openPicker(<TopicPicker {...baseProps({ onPickTopic: onPick })} />)
    await act(async () => topicButton(el, '具身智能').click())
    expect(onPick).toHaveBeenCalledWith('c')
    expect(el.querySelector('aside')).toBeNull()
    expect(document.activeElement).toBe(trigger(el))
  })

  it('当前主题高亮，其余不高亮', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    expect(topicButton(el, '模型与产品').getAttribute('aria-current')).toBe('true')
    expect(topicButton(el, '芯片与算力').getAttribute('aria-current')).toBeNull()
  })

  it('同名前缀的长主题可按全名区分，切换后仅新选中项滚入选择器视区', async () => {
    const domestic = topic({ id: 'a', name: '人工智能工程化周报 · 国内', unreadCount: 2 })
    const overseas = topic({ id: 'b', name: '人工智能工程化周报 · 海外' })
    const props = baseProps({ topics: [domestic, overseas] })
    const el = await openPicker(<TopicPicker {...props} />)
    const first = topicButton(el, domestic.name)
    const second = topicButton(el, overseas.name)
    expect(first.title).toContain(domestic.name)
    expect(first.title).toContain('2 条未读')
    expect(second.title).toBe(overseas.name)
    expect(first.firstElementChild?.classList.contains('truncate')).toBe(false)
    expect(second.firstElementChild?.classList.contains('truncate')).toBe(true)

    first.scrollIntoView = vi.fn()
    second.scrollIntoView = vi.fn()
    first.focus()
    await act(async () => root!.render(<TopicPicker {...props} activeTopic="b" />))
    expect(first.firstElementChild?.classList.contains('truncate')).toBe(true)
    expect(second.firstElementChild?.classList.contains('truncate')).toBe(false)
    expect(second.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', container: 'nearest' })
    expect(trigger(el).textContent).toBe(overseas.name)
    expect(first.scrollIntoView).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(first)

    await act(async () => root!.render(
      <TopicPicker {...props} activeTopic="b" topics={[domestic, { ...overseas, unreadCount: 1 }]} />
    ))
    expect(second.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('未读点只出现在有未读的主题上', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    expect(topicButton(el, '模型与产品').querySelector('span[aria-label="2 条未读"]')).not.toBeNull()
    expect(topicButton(el, '芯片与算力').querySelector('span[aria-label]')).toBeNull()
  })

  it('没有「新建领域 / 管理领域」入口（领域管理已收进设置页）', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    expect(el.textContent).not.toContain('新建领域')
    expect(el.textContent).not.toContain('管理领域')
  })

  it('就地新建主题：回车创建并切过去', async () => {
    const created = vi.fn().mockResolvedValue({ ok: true, id: 't-new' })
    const onPick = vi.fn()
    const el = await openPicker(<TopicPicker {...baseProps({ onCreateTopic: created, onPickTopic: onPick })} />)
    const add = [...el.querySelectorAll<HTMLButtonElement>('aside button')].find((b) => b.textContent?.includes('新建主题'))!
    await act(async () => add.click())

    const input = el.querySelector('input')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(input, 'Agent 与工具')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))
    })
    expect(created).not.toHaveBeenCalled()
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })

    expect(created).toHaveBeenCalledWith(expect.objectContaining({ name: 'Agent 与工具' }))
    expect(onPick).toHaveBeenCalledWith('t-new')
    expect(el.querySelector('input')).toBeNull()
    expect(el.querySelector('aside')).toBeNull()
  })

  it('新建主题输入框失焦后复位', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    const add = [...el.querySelectorAll<HTMLButtonElement>('aside button')].find((b) => b.textContent?.includes('新建主题'))!
    await act(async () => add.click())
    const input = el.querySelector('input')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(input, '写了一半')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => input.blur())
    expect(el.querySelector('input')).toBeNull()
    expect(el.textContent).toContain('新建主题')
  })

  it('没有今日导航，也没有数据来源文案', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    const navLabels = [...el.querySelectorAll('nav button')].map((b) => b.textContent?.trim() ?? '')
    expect(navLabels.some((x) => x.startsWith('今日'))).toBe(false)
    expect(el.textContent).not.toContain('数据来源')
  })

  it('主题面板不重复展示全局导航菜单', async () => {
    const el = await openPicker(<TopicPicker {...baseProps()} />)
    expect(el.querySelector('button[aria-haspopup="menu"]')).toBeNull()
    expect(el.querySelector('[role="menuitem"]')).toBeNull()
  })
})
