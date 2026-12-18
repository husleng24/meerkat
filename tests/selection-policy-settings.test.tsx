// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { resolveSelectionPolicy } from '../src/app/selection-policy'
import { SelectionPolicySettings } from '../src/renderer/src/components/SelectionPolicySettings'
import { useTopics } from '../src/renderer/src/lib/useTopics'

function Settings() {
  const { topics, activeId, setActiveId, reload } = useTopics()
  return (
    <>
      <button onClick={() => setActiveId('other')}>另一个主题 {topics[1]?.unreadCount}</button>
      <SelectionPolicySettings topicId={activeId} topics={topics} onTopicsChanged={reload} />
    </>
  )
}

function input(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!
  setter.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

it('后台采集刷新侧栏时保留选材草稿，保存失败可重试，切换主题使用各自策略', async () => {
  let refresh!: (topicId: string) => void
  let count = 0
  let saved = resolveSelectionPolicy({ boostKeywords: ['旧值'] })
  const snapshot = () => [
    { id: 'ai', selectionPolicy: { ...saved } },
    { id: 'other', unreadCount: count, selectionPolicy: { boostKeywords: ['其他主题'] } }
  ]
  const list = vi.fn(async () => snapshot())
  const update = vi.fn(async ({ selectionPolicy }) => {
    saved = selectionPolicy
    return { ok: true }
  }).mockResolvedValueOnce({ ok: false })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('meerkat', {
    topics: { list, update },
    onBriefUpdated: (fn: typeof refresh) => { refresh = fn }
  })
  const host = document.createElement('div')
  const root = createRoot(host)
  const boost = () => host.querySelector('textarea')!
  const click = async (name: string) => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(name))!
    await act(async () => button.click())
  }
  try {
    await act(async () => root.render(<Settings />))
    expect(boost().value).toBe('旧值')
    await act(async () => input(boost(), '开源，模型'))
    await act(async () => input(host.querySelector('input')!, '72'))
    count = 5
    await act(async () => refresh('other'))
    expect(host.textContent).toContain('另一个主题 5')
    list.mockRejectedValueOnce(new Error('刷新失败'))
    await act(async () => refresh('other'))
    expect(host.textContent).toContain('另一个主题 5')
    expect(boost().value).toBe('开源，模型')
    expect(host.querySelector('input')!.value).toBe('72')
    await click('保存策略')
    expect(host.textContent).toContain('保存失败')
    expect(boost().value).toBe('开源，模型')
    const reload = Promise.withResolvers<ReturnType<typeof snapshot>>()
    list.mockReturnValueOnce(reload.promise)
    await click('保存策略')
    expect(update).toHaveBeenLastCalledWith({
      id: 'ai', selectionPolicy: expect.objectContaining({ windowHours: 72, boostKeywords: ['开源', '模型'] })
    })
    expect(boost().value).toBe('开源\n模型')
    await act(async () => input(host.querySelector('input')!, '96'))
    await act(async () => reload.resolve(snapshot()))
    await click('保存策略')
    expect(saved).toMatchObject({ windowHours: 96, boostKeywords: ['开源', '模型'] })
    await click('恢复默认')
    await act(async () => refresh('other'))
    expect(boost().value).toBe('')
    await click('另一个主题')
    expect(boost().value).toBe('其他主题')
  } finally {
    await act(async () => root.unmount())
    localStorage.removeItem('meerkat.topic')
    vi.unstubAllGlobals()
  }
})
