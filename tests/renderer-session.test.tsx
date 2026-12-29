// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import App from '../src/renderer/src/App'
import type { BriefPayload, BriefTracePayload } from '../src/renderer/src/lib/ipc-types'

function makeTrace(fields: Partial<BriefTracePayload> = {}): BriefTracePayload {
  return { version: 1, cited: [], candidates: 0, droppedAsBriefed: 0, filterOverridden: false, ...fields }
}

function edition(topicId = 'a', createdAt = 1): BriefPayload {
  const id = topicId + createdAt
  const url = 'https://example.org/' + id
  return {
    topicId, createdAt, revision: id, date: '2026-12-17', kind: 'model', model: 'test', urlToIds: { [url]: [id] },
    markdown: '# 测试简报 · 2026-12-17\n\n## ① 模型与产品发布\n\n- **文章' + id + '** 这是测试正文。[报道](' + url + ')'
  }
}

function desktop() {
  const listeners = new Set<() => void>()
  const sourceListeners = new Set<() => void>()
  return {
    topics: {
      sourceIds: async () => [],
      list: async () => ['a', 'b'].map((id) => ({
        id, name: '主题' + id, domainId: 'ai', enabled: true, sourceCount: 1, hasBrief: true, todayCount: 1, unreadCount: 1
      }))
    },
    sources: {
      list: vi.fn(async () => []),
      onUpdated: (cb: () => void) => {
        sourceListeners.add(cb)
        return () => sourceListeners.delete(cb)
      }
    },
    emitSourcesUpdated: () => sourceListeners.forEach(cb => cb()),
    briefLatest: vi.fn(async (topicId?: string) => edition(topicId)),
    onBriefUpdated: (cb: () => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    emitBriefUpdated: () => listeners.forEach((cb) => cb()),
    decisions: { list: async () => [], save: vi.fn(async (decision) => ({ ok: true, decision })) },
    share: { start: async () => ({ ok: true, url: 'https://example.org/share' }), stop: vi.fn(async () => ({})) },
    claims: { semanticBind: async () => ({ ok: true, bindings: [] }) }
  }
}

let api: ReturnType<typeof desktop>
let root: Root
let host: HTMLDivElement
const scrollIntoView = HTMLElement.prototype.scrollIntoView
const scrollTo = HTMLElement.prototype.scrollTo

beforeEach(() => {
  history.replaceState(null, '', '/')
  localStorage.clear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.scrollTo = vi.fn()
  api = desktop()
  vi.stubGlobal('meerkat', api)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  HTMLElement.prototype.scrollIntoView = scrollIntoView
  HTMLElement.prototype.scrollTo = scrollTo
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function render(): Promise<void> {
  await act(async () => root.render(<App />))
}

async function click(text: string): Promise<void> {
  const button = Array.from(host.querySelectorAll('button')).find(
    (el) => el.textContent?.includes(text) || el.getAttribute('aria-label') === text
  )
  expect(button, text).toBeDefined()
  await act(async () => button!.click())
}

const editor = () => host.querySelector<HTMLTextAreaElement>('textarea[placeholder^="我的判断"]')

async function openCard(index = 0): Promise<void> {
  const heading = host.querySelectorAll<HTMLButtonElement>('article h3 button[aria-expanded]')[index]!
  if (heading.getAttribute('aria-expanded') === 'false') await act(async () => heading.click())
}

async function draft(note = '草稿甲'): Promise<void> {
  if (!editor()) await openCard()
  if (!editor()) await click('记下我的判断')
  const input = editor()!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, note)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('设置入口', () => {
  const active = () => host.querySelector('main section:not([hidden])')

  async function fill(input: HTMLInputElement, text: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  it('新增事实源切换分类后保留名称、地址和订阅主题，返回不自动提交', async () => {
    const add = vi.fn()
    Object.assign(api.sources, { add })
    await render()
    await click('设置')
    await click('管理全部事实源')
    await click('新增事实源')
    const name = () => host.querySelector<HTMLInputElement>('[placeholder="例如：我的博客"]')
    const url = () => host.querySelector<HTMLInputElement>('[placeholder="https://example.com/feed.xml"]')
    await fill(name()!, '团队日志')
    await fill(url()!, 'https://example.org/feed')
    const picked = () => name()?.closest('fieldset')?.querySelectorAll<HTMLInputElement>('input[type=checkbox]')
    expect(picked()?.length).toBeGreaterThan(1)
    await act(async () => picked()![1]!.click())
    await click('本主题订阅')
    await click('管理全部事实源')
    expect(name()?.value).toBe('团队日志')
    expect(url()?.value).toBe('https://example.org/feed')
    expect(picked()?.[1]?.checked).toBe(true)
    expect(add).not.toHaveBeenCalled()
  })

  it('管理页已打开过，从本主题订阅仍可直达新增表单', async () => {
    await render()
    await click('设置')
    await click('管理全部事实源')
    await click('本主题订阅')
    await click('新建事实源')
    expect(location.hash).toBe('#sources/add')
    expect(host.querySelector('[placeholder="例如：我的博客"]')).not.toBeNull()
  })

  it('编辑已有事实源时切换设置分类，返回仍可继续修改名称', async () => {
    const update = vi.fn()
    Object.assign(api.sources, { update, list: async () => [{
      id: 'test', name: '开发日志', kind: 'rss', url: 'https://example.org/feed',
      tier: 1, bucketHint: 'product', enabled: true, failStreak: 0
    }] })
    await render()
    await click('设置')
    await click('管理全部事实源')
    await act(async () => host.querySelector<HTMLButtonElement>('[title="点击编辑名称与地址"]')!.click())
    const name = () => [...host.querySelectorAll('input')].find(input => input.value.startsWith('开发日志'))
    await fill(name()!, '开发日志新版')
    await click('本主题订阅')
    await click('管理全部事实源')
    expect(name()?.value).toBe('开发日志新版')
    expect(update).not.toHaveBeenCalled()
  })

  it('从聚合简报直达模型与密钥，从全局导航重新进入时显示主题', async () => {
    api.briefLatest.mockResolvedValue({ ...edition(), kind: 'aggregate', model: 'none' })
    await render()
    await click('去设置接模型')
    expect(active()?.id).toBe('model-keys')
    await click('今日')
    await click('设置')
    expect(active()?.querySelector('h2')?.textContent).toBe('主题')
  })

  it('从来源管理切回主题订阅时保持设置草稿和当前主题', async () => {
    await render()
    await click('设置')
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新主题名"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '未完成')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('管理全部事实源')
    expect(location.hash).toBe('#sources')
    expect(host.textContent).toContain('新增事实源')
    expect(host.querySelector('nav[aria-label="全局导航"] [aria-current]')?.textContent).toBe('设置')
    await click('本主题订阅')
    expect(location.hash).toBe('#settings')
    expect(active()?.querySelector('h2')?.textContent).toBe('本主题的事实源')
    await click('主题与领域')
    expect(host.querySelector<HTMLInputElement>('input[aria-label="新主题名"]')?.value).toBe('未完成')
  })

  it('自定义主题跳过首跑，直达已有主题创建表单', async () => {
    const complete = vi.fn(async () => ({ ok: true }))
    const start = vi.fn()
    Object.assign(api, { onboarding: { get: async () => ({ shouldShow: true }), complete, start } })
    await render()
    await click('自定义主题')
    expect(start).not.toHaveBeenCalled()
    expect(complete).toHaveBeenCalledWith({ skipped: true })
    expect(active()?.querySelector('h2')?.textContent).toBe('主题')
    expect(document.activeElement).toBe(host.querySelector('input[aria-label="新主题名"]'))
  })

  it.each(['add', 'edit'])('来源深链 %s 仍直达全局管理的目标表单', async (action) => {
    api.sources.list = vi.fn().mockResolvedValue([{
      id: 'test', name: '开发日志', kind: 'rss', bucketHint: 'product', enabled: true, failStreak: 2
    }])
    history.replaceState(null, '', '#sources/' + action)
    await render()
    expect(host.querySelector('nav[aria-label="设置分类"] [aria-current]')?.textContent).toBe('管理全部事实源')
    if (action === 'add') expect(host.querySelector('[placeholder="例如：我的博客"]')).not.toBeNull()
    else expect(host.textContent).toContain('编辑：开发日志')
  })

  it('从外发待处理提示直达当前交付记录', async () => {
    Object.assign(api, { deliveries: { list: async () => [{
      id: '1', topicId: 'a', topicName: '主题a', date: '2026-12-17', revision: 'r1',
      state: 'pending', channel: 'email', attempt: 1, updatedAt: 1
    }] } })
    await render()
    await click('查看交付记录')
    expect(active()?.id).toBe('delivery-settings')
    expect(active()?.textContent).toContain('主题a · 2026-12-17')
  })
})

async function chooseTopic(name: string) {
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="切换主题"]')!
  if (trigger.getAttribute('aria-expanded') !== 'true') await act(async () => trigger.click())
  const option = Array.from(host.querySelectorAll<HTMLButtonElement>('aside button')).find(b => b.textContent?.includes(name))
  expect(option, name).toBeDefined()
  await act(async () => option!.click())
}

describe('主题选择', () => {
  async function createFromPicker(name: string) {
    await chooseTopic('新建主题')
    const input = host.querySelector<HTMLInputElement>('input[placeholder="主题名，回车创建"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  }

  it('主题菜单连续创建后，乱序刷新既不撤销后一次创建也不覆盖用户主动切换', async () => {
    const existing = await api.topics.list()
    const first = Promise.withResolvers<typeof existing>()
    const second = Promise.withResolvers<typeof existing>()
    const list = vi.fn().mockResolvedValueOnce(existing).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const create = vi.fn().mockResolvedValueOnce({ ok: true, id: 'one' }).mockResolvedValueOnce({ ok: true, id: 'two' })
    Object.assign(api.topics, { list, create })
    await render()
    await createFromPicker('第一项')
    expect(localStorage.getItem('meerkat.topic')).toBe('one')
    await createFromPicker('第二项')
    await act(async () => first.resolve([...existing, { ...existing[0]!, id: 'one' }]))
    expect(localStorage.getItem('meerkat.topic')).toBe('two')
    await chooseTopic('主题b')
    await act(async () => second.resolve([...existing, { ...existing[0]!, id: 'one' }, { ...existing[0]!, id: 'two' }]))
    expect(localStorage.getItem('meerkat.topic')).toBe('b')
  })

  it('主题菜单创建遇到 ID 冲突时不选中已有主题', async () => {
    const create = vi.fn().mockResolvedValue({ ok: false, error: '主题已存在' })
    Object.assign(api.topics, { create })
    await render()
    await createFromPicker('新主题')
    expect(create).toHaveBeenCalledOnce()
    expect(localStorage.getItem('meerkat.topic')).toBe('a')
    expect(host.textContent).toContain('创建失败')
  })

  it('创建响应尚未返回就切走时，不重复提交或抢回选择', async () => {
    const pending = Promise.withResolvers<{ ok: boolean; id: string }>()
    const existing = await api.topics.list()
    const list = vi.fn().mockResolvedValueOnce(existing).mockResolvedValue([...existing, { ...existing[0]!, id: 'new' }])
    const create = vi.fn().mockReturnValue(pending.promise)
    Object.assign(api.topics, { create, list })
    await render()
    await createFromPicker('新主题')
    const input = host.querySelector<HTMLInputElement>('input[placeholder="主题名，回车创建"]')!
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      input.blur()
    })
    await chooseTopic('主题b')
    await act(async () => pending.resolve({ ok: true, id: 'new' }))
    expect(create).toHaveBeenCalledOnce()
    expect(localStorage.getItem('meerkat.topic')).toBe('b')
  })

  async function createFromSettings() {
    const input = host.querySelector<HTMLInputElement>('input[placeholder^="新主题名"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '芯片')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('新建主题')
  }

  it('主题管理按需显示，选事实源会打开所选主题且可直接切回其他主题', async () => {
    history.replaceState(null, '', '#settings')
    await render()
    const active = () => host.querySelector('main section:not([hidden])')!
    expect(active().querySelector('h2')?.textContent).toBe('主题')
    const actions = () => [...active().querySelectorAll('button')].filter(b => !b.closest('details:not([open])')).map(b => b.textContent?.trim())
    expect(actions()).not.toContain('删除')
    await click('管理主题b')
    expect(actions()).toContain('编辑重点')
    expect(actions()).toContain('删除')
    const editSources = active().querySelectorAll<HTMLButtonElement>('button[title="选择这个主题要采集哪些事实源"]')
    await act(async () => editSources[1]!.click())
    expect(active().querySelector('h2')?.textContent).toBe('本主题的事实源')
    const scope = host.querySelector<HTMLSelectElement>('select[aria-label="当前主题"]')!
    expect(scope.value).toBe('b')
    await act(async () => {
      scope.value = 'a'
      scope.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(localStorage.getItem('meerkat.topic')).toBe('a')
    expect(active().querySelector('h2')?.textContent).toBe('本主题的事实源')
  })

  it('创建主题期间切换设置分类，创建完成后仍留在所选分类', async () => {
    history.replaceState(null, '', '#settings')
    const pending = Promise.withResolvers<{ ok: boolean; id: string }>()
    Object.assign(api.topics, { create: () => pending.promise })
    await render()
    await createFromSettings()
    await click('模型与密钥')
    await act(async () => pending.resolve({ ok: true, id: 'new' }))
    expect(host.querySelector('main section:not([hidden])')?.id).toBe('model-keys')
  })

  it('设置中正在创建时禁止重复提交，响应返回后尊重用户后选的主题', async () => {
    history.replaceState(null, '', '#settings')
    const pending = Promise.withResolvers<{ ok: boolean; id: string }>()
    const existing = await api.topics.list()
    const list = vi.fn().mockResolvedValueOnce(existing).mockResolvedValue([...existing, { ...existing[0]!, id: 'new' }])
    const create = vi.fn().mockReturnValue(pending.promise)
    Object.assign(api.topics, { list, create })
    await render()
    await createFromSettings()
    await click('新建主题')
    await click('主题b')
    await act(async () => pending.resolve({ ok: true, id: 'new' }))
    expect(localStorage.getItem('meerkat.topic')).toBe('b')
    expect(create).toHaveBeenCalledOnce()
  })

  it('设置中创建主题时，旧列表和迟到的刷新都不能把来源写回原主题', async () => {
    history.replaceState(null, '', '#settings')
    const existing = await api.topics.list()
    const old = Promise.withResolvers<typeof existing>()
    const updated = Promise.withResolvers<typeof existing>()
    const list = vi.fn().mockResolvedValueOnce(existing).mockReturnValueOnce(old.promise).mockReturnValueOnce(updated.promise)
    const create = vi.fn(async ({ id }: { id: string; name: string }) => ({ ok: true, id, sourceCount: 1 }))
    const sourceIds = vi.fn(async () => ['s'])
    const setSources = vi.fn(async () => ({ ok: true }))
    Object.assign(api.topics, { list, create, sourceIds, setSources })
    api.sources.list = vi.fn().mockResolvedValue([{ id: 's', name: '示例源', bucketHint: 'product', kind: 'rss', enabled: true }])
    await render()
    await act(async () => api.emitBriefUpdated())
    await createFromSettings()
    const created = create.mock.calls[0]![0]
    expect(host.querySelector('main section:not([hidden]) h2')?.textContent).toBe('本主题的事实源')
    expect(localStorage.getItem('meerkat.topic')).toBe(created.id)
    await act(async () => old.resolve(existing))
    expect(sourceIds).toHaveBeenLastCalledWith(created.id)
    await act(async () => updated.resolve([...existing, { ...existing[0]!, ...created }]))
    await click('全不选')
    expect(setSources.mock.calls).toEqual([[{ topicId: created.id, sourceIds: [] }]])
  })

  it('刷新失败保留选择，仅在最新列表确认主题已删除后回退并记住新选择', async () => {
    localStorage.setItem('meerkat.topic', 'b')
    const existing = await api.topics.list()
    api.topics.list = vi.fn().mockResolvedValueOnce(existing).mockRejectedValueOnce(new Error('暂不可用'))
      .mockResolvedValueOnce(existing.slice(0, 1))
    await render()
    await act(async () => api.emitBriefUpdated())
    expect(api.briefLatest).toHaveBeenLastCalledWith('b')
    await act(async () => api.emitBriefUpdated())
    expect(api.briefLatest).toHaveBeenLastCalledWith('a')
    expect(localStorage.getItem('meerkat.topic')).toBe('a')
  })
})

describe('简报的期次与类型', () => {
  it('报头和对话使用期次日期；同日重写刷新过期提示，重复通知不重开会话', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T16:00Z'))
    localStorage.setItem('meerkat.topic', 'a')
    localStorage.setItem('meerkat.chat.open', '1')
    let version = 1
    api.briefLatest.mockImplementation(async () => {
      const data = edition('a', version)
      return { ...data, createdAt: 1, markdown: data.markdown.replace('测试简报', '模型观察 2026-10-19（周一） 简报') }
    })
    const ensure = vi.fn(async ({ topicId, briefDate }) => ({
      id: 'thread', scope: 'brief', topicId, briefDate, model: 'test', briefStale: version > 1
    }))
    Object.assign(api, { chat: {
      models: async () => [], ensure,
      messages: async () => [{ id: 'msg', threadId: 'thread', role: 'user', content: '上一版的问题', createdAt: 1 }]
    } })
    await render()
    expect(host.querySelector('main header')?.textContent).toContain('2026年12月17日')
    expect(host.querySelector('h1')?.textContent).toBe('最新简报')
    expect(host.querySelector('h1')?.classList.contains('sr-only')).toBe(false)
    expect(ensure).toHaveBeenCalledTimes(1)
    expect(ensure).toHaveBeenCalledWith(expect.objectContaining({ topicId: 'a', briefDate: '2026-12-17' }))
    expect(host.textContent).not.toContain('历史回答可能对不上')
    version++
    await act(async () => api.emitBriefUpdated())
    expect(host.textContent).toContain('历史回答可能对不上')
    expect(host.textContent).toContain('上一版的问题')
    await act(async () => api.emitBriefUpdated())
    expect(ensure).toHaveBeenCalledTimes(2)
  })

  it.each(['incomplete', 'none', 'short', 'no-change'])('模型名为 %s 的成稿正常阅读，历史页显示模型名', async (model) => {
    const current = { ...edition(), model, kind: 'model' as const }
    api.briefLatest.mockResolvedValue(current)
    Object.assign(api, { briefList: async () => [{ ...current, summary: '历史稿' }] })
    await render()
    expect(host.querySelector('article')?.textContent).toContain('文章a1')
    expect(host.textContent).not.toContain('去设置接模型')
    await click('资料库')
    await click('历史简报')
    const row = Array.from(host.querySelectorAll('button')).find(el => el.textContent?.includes('历史稿'))
    expect(row?.textContent).toContain('当前')
    expect(row?.textContent).toContain(model)
  })

  it('上一期没有新条目，仅说明该期简报结果，仍可重新检查', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T16:00Z'))
    const previous = { ...edition(), kind: 'no-change' as const, model: 'no-change' }
    api.briefLatest.mockResolvedValue(previous)
    await render()
    expect(host.querySelector('h1')?.textContent).toContain('本期简报没有新条目')
    expect(host.textContent).not.toContain('明天再看')
    expect(host.textContent).not.toContain('检查了 1 个信息源')
    expect(Array.from(host.querySelectorAll('dd'), el => el.textContent)).toEqual(['—', '—', '—'])
    expect(host.textContent).toContain('重新检查')
  })
})

describe('简报页头', () => {
  function watchFixture(withGap = false) {
    const at = Date.parse('2026-12-17T08:00Z')
    vi.spyOn(Date, 'now').mockReturnValue(at)
    let gap = withGap
    let notify: () => void
    Object.assign(api, { stories: {
      needsReview: async () => [],
      list: async () => [{
        id: 'track', topicId: 'a', title: '编辑器正式发布', status: 'active', watch: { mode: 'progress' },
        check: { at, verifiedAt: at, covered: 1, total: 1, outcome: 'unchanged', basis: { ruleRevision: 1 } },
        pendingCount: 0, pending: [], coverageWarning: gap ? '官方记录尚未查全' : undefined
      }],
      onUpdated: (cb: () => void) => { notify = cb }
    } })
    return async (next: boolean) => act(async () => { gap = next; notify() })
  }

  it('检查详情随主题保留，简报换版和检查状态变化都保留展开与焦点', async () => {
    const changeGap = watchFixture()
    await render()
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="检查详情"]')!
    button.focus()
    await click('检查详情')
    for (const change of [
      async () => {
        api.briefLatest.mockImplementation(async (id) => edition(id, 2))
        await act(async () => api.emitBriefUpdated())
      },
      () => changeGap(true), () => changeGap(false)
    ]) {
      await change()
      expect(host.textContent).toContain('文章a2')
      expect(document.activeElement).toBe(button)
      expect(button.getAttribute('aria-expanded')).toBe('true')
    }
    await chooseTopic('主题b')
    await chooseTopic('主题a')
    expect(host.querySelector('button[aria-label="检查详情"]')?.getAttribute('aria-expanded')).toBe('false')
  })

  it.each(['model', 'incomplete', 'no-change'] as const)('有跟踪缺口时 %s 只提供一个直接可见的重新检查入口', async kind => {
    watchFixture(true)
    const runNow = vi.fn(async () => ({ ok: true }))
    Object.assign(api, { runNow })
    api.briefLatest.mockResolvedValue({ ...edition(), kind, trace: makeTrace({ kind, sourceCount: 4, failedSources: 1 }) })
    await render()
    const retries = () => [...host.querySelectorAll('main button')].filter(el =>
      !el.closest('[hidden]') && ['重新检查', '重新采集本主题', '更新'].includes(el.textContent!))
    expect(retries().map(b => b.textContent)).toEqual(['重新检查'])
    await click('检查详情')
    if (kind === 'model') await click('简报详情与操作')
    expect(retries()).toHaveLength(1)
    await click('重新检查')
    expect(runNow.mock.calls).toEqual([['a']])
  })

  it('从未成稿的主题可直接重查跟踪缺口，不能取消另一个主题的采集', async () => {
    watchFixture(true)
    Object.assign(api, { briefLatest: async () => null, runStatus: async () => ({ running: true, topicId: 'b' }) })
    await render()
    const main = host.querySelector('main')!
    expect(main.textContent).toContain('还没有简报')
    expect(main.textContent).not.toMatch(/取消|正在采集|检查中/)
    const check = [...main.querySelectorAll('button')].find(button => button.textContent === '重新检查')
    expect(check?.disabled).toBe(true)
    await chooseTopic('主题b')
    expect(main.textContent).toContain('正在采集')
    expect(main.textContent).toContain('取消')
  })

  it.each([0, 2])('同日保留旧稿时分别表达本期缺口与新采集的 %i 个失败', async failedSources => {
    vi.spyOn(Date, 'now').mockReturnValue(110)
    const latestCollection = { startedAt: 101, finishedAt: 105, sourceCount: 49, failedSources }
    const trace = makeTrace({ kind: 'model', sourceCount: 49, failedSources: 11, notice: '覆盖不全，共 49 个源，11 个信息源抓取失败' })
    const kept = { ...edition(), trace }
    api.briefLatest.mockResolvedValue(kept)
    Object.assign(api, { runNow: async () => {
      api.briefLatest.mockResolvedValue({ ...kept, latestCollection })
      api.emitSourcesUpdated()
      return { ok: true, keptExisting: true, nSources: 49, nOk: 49 - failedSources,
        retainedReason: '已保留当天已有的简报', notice: '覆盖情况汇总 · 已保留当天已有的简报' }
    } })
    await render()
    await click('重新检查')
    const main = host.querySelector('main')!
    expect(main.textContent).toContain('本期成稿时 11 个信息源抓取失败')
    expect(main.textContent).toContain(failedSources ? '最近采集 2/49 失败' : '最近采集 49/49 成功')
    expect(main.textContent).toContain('已保留当天已有的简报')
    expect(main.textContent).not.toContain('覆盖情况汇总')
    expect(main.querySelector('[role="alert"]')).toBeNull()
    expect(main.textContent?.includes('重新检查')).toBe(!!failedSources)
    await click('简报详情与操作')
    api.briefLatest.mockResolvedValue({ ...kept, latestCollection: {
      startedAt: 120, finishedAt: 122, sourceCount: 49, failedSources: 49
    } })
    await act(async () => api.emitSourcesUpdated())
    expect(main.textContent).not.toContain('已保留当天已有的简报')
    expect(main.textContent).toContain('最近采集 49/49 失败')
    expect(main.textContent).toContain('手机阅读')
  })

  function shortBrief(fields: Partial<BriefTracePayload> = {}): BriefPayload {
    const url = 'https://example.org/a1'
    const cited = [{ itemId: 'a1', title: '社区新闻', url, urls: [url], sourceName: 'ROS Discourse', tier: 3, score: 1, alsoIn: [] }]
    return {
      ...edition(), kind: 'short', model: 'short',
      markdown: '# 简报\n\n> 覆盖最近 48 小时 · 简讯 · 新增 1 条\n\n## 社区热议\n\n- **社区新闻** 今天发布了新的公告。\n  [ROS Discourse](' + url + ')',
      trace: makeTrace({ kind: 'short', candidates: 1, cited, sourceCount: 1, failedSources: 0, notice: '简讯 · 新增 1 条', ...fields })
    }
  }

  it('当日仅显示一次主题和日期，时段可在简报详情中核对', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T08:00Z'))
    api.briefLatest.mockResolvedValue(shortBrief())
    await render()
    const header = host.querySelector('main header')!
    const time = header.querySelector('time')
    expect(time?.dateTime).toBe('2026-12-17')
    expect(time?.title).toContain('2026年12月17日')
    expect(time?.querySelector('.sr-only')?.textContent).toBe('2026年')
    expect(header.querySelectorAll('time')).toHaveLength(1)
    await click('简报详情与操作')
    expect(host.querySelector('[aria-label="切换主题"]')?.textContent).toBe('主题a')
    expect(header.textContent).not.toContain('主题a')
    expect(header.textContent?.match(/近 48 小时/g)).toHaveLength(1)
  })

  it('直接打开证据缺口只展示来源，关闭时回到原有按钮', async () => {
    api.briefLatest.mockResolvedValue(shortBrief())
    await render()
    const risk = host.querySelector<HTMLButtonElement>('button[aria-label="仅来自 ROS Discourse，来源与引用"]')!
    const more = host.querySelector('button[aria-label="简报详情与操作"]')!
    await click('仅来自 ROS Discourse')
    expect(host.textContent).toContain('每句引用明细')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(host.textContent).not.toContain('手机阅读')
    await click('仅来自 ROS Discourse')
    expect(host.textContent).not.toMatch(/每句引用明细|手机阅读/)
    await click('仅来自 ROS Discourse')
    const semantic = [...host.querySelectorAll('button')].find(el => el.textContent === '语义核对（模型）')!
    await act(async () => {
      semantic.focus()
      semantic.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.activeElement).toBe(risk)
    expect(host.textContent).not.toMatch(/每句引用明细|手机阅读/)
  })

  it('调整窗口宽度时已展开的来源与引用保持打开', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T08:00Z'))
    api.briefLatest.mockResolvedValue(shortBrief())
    await render()
    const source = host.querySelector('button[aria-label="仅来自 ROS Discourse，来源与引用"]')!
    await click('仅来自 ROS Discourse')
    window.dispatchEvent(new Event('resize'))
    expect(source.getAttribute('aria-expanded')).toBe('true')
    expect(host.textContent).toContain('每句引用明细')
  })

  it('常规统计按需展开，采集缺口常驻且只有一个更新入口', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T08:00Z'))
    const runNow = vi.fn(async () => ({ ok: true }))
    Object.assign(api, { runNow })
    const brief = shortBrief()
    const first = brief.trace!.cited[0]!
    const second = { ...first, itemId: 'other', sourceName: '开发日志', url: 'https://example.org/b', urls: [] }
    api.briefLatest.mockResolvedValue({
      ...brief, kind: 'model', model: 'test',
      markdown: brief.markdown.replace('简讯 · 新增 1 条', '38 个信息源 · 精选 2 条') +
        '\n\n- **第二条** 更新详情。[开发日志](' + second.url + ')',
      trace: makeTrace({ kind: 'model', cited: [first, second], candidates: 2, sourceCount: 49, failedSources: 11,
        notice: '覆盖不全，共 49 个源，11 个信息源抓取失败' })
    })
    await render()
    const header = host.querySelector('main header')!
    const more = header.querySelector<HTMLButtonElement>('button[aria-label="简报详情与操作"]')!
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(header.textContent).toContain('11 个信息源抓取失败')
    expect(header.textContent).not.toMatch(/精选|近 48 小时|来源与引用|手机阅读/)
    expect(header.textContent?.match(/重新检查/g)).toHaveLength(1)
    await click('简报详情与操作')
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(header.textContent).toContain('精选 2 条')
    expect(header.textContent?.match(/重新检查/g)).toHaveLength(1)
    expect(header.textContent).not.toMatch(/模型整理|38 个信息源|引用 2 个来源/)
    expect(header.querySelector('[role="status"]')?.textContent).toContain('49 个信息源中有 11 个抓取失败')
    expect([...header.querySelectorAll('button')].map(b => b.textContent)).not.toContain('更新')
    await click('来源与引用')
    expect(header.textContent).toContain('模型整理')
    expect(header.textContent).toContain('38 个信息源')
    expect(header.textContent).toContain('引用 2 个来源')
    expect(runNow).not.toHaveBeenCalled()
    await click('重新检查')
    expect(runNow.mock.calls).toEqual([['a']])
    const source = header.querySelector<HTMLButtonElement>('button[aria-label="来源与引用"]')!
    await act(async () => {
      source.focus()
      source.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(source.getAttribute('aria-expanded')).toBe('false')
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(source)
    await act(async () => {
      source.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(more)
    expect(header.textContent).not.toContain('每句引用明细')
    expect(header.textContent).toContain('11 个信息源抓取失败')
  })

  it('本地预览的拒稿原因和未发送状态不能被缺口摘要覆盖', async () => {
    const notice = '覆盖不全，共 3 个源，2 个信息源抓取失败 · 引用校验未通过，仅供本地预览，未发送。'
    api.briefLatest.mockResolvedValue({ ...shortBrief({ kind: 'preview', sourceCount: 3, failedSources: 2, notice }), kind: 'preview' })
    await render()
    expect(host.querySelector('main header')?.textContent).toContain('本地预览')
    expect(host.textContent).toContain(notice)
  })

  it('来源提示与日期、时段和新增条数合并，引用与对比互斥且展开不触发模型', async () => {
    const semantic = vi.spyOn(api.claims, 'semanticBind')
    api.briefLatest.mockResolvedValue({
      ...shortBrief(), previous: { date: '2026-12-16', markdown: edition('b').markdown }
    })
    await render()
    const header = host.querySelector('main header')!
    expect(header.textContent).toContain('2026年12月17日')
    await click('简报详情与操作')
    expect(header.textContent).toContain('近 48 小时')
    expect(header.textContent).toContain('简讯新增 1 条')
    expect(host.textContent).not.toContain('简讯 · 新增')
    const source = [...header.querySelectorAll('button')].find(b => b.textContent?.includes('仅来自 ROS Discourse'))!
    const compare = [...header.querySelectorAll('button')].find(b => b.textContent === '与上期对比')!
    expect(source.getAttribute('aria-expanded')).toBe('false')
    expect(compare.getAttribute('aria-expanded')).toBe('false')
    expect(host.textContent).not.toMatch(/上期未列出|每句引用明细/)
    await act(async () => source.click())
    expect(source.getAttribute('aria-expanded')).toBe('true')
    expect(host.textContent).toContain('引用覆盖 100% · 1/1 句')
    expect(host.textContent).toContain('每句引用明细')
    expect(semantic).not.toHaveBeenCalled()
    await click('语义核对（模型）')
    expect(semantic).toHaveBeenCalledOnce()
    await act(async () => compare.click())
    expect(source.getAttribute('aria-expanded')).toBe('false')
    expect(compare.getAttribute('aria-expanded')).toBe('true')
    expect(host.textContent).not.toContain('每句引用明细')
    expect(host.textContent).toContain('上期未列出 1')
    await act(async () => source.click())
    expect(compare.getAttribute('aria-expanded')).toBe('false')
    expect(host.textContent).toContain('已核对')
    await act(async () => source.click())
    expect(source.getAttribute('aria-expanded')).toBe('false')
  })

  it('同一卡片的多个链接和共同来源都参与页头统计，不把阅读主条目当作唯一来源', async () => {
    const main = shortBrief().trace!.cited[0]!
    const other = { ...main, itemId: 'b1', url: 'https://example.org/b1', urls: [], sourceName: '开发者周刊', alsoIn: ['机器人学会'] }
    const brief = shortBrief({ cited: [main, other] })
    api.briefLatest.mockResolvedValue({
      ...brief,
      markdown: brief.markdown + ' · [开发者周刊](' + other.url + ')',
      urlToIds: { [main.url]: [main.itemId], [other.url]: [other.itemId] }
    })
    await render()
    const header = host.querySelector('main header')!
    expect(header.textContent).not.toContain('仅来自')
    expect(header.textContent).toContain('引用 3 个来源')
    await click('引用 3 个来源')
    expect(header.textContent).toContain('引用 3 个来源 · ROS Discourse 100%')
  })

  it('证据缺口直达来源，精选条数只在简报详情展示', async () => {
    const { markdown, trace, ...brief } = shortBrief()
    api.briefLatest.mockResolvedValue({
      ...brief, kind: 'model', model: 'test',
      markdown: markdown.replace('简讯 · 新增 1 条', '46 个信息源 · 精选 3 条') +
        '\n\n- **第二条** 这条没有留存来源。\n\n- **第三条** 这条也没有留存来源。',
      trace: makeTrace({ cited: trace!.cited, candidates: 3, sourceCount: 46 })
    })
    await render()
    const header = host.querySelector('main header')!
    expect(header.textContent).not.toContain('46 个信息源')
    expect(header.querySelector('button[aria-label="2 条缺少来源证据，来源与引用"]')?.textContent).toBe('2 条缺少来源证据')
    await click('2 条缺少来源证据')
    expect(header.textContent).toContain('46 个信息源')
    expect(header.textContent).not.toContain('精选 3 条')
    await click('简报详情与操作')
    expect(header.textContent).toContain('精选 3 条')
  })

  it('简讯部分抓取失败时保留独立提醒与重试入口，条数只显示一次', async () => {
    api.briefLatest.mockResolvedValue(shortBrief({
      sourceCount: 3, failedSources: 2, notice: '覆盖不全，共 3 个源，2 个信息源抓取失败 · 简讯 · 新增 1 条'
    }))
    await render()
    expect(host.querySelector('main header')?.textContent).toContain('简讯新增 1 条')
    expect(host.textContent?.match(/新增 1 条/g)).toHaveLength(1)
    expect(host.textContent).toContain('2 个信息源抓取失败')
    await click('简报详情与操作')
    const warning = [...host.querySelectorAll('[role="status"]')].find(el => el.textContent?.includes('覆盖不全'))
    expect(warning?.textContent).toContain('2 个抓取失败')
    expect(host.querySelector('main header')?.textContent?.match(/重新检查/g)).toHaveLength(1)
    expect(host.textContent).not.toContain('与上期对比')
  })

  it('重新成稿不声称新增，缺失证据不能推断成单一来源，空上期不提供对比', async () => {
    const notice = '复用 1 个来源的 2 条本地素材，未重新抓取，当前覆盖情况未知'
    const brief = shortBrief({ candidates: 2, sourceCount: undefined, reusedSources: 1, notice })
    api.briefLatest.mockResolvedValue({
      ...brief, markdown: brief.markdown.replace('覆盖最近 48 小时 · 简讯 · 新增 1 条', '回看最近 48 小时 · 简讯') +
        '\n\n- **另一条消息** 这条消息未留存证据。',
      previous: { date: '2026-12-16', markdown: '# 昨天没有简报条目' }
    })
    await render()
    expect(host.textContent).toContain(notice)
    expect(host.querySelector('main header')?.textContent).toContain('1 条缺少来源证据')
    expect(host.textContent).not.toMatch(/新增|仅来自|与上期对比/)
  })
})

describe('简报的阅读状态', () => {
  it('历史稿经周回顾回到今日显示最新一期，搜索快捷键定位资料库', async () => {
    const date = '2026-12-16'
    Object.assign(api, {
      briefByDate: async () => ({ ...edition('a', 2), date }),
      briefList: async () => [{ date, createdAt: 1, kind: 'model', model: 'test', summary: '过往简报' }]
    })
    history.replaceState(null, '', '#timeline')
    await render()
    await click(date)
    expect(host.textContent).toContain('正在回看 ' + date)
    await click('周回顾')
    await click('今日')
    expect(host.textContent).not.toContain('正在回看')
    expect(host.textContent).toContain('文章a1')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, key: 'k' })) })
    expect(location.hash).toBe('#search')
    expect(document.activeElement).toBe(host.querySelector('input[placeholder^="搜索"]'))
    expect(host.querySelector('nav[aria-label="全局导航"] [aria-current]')?.textContent).toBe('资料库')
  })

  it('搜索深链保留关键词，已在搜索页时快捷键把焦点移回输入框', async () => {
    history.replaceState(null, '', '#search/' + encodeURIComponent('产品 更新'))
    await render()
    const field = host.querySelector<HTMLInputElement>('input[placeholder^="搜索"]')!
    expect(field.value).toBe('产品 更新')
    field.blur()
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { metaKey: true, key: 'k' })) })
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('产品 更新')
  })

  it('历史证据仍能查看和打开原文，失效条目不提供收藏、隐藏、评论或判断入口', async () => {
    const url = 'https://example.org/a1'
    const cited = [{ itemId: 'a1', title: '文章a1', url, urls: [url], sourceName: '旧来源', tier: 1, score: 1, alsoIn: [] }]
    api.briefLatest.mockResolvedValue({ ...edition(), urlToIds: {}, trace: makeTrace({ cited, candidates: 1 }) })
    await render()
    const card = host.querySelector('article')!
    expect(card.textContent).toContain('旧来源')
    await openCard()
    expect(card.querySelector('a')?.href).toBe(url)
    expect([...card.querySelectorAll('button')]).toEqual([card.querySelector('h3 button[aria-expanded="true"]')])
    expect(host.textContent).not.toContain('已读 0 / 1')
  })

  it.each(['short', 'test', 'incomplete', 'no-change', 'missing'])('回看 %s 历史稿不提供当日采集入口，回到最新仍能重新检查', async (model) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T01:00Z'))
    const date = '2026-12-16'
    const trace = makeTrace({ failedSources: 1, notice: '抓取不完整' })
    const current = { ...edition(), trace }
    const kind = model === 'test' || model === 'missing' ? 'model' : model
    const noChange = kind === 'no-change'
    const historical = {
      ...current, date, model, kind, trace: noChange ? makeTrace({ noChange }) : trace,
      markdown: noChange ? '' : current.markdown
    }
    api.briefLatest.mockResolvedValue(current)
    const runNow = vi.fn(async () => ({ ok: true }))
    Object.assign(api, {
      briefByDate: async () => model === 'missing' ? null : historical,
      briefList: async () => [{ date, createdAt: 1, model, kind, linkCheck: '', chars: 40, summary: '旧简报' }],
      runNow
    })
    history.replaceState(null, '', '#timeline')
    await render()
    if (noChange) expect(host.textContent).toContain('无新条目')
    await click(date)
    expect(host.textContent).toContain('正在回看 ' + date)
    expect(host.querySelector('h1')?.textContent).toBe('历史简报')
    expect(host.querySelector('h1')?.classList.contains('sr-only')).toBe(false)
    if (model === 'missing') {
      expect(host.textContent).toContain(date + ' 没有简报')
    } else if (noChange || model === 'incomplete') {
      expect(host.textContent).not.toMatch(/今天没有|明天再看|请检查来源后重试/)
      expect(host.textContent).toContain(noChange ? '本期简报没有新条目' : '覆盖不全')
    } else {
      expect(host.querySelector('main header')?.textContent).toContain('2026年12月16日')
      expect(host.textContent).toContain('抓取不完整')
    }
    if (host.querySelector('[aria-label="简报详情与操作"]')) await click('简报详情与操作')
    const buttons = Array.from(host.querySelectorAll('button'), (b) => b.textContent)
    expect(buttons).not.toContain('重新检查')
    expect(buttons).not.toContain('更新')
    expect(buttons).not.toContain('立即采集')
    await click('回到最新')
    expect(host.querySelector('h1')?.textContent).toBe('今日简报')
    expect(host.querySelector('main header h1')?.classList.contains('sr-only')).toBe(true)
    await click('简报详情与操作')
    expect(host.querySelector('[aria-label="切换主题"]')?.textContent).toBe('主题a')
    await click('重新检查')
    expect(runNow.mock.calls).toEqual([['a']])
  })

  it('同一条目在两张卡片间共享一个编辑器，旧卡片不能写回过期草稿', async () => {
    const first = edition()
    api.briefLatest.mockResolvedValue({
      ...first, markdown: first.markdown + '\n\n- **同一报道的补充** 第二段内容。[报道](https://example.org/a1)'
    })
    await render()
    const cards = host.querySelectorAll('article')
    expect(cards).toHaveLength(2)
    await draft('第一张输入')
    expect(cards[0]!.querySelector('textarea')?.value).toBe('第一张输入')
    const staleSave = [...cards[0]!.querySelectorAll('button')].find(b => b.textContent === '保存判断')!
    await openCard(1)
    const resume = [...cards[1]!.querySelectorAll('button')].find(b => b.textContent?.includes('继续编辑'))
    expect(resume).toBeDefined()
    await act(async () => resume!.click())
    expect(cards[0]!.querySelector('textarea')).toBeNull()
    expect(cards[1]!.querySelector('textarea')?.value).toBe('第一张输入')
    await draft('第二张更新')
    await click('保存判断')
    await act(async () => staleSave.click())
    expect(api.decisions.save.mock.calls).toEqual([[{ itemId: 'a1', note: '第二张更新' }]])
    expect(editor()).toBeNull()
    for (const card of cards) expect(card.textContent).toContain('第二张更新')
  })

  it('收起判断后仍能辨别未保存、保存中与失败，展开重试成功后清除提示', async () => {
    const pending = Promise.withResolvers<void>()
    api.decisions.save.mockImplementationOnce(async () => {
      await pending.promise
      throw new Error('写入失败')
    })
    await render()
    await draft('需要重测')
    const heading = host.querySelector<HTMLButtonElement>('article h3 button')!
    const collapse = () => act(async () => heading.click())
    await collapse()
    expect(heading.textContent).toContain('判断未保存')
    await openCard()
    await click('保存判断')
    await collapse()
    expect(heading.textContent).toContain('判断保存中')
    await act(async () => pending.resolve())
    expect(heading.getAttribute('aria-expanded')).toBe('false')
    expect(heading.textContent).toContain('判断保存失败')
    await openCard()
    expect(editor()?.value).toBe('需要重测')
    await click('保存判断')
    await collapse()
    expect(heading.textContent).not.toContain('判断')
    expect(api.decisions.save).toHaveBeenCalledTimes(2)
  })

  it('保存中拒绝重复写入，失败保留草稿供重试', async () => {
    const pending = Promise.withResolvers<void>()
    api.decisions.save.mockImplementationOnce(async () => {
      await pending.promise
      throw new Error('写入失败')
    })
    await render()
    await draft()
    await click('保存判断')
    await act(async () => {
      editor()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
    })
    expect(api.decisions.save).toHaveBeenCalledTimes(1)
    await act(async () => pending.resolve())
    expect(host.textContent).toContain('保存失败')
    expect(editor()?.value).toBe('草稿甲')
    await click('保存判断')
    expect(editor()).toBeNull()
    expect(host.querySelector('article')?.textContent).toContain('草稿甲')
  })

  it('迟到的初次读取不能覆盖已完成的判断写入', async () => {
    const pending = Promise.withResolvers<never[]>()
    api.decisions.list = () => pending.promise
    await render()
    await draft()
    await click('保存判断')
    await act(async () => pending.resolve([]))
    expect(editor()).toBeNull()
    expect(host.querySelector('article')?.textContent).toContain('草稿甲')
  })

  it('重排后按条目而非卡片位置找回草稿，删除失败时原判断和编辑文本都保留', async () => {
    const first = edition()
    await render()
    await draft()
    api.briefLatest.mockResolvedValue({
      ...first, createdAt: 2, markdown: first.markdown.replace('- **文章', '- **新增报道** 预告。\n\n- **文章')
    })
    await act(async () => api.emitBriefUpdated())
    await openCard(1)
    expect(host.querySelectorAll('article')[1]!.querySelector('textarea')?.value).toBe('草稿甲')
    await click('保存判断')
    Object.assign(api.decisions, { remove: async () => ({ ok: false, error: '删除被拒绝' }) })
    await click('编辑')
    await draft('修改内容')
    await click('删除')
    expect(host.textContent).toContain('删除被拒绝')
    expect(editor()?.value).toBe('修改内容')
    const heading = host.querySelectorAll<HTMLButtonElement>('article h3 button')[1]!
    await act(async () => heading.click())
    expect(heading.textContent).toContain('判断删除失败')
    await openCard(1)
    await click('取消')
    expect(host.querySelectorAll('article')[1]!.textContent).toContain('草稿甲')
  })

  it.each(['继续输入', '切换主题后输入', '取消后重新输入'])('旧判断保存完成不清除新草稿（%s）', async (scenario) => {
    const pending = Promise.withResolvers<void>()
    api.decisions.save.mockImplementationOnce(async (decision) => {
      await pending.promise
      return { ok: true, decision }
    })
    await render()
    await draft()
    await click('保存判断')
    if (scenario === '切换主题后输入') {
      await chooseTopic('主题b')
      await chooseTopic('主题a')
    }
    if (scenario === '取消后重新输入') await click('取消')
    const note = scenario === '取消后重新输入' ? '草稿甲' : '草稿乙'
    await draft(note)
    await act(async () => pending.resolve())
    expect(editor()?.value).toBe(note)
    await chooseTopic('主题b')
    await chooseTopic('主题a')
    await openCard()
    expect(editor()?.value).toBe(note)
    await click('取消')
    await chooseTopic('主题b')
    await chooseTopic('主题a')
    await openCard()
    expect(editor()).toBeNull()
  })

  it('采集状态和结果只属于发起的主题，切回时恢复进行中的状态', async () => {
    const pending = Promise.withResolvers<{ ok: boolean; keptExisting: boolean; notice: string }>()
    Object.assign(api, { runNow: () => pending.promise })
    await render()
    await click('简报详情与操作')
    await click('更新')
    expect(host.textContent).toContain('更新中')
    await chooseTopic('主题b')
    expect(host.textContent).not.toMatch(/更新中|检查中|正在采集/)
    await chooseTopic('主题a')
    expect(host.textContent).toContain('更新中')
    await chooseTopic('主题b')
    await act(async () => pending.resolve({ ok: true, keptExisting: true, notice: '保留主题甲的简报' }))
    expect(host.textContent).toContain('文章b1')
    expect(host.textContent).not.toContain('保留主题甲的简报')
  })

  it.each(['incomplete', 'no-change'] as const)('空稿 %s 有失败记录时优先显示覆盖说明和重新检查入口', async (kind) => {
    const trace = makeTrace({ sourceCount: 10, failedSources: 9 })
    api.briefLatest.mockResolvedValue({ ...edition(), model: kind, kind, trace })
    await render()
    expect(host.textContent).toContain('9 个抓取失败')
    expect(host.textContent).toContain('重新检查')
    expect(host.textContent).not.toContain('没有值得改变判断')
    expect(host.textContent).not.toContain('本期简报没有新条目')
  })

  it('换题后未返回的旧请求不会把旧简报或分享地址带到新主题', async () => {
    const share = Promise.withResolvers<{ ok: boolean; url: string }>()
    const clipboard = { writeText: vi.fn() }
    vi.stubGlobal('navigator', { userAgent: navigator.userAgent, clipboard })
    api.share.start = () => share.promise
    await render()
    await click('简报详情与操作')
    await click('手机阅读')
    const incoming = Promise.withResolvers<ReturnType<typeof edition>>()
    api.briefLatest.mockReturnValueOnce(incoming.promise)
    await chooseTopic('主题b')
    expect(host.textContent).not.toContain('文章a1')
    await chooseTopic('主题a')
    await act(async () => {
      incoming.resolve(edition('b'))
      share.resolve({ ok: true, url: 'https://example.org/old' })
    })
    expect(host.textContent).toContain('文章a1')
    expect(host.textContent).not.toContain('文章b1')
    expect(clipboard.writeText).not.toHaveBeenCalled()
  })

  it('切换同日主题时先卸下旧稿，切回后只能给原条目保存草稿', async () => {
    await render()
    await draft()
    await click('简报详情与操作')
    await click('手机阅读')
    expect(host.textContent).toContain('https://example.org/share')
    await chooseTopic('主题b')
    expect(host.textContent).toContain('文章b1')
    expect(editor()).toBeNull()
    expect(host.textContent).not.toContain('https://example.org/share')
    expect(api.share.stop).toHaveBeenCalled()
    await chooseTopic('主题a')
    await openCard()
    expect(editor()?.value).toBe('草稿甲')
    await click('保存判断')
    expect(api.decisions.save).toHaveBeenCalledWith({ itemId: 'a1', note: '草稿甲' })
    await chooseTopic('主题b')
    await chooseTopic('主题a')
    await openCard()
    expect(editor()).toBeNull()
  })

  it('相同主题重写后，复用同一位置的新条目不会拿到旧草稿、分享地址或核验结果', async () => {
    await render()
    await draft()
    await click('简报详情与操作')
    await click('手机阅读')
    await click('旧简报无来源证据')
    await click('语义核对（模型）')
    expect(host.textContent).toContain('已核对')
    api.briefLatest.mockResolvedValue(edition('a', 2))
    await act(async () => api.emitBriefUpdated())
    expect(host.textContent).toContain('文章a2')
    await openCard()
    expect(editor()).toBeNull()
    expect(host.textContent).not.toContain('https://example.org/share')
    expect(host.textContent).not.toContain('每句引用明细')
    await click('旧简报无来源证据')
    expect(host.textContent).not.toContain('已核对')
  })
})

