// @vitest-environment jsdom
import { it, expect, vi, onTestFinished } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { PromptSettings } from '../src/renderer/src/components/PromptSettings'
import type { PromptVersionPayload } from '../src/renderer/src/lib/ipc-types'

const topic = {
  id: 'ai', name: 'R$&D{date}', promptProfileId: 'p', domainId: 'ai', enabled: true, hour: 8, minute: 30,
  sourceCount: 1, hasBrief: false, todayCount: 0, unreadCount: 0
}
const profile = { id: 'p', name: '行业观察', version: 2, systemMd: '发布版 {topic} · {date} {weekday}', builtin: false }

async function openBuiltin() {
  const builtin = { ...profile, id: 'builtin', name: '内置 · 通用', version: 0, builtin: true }
  const copy = { ...profile, version: 1, systemMd: '新风格 {topic}' }
  const save = vi.fn().mockResolvedValue({ ok: true, profile: copy })
  const update = vi.fn().mockResolvedValue({ ok: true })
  const dryRun = vi.fn().mockResolvedValue({ ok: false, error: '没有素材' })
  const list = async () => [builtin, { ...profile, id: 'other-profile' }]
  const changed = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  vi.stubGlobal('meerkat', { prompts: { list, save, dryRun, evaluations: async () => [] }, topics: { update } })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => fn())
  const host = document.createElement('div')
  const root = createRoot(host)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  })
  const render = (id: string, promptProfileId?: string) => act(async () => root.render(
    <PromptSettings topicId={id} topics={[{ ...topic, id, promptProfileId }]} onTopicsChanged={changed} />
  ))
  await render('ai')
  const editor = () => host.querySelector('textarea')!
  const edit = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor(), value)
    editor().dispatchEvent(new Event('input', { bubbles: true }))
  })
  const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent === label)!
  const click = (label: string) => act(async () => button(label).click())
  return { host, builtin, copy, editor, edit, button, click, render, save, update, changed, dryRun }
}

it('内置模板可直接编辑、预览和试跑，首次保存后继续编辑同一副本，恢复默认保留副本', async () => {
  const { host, builtin, copy, editor, edit, button, click, save, update, changed, dryRun } = await openBuiltin()
  expect(editor().readOnly).toBe(false)
  expect(button('保存').disabled).toBe(true)
  expect(button('恢复默认').disabled).toBe(true)
  await edit('  ')
  expect(button('保存').disabled).toBe(true)
  await edit(copy.systemMd)
  await click('预览变量')
  expect(editor().readOnly).toBe(true)
  expect(editor().value).toBe('新风格 R$&D{date}')
  await click('看原文')
  await click('试跑（最近素材）')
  const draft = { topicId: 'ai', profileId: 'builtin', profileVersion: 0, systemMd: copy.systemMd }
  expect(dryRun).toHaveBeenCalledWith(draft)
  expect(save).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
  await click('保存')
  expect(save).toHaveBeenCalledWith(draft)
  expect(update).not.toHaveBeenCalled()
  expect(changed).toHaveBeenCalledTimes(1)
  expect(host.querySelector('select')?.value).toBe(copy.id)
  expect(editor().value).toBe(copy.systemMd)
  await edit(profile.systemMd)
  save.mockResolvedValueOnce({ ok: true, profile })
  await click('保存为新版本')
  expect(save).toHaveBeenLastCalledWith({ topicId: 'ai', profileId: 'p', profileVersion: 1, name: profile.name, systemMd: profile.systemMd })
  await click('恢复默认')
  expect(update).toHaveBeenCalledWith({ id: 'ai', promptProfileId: null })
  expect(host.querySelector('select')?.value).toBe('builtin')
  expect(host.querySelector('option[value="p"]')?.textContent).toContain('v2')
  expect(editor().value).toBe(builtin.systemMd)
})

it('保存或解绑失败时保留编辑内容和当前绑定，内置草稿确认放弃后只在本地重置', async () => {
  const { host, builtin, editor, edit, click, save, update } = await openBuiltin()
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  await edit('待保存')
  save.mockRejectedValueOnce(new Error('offline'))
  await click('保存')
  expect(editor().value).toBe('待保存')
  expect(host.textContent).toContain('保存失败')
  await click('恢复默认')
  expect(editor().value).toBe('待保存')
  await click('恢复默认')
  expect(editor().value).toBe(builtin.systemMd)
  expect(update).not.toHaveBeenCalled()
  await edit('新风格 {topic}')
  await click('保存')
  update.mockResolvedValueOnce({ ok: false, error: '解绑失败' })
  await click('恢复默认')
  expect(host.textContent).toContain('解绑失败')
  expect(host.querySelector('select')?.value).toBe('p')
  expect(editor().value).toBe('新风格 {topic}')
})

it('保存期间禁止重复提交，切换主题后迟到的保存结果不会覆盖新主题的草稿', async () => {
  const { copy, editor, edit, click, render, save, button } = await openBuiltin()
  const pending = Promise.withResolvers<unknown>()
  save.mockReturnValueOnce(pending.promise)
  await edit(copy.systemMd)
  await click('保存')
  expect(button('保存').disabled).toBe(true)
  await click('保存')
  expect(save).toHaveBeenCalledTimes(1)
  await render('other')
  await edit('其他主题')
  await act(async () => pending.resolve({ ok: true, profile: copy }))
  expect(editor().value).toBe('其他主题')
})

