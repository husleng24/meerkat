// @vitest-environment jsdom
import { it, expect, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { PromptSettings } from '../src/renderer/src/components/PromptSettings'

it('预览和历史能区分同版本草稿，保存只发送试跑编号和人工评分', async () => {
  const profile = { id: 'p', name: '行业观察', version: 2, systemMd: '发布版 {topic} · {date} {weekday}', builtin: false }
  const topic = {
    id: 'ai', name: 'R$&D{date}', promptProfileId: 'p', domainId: 'ai', enabled: true, hour: 8, minute: 30,
    sourceCount: 1, hasBrief: false, todayCount: 0, unreadCount: 0
  }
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