it('软件更新和对话只显示一个面板，切换快捷键与 Escape 保留对话草稿和焦点', async () => {
  const update = { hasUpdate: true, current: '1', latest: '2', url: 'https://example.org/release' }
  Object.assign(api, {
    update: { latest: async () => update, onAvailable: () => () => {} },
    chat: {
      models: async () => [], ensure: async () => ({ id: 'brief', scope: 'brief' }),
      messages: async () => [], onUpdated: () => () => {}
    }
  })
  await render()
  const dialogue = (name: string) => host.querySelector('[role="dialog"][aria-label="' + name + '"]')
  const trigger = host.querySelector<HTMLButtonElement>('[aria-label="有新版本 2，查看更新"]')!
  const chat = () => host.querySelector<HTMLTextAreaElement>('#chat-input')!
  await click('打开 AI 对话')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(chat(), '未发送的问题')
    chat().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => trigger.click())
  expect(dialogue('软件更新')).not.toBeNull()
  expect(dialogue('AI 对话')).toBeNull()
  expect(dialogue('软件更新')?.contains(document.activeElement)).toBe(true)
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true })) })
  expect(dialogue('软件更新')).toBeNull()
  expect(chat().value).toBe('未发送的问题')
  expect(document.activeElement).toBe(chat())
  await act(async () => { chat().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(document.activeElement).toBe(host.querySelector('[aria-label="打开 AI 对话"]'))
  await act(async () => trigger.click())
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

describe('桌面数据读取', () => {
  it('桌面端未加载 preload 也不能使用预览数据', async () => {
    vi.stubGlobal('meerkat', undefined)
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron/40')
    await render()
    expect(host.textContent).toContain('简报加载失败')
    await click('设置')
    await click('管理全部事实源')
    expect(host.textContent).toContain('事实源加载失败')
  })

  it('独立浏览器预览必须标注样例来源', async () => {
    vi.stubGlobal('meerkat', undefined)
    await render()
    expect(host.textContent).toContain('预览样例')
    await click('简报详情与操作')
    expect(host.textContent).toContain('手机阅读')
    await click('设置')
    await click('管理全部事实源')
    expect(host.textContent).toContain('预览样例')
  })

  it('简报加载失败显示可重试的错误，重试成功展示真实内容', async () => {
    api.briefLatest.mockRejectedValue(new Error('读取失败'))
    await render()
    expect(host.textContent).toContain('简报加载失败')
    expect(host.textContent).not.toContain('手机阅读')
    api.briefLatest.mockResolvedValue(edition())
    await click('重试')
    expect(host.textContent).toContain('文章a1')
  })

  it('采集状态单独提交后刷新已打开的事实源，简报无需重新发布', async () => {
    let refresh!: () => void
    Object.assign(api.sources, { onUpdated: (cb: () => void) => { refresh = cb } })
    await render()
    await click('设置')
    await click('管理全部事实源')
    api.sources.list = vi.fn().mockResolvedValue([{
      id: 's', name: '官方公告', bucketHint: 'product', kind: 'rss', enabled: true,
      failStreak: 1, lastError: '已连接，未能解析订阅内容'
    }])
    api.briefLatest.mockClear()
    await act(async () => refresh())
    expect(host.textContent).toContain('已连接，未能解析订阅内容')
    expect(api.briefLatest).not.toHaveBeenCalled()
  })

  it('源列表错误可重试，真实空列表也不会替换成样例', async () => {
    api.sources.list.mockRejectedValueOnce(new Error('读取失败'))
    await render()
    await click('设置')
    await click('管理全部事实源')
    expect(host.textContent).toContain('事实源加载失败')
    expect(host.textContent).not.toContain('预览样例')
    await click('重试')
    expect(host.textContent).not.toContain('事实源加载失败')
    expect(host.textContent).not.toContain('预览样例')
    expect(api.sources.list).toHaveBeenCalledTimes(2)
  })
})

it('删除受保护的实体时显示原因，保留原选择', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.stubGlobal('meerkat', {
    ...api,
    entities: {
      list: async () => [{ id: 'bound', name: '甲公司', aliases: [], kind: 'company', count: 1 }],
      timeline: async () => ({ items: [] }),
      remove: async () => ({ ok: false, error: '保留原事件判断' })
    }
  })
  history.replaceState(null, '', '#entities')
  try {
    await render()
    await click('删除')
    expect(host.textContent).toContain('保留原事件判断')
    expect(host.textContent).toContain('甲公司')
  } finally {
    confirm.mockRestore()
  }
})

it('从事件详情返回后刷新历史，撤销只发送当前实体的最新记录', async () => {
  const merged = { id: 'oa-merge', entityId: 'oa' }
  const other = { id: 'other-merge', entityId: 'other' }
  const events = {
    list: async () => ['甲', '乙'].map((key) => ({ key, event: 'product', items: [], earliestAt: 1, title: key })),
    get: async () => null,
    merge: async () => ({ ok: true, key: 'manual:merge' }),
    mergeHistory: vi.fn().mockResolvedValueOnce([other]).mockResolvedValue([other, merged]),
    undoMerge: vi.fn(async () => ({ ok: false, error: '记录已经失效' }))
  }
  vi.stubGlobal('meerkat', {
    ...api, events,
    entities: {
      list: async () => [{ id: 'oa', name: '甲公司', aliases: [], kind: 'company', count: 2 }],
      timeline: async () => ({ items: [] })
    }
  })
  history.replaceState(null, '', '#entities')
  await render()
  expect(host.textContent).not.toContain('撤销上一次')
  for (const box of host.querySelectorAll<HTMLInputElement>('input[aria-label="选择事件用于合并"]')) {
    await act(async () => box.click())
  }
  await click('合并所选')
  await click('返回实体')
  await click('撤销上一次')
  expect(events.undoMerge).toHaveBeenCalledWith({ entityId: merged.entityId, historyId: merged.id })
  expect(host.textContent).toContain('记录已经失效')
})