it('主题列表刷新不能把内置草稿改投到另一个风格，过期保存保留正文', async () => {
  const { edit, editor, click, save, render, host } = await openBuiltin()
  await edit('正在编辑的内容')
  await render('ai', 'other-profile')
  save.mockResolvedValueOnce({ ok: false, error: '主题风格已变更' })
  await click('保存')
  expect(save).toHaveBeenCalledWith({ topicId: 'ai', profileId: 'builtin', profileVersion: 0, systemMd: '正在编辑的内容' })
  expect(host.textContent).toContain('主题风格已变更')
  expect(editor().value).toBe('正在编辑的内容')
})

it('保存成功后主题列表刷新失败时保留已确认的绑定，避免重复创建副本', async () => {
  const { copy, edit, click, changed, button, host } = await openBuiltin()
  changed.mockRejectedValueOnce(new Error('offline'))
  await edit(copy.systemMd)
  await click('保存')
  expect(host.querySelector('select')?.value).toBe(copy.id)
  expect(host.textContent).toContain('主题列表刷新失败')
  expect(host.textContent).not.toContain('保存失败')
  expect(button('保存为新版本').disabled).toBe(true)
})

it.each(['切换', '切回', '迟到失败'])('模板历史只接受当前选择发出的请求（%s）', async (scenario) => {
  const second = { ...profile, id: 'q', name: '技术动态' }
  const old = Promise.withResolvers<PromptVersionPayload[]>()
  const row = (profileId: string, version: number) => ({ profileId, version, createdAt: 1, systemMd: '旧版本' })
  const restore = vi.fn(async ({ id }: { id: string }) => ({ ok: true, profile: { ...profile, id, version: 3 } }))
  const prompts = {
    list: async () => [profile, second], evaluations: async () => [], restore,
    versions: vi.fn(async (id: string) => [row(id, 2)]).mockReturnValueOnce(old.promise)
  }
  vi.stubGlobal('meerkat', { prompts, topics: { update: async () => ({ ok: true }) } })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => fn())
  const host = document.createElement('div')
  const root = createRoot(host)
  const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent === label)
  const select = (id: string) => act(async () => {
    const input = host.querySelector('select')!
    input.value = id
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  try {
    await act(async () => root.render(<PromptSettings topicId="ai" topics={[topic]} onTopicsChanged={() => {}} />))
    await act(async () => button('历史版本')!.click())
    await select('q')
    if (scenario === '切回') await select('p')
    const current = scenario === '切回' ? 'p' : 'q'
    await act(async () => button('历史版本')!.click())
    expect(host.querySelector('li button')?.parentElement?.textContent).toContain('v2')
    await act(async () => {
      if (scenario === '迟到失败') old.reject(new Error('已失效'))
      else old.resolve([row('p', 1)])
    })
    expect(host.querySelector('li button')?.parentElement?.textContent).toContain('v2')
    expect(restore).not.toHaveBeenCalled()
    await act(async () => button('恢复')!.click())
    expect(restore.mock.calls).toEqual([[{ id: current, version: 2 }]])
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it('预览和历史能区分同版本草稿，保存只发送试跑编号和人工评分', async () => {
  const result = {
    topicId: 'ai', trialId: 'trial-1', profileId: profile.id, profileName: profile.name, profileVersion: 2,
    trial: { draft: true, fingerprint: '89abcdef0001', model: 'test-model', maxTokens: 32000, itemIds: ['a','b','c'] },
    metrics: { cited: 1, linkRate: 100, sections: 1 }, issues: [], model: 'test-model',
    markdown: '# 预览\n\n> 覆盖最近 48 小时\n\n---\n\n## 行业动态\n\n示例正文\n\n---\n\n<details>编辑说明</details>'
  }
  const evaluate = vi.fn(async () => ({ ok: true }))
  const prompts = {
    list: async () => [profile], evaluate,
    evaluations: async () => [
      { ...result, id: 'one', rating: 3, createdAt: 1 },
      { ...result, id: 'two', rating: 4, createdAt: 2, trial: { ...result.trial, fingerprint: '00002222abcd' } }
    ],
    dryRun: async () => ({ ok: true, result })
  }
  vi.stubGlobal('meerkat', { prompts })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => fn())
  const host = document.createElement('div')
  const root = createRoot(host)
  async function click(name: string) {
    const button = [...host.querySelectorAll('button')].find(b => b.textContent?.includes(name) || b.ariaLabel === name)
    expect(button, name).toBeDefined()
    await act(async () => button!.click())
  }
  try {
    await act(async () => root.render(
      <PromptSettings topicId="ai" topics={[topic]} onTopicsChanged={() => {}} />
    ))
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-01T15:59:59Z'))
    await click('预览变量')
    expect(host.querySelector('textarea')?.value).toBe('发布版 R$&D{date} · 2026-11-01 周日')
    await click('看原文')
    now.mockReturnValue(Date.parse('2026-11-01T16:00:00Z'))
    await click('预览变量')
    expect(host.querySelector('textarea')?.value).toBe('发布版 R$&D{date} · 2026-11-02 周一')
    await click('看原文')
    expect(host.querySelector('textarea')?.value).toBe(profile.systemMd)
    expect(host.textContent).toContain('89abcdef')
    expect(host.textContent).toContain('00002222')
    await click('试跑（最近素材）')
    expect(host.textContent).toContain('草稿')
    expect(host.textContent).toContain('32000')
    expect(host.textContent).toContain('示例正文')
    expect(host.textContent).not.toMatch(/---|<details>|> 覆盖最近/)
    await click('4 星')
    await click('保存评测')
    expect(evaluate).toHaveBeenCalledWith({ trialId: 'trial-1', rating: 4 })
    expect(host.textContent).toContain('评测已保存')
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
