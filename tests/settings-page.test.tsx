// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SettingsPage } from '../src/renderer/src/components/SettingsPage'
import type { RunNowPayload, RunProgressPayload, SchedulePayload, UpdateCheckPayload } from '../src/renderer/src/lib/ipc-types'

const morning = { enabled: true, hour: 4, minute: 52, lastRunAt: null }
const noon = { enabled: true, hour: 11, minute: 10, lastRunAt: null }
const topics = ['a', 'b'].map((id) => ({
  id, name: '主题' + id, domainId: 'ai', ...morning, sourceCount: 1, hasBrief: false, todayCount: 0, unreadCount: 0
}))

function desktop() {
  const updates = new Set<() => void>()
  const progress = new Set<(p: RunProgressPayload) => void>()
  return {
    schedule: {
      get: vi.fn(async (id: string): Promise<SchedulePayload> => id === 'a' ? morning : noon),
      set: vi.fn(async (_input: unknown): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
    },
    runNow: vi.fn(async (_id: string): Promise<RunNowPayload> => ({ ok: true, nOk: 1, nSources: 1, nKept: 4 })),
    composeNow: vi.fn(async (_id: string): Promise<RunNowPayload> => ({ ok: true, nKept: 2, degraded: true })),
    cancelRun: vi.fn(async () => ({ ok: true, cancelled: true })),
    update: {
      current: vi.fn(async () => '0.1.3'),
      check: vi.fn(async (): Promise<UpdateCheckPayload> => ({
        ok: true,
        current: '0.1.3',
        latest: 'v0.2.0',
        hasUpdate: true,
        url: 'https://github.com/husleng24/meerkat/releases/tag/v0.2.0',
        notes: '新版本说明',
        download: {
          name: 'Meerkat-0.2.0-arm64.dmg',
          url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-arm64.dmg'
        }
      })),
      open: vi.fn(async () => ({ ok: true }))
    },
    onBriefUpdated(fn: () => void) {
      updates.add(fn)
      return () => updates.delete(fn)
    },
    onRunProgress(fn: (p: RunProgressPayload) => void) {
      progress.add(fn)
      return () => progress.delete(fn)
    },
    updated: () => updates.forEach((fn) => fn()),
    report: (id: string) => progress.forEach((fn) => fn({
      topicId: id, done: 1, total: 3, name: '来源' + id, ok: true, n: 1
    }))
  }
}

let api: ReturnType<typeof desktop>
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  api = desktop()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('meerkat', api)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function show(topicId: string) {
  await act(async () => root.render(
    <SettingsPage topicId={topicId} topics={topics} domains={[{ id: 'ai', name: 'AI', createdAt: 1, topicCount: 2 }]}
      onPickTopic={vi.fn()} onCreateTopic={vi.fn()} onTopicsChanged={vi.fn()} onDomainsChanged={vi.fn()}
      onCreateDomain={vi.fn()} onRenameDomain={vi.fn()} onRemoveDomain={vi.fn()} />
  ))
}

function section(name: string) {
  return [...host.querySelectorAll('section')].find((el) => el.querySelector('h2')?.textContent === name)!
}
const schedule = () => section('每日排程')
const manual = () => section('手动运行')
const toggle = () => schedule().querySelector<HTMLButtonElement>('button[aria-pressed]')
const hours = () => [...schedule().querySelectorAll('input')].map((field) => field.value)
async function click(name: string) {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)
  expect(button, name).toBeDefined()
  await act(async () => button!.click())
}

it('主题读取期间和失败后都不允许用旧排程保存，重试后只提交新主题的可编辑字段', async () => {
  await show('a')
  expect(hours()).toEqual(['4', '52'])
  const read = Promise.withResolvers<SchedulePayload>()
  api.schedule.get.mockReturnValueOnce(read.promise)
  await show('b')
  expect(hours()).toEqual([])
  await act(async () => toggle()?.click())
  await act(async () => read.reject(new Error('读取失败')))
  expect(schedule().textContent).toContain('排程加载失败')
  await act(async () => toggle()?.click())
  expect(api.schedule.set).not.toHaveBeenCalled()
  await click('重试')
  expect(hours()).toEqual(['11', '10'])
  await act(async () => toggle()!.click())
  expect(api.schedule.set.mock.calls).toEqual([[{ topicId: 'b', enabled: false, hour: 11, minute: 10 }]])
})

it('切换回同一主题后，首次读取的晚到结果不能覆盖新排程', async () => {
  const read = Promise.withResolvers<SchedulePayload>()
  api.schedule.get.mockReturnValueOnce(read.promise)
  await show('a')
  await show('b')
  await show('a')
  await act(async () => read.resolve(noon))
  expect(hours()).toEqual(['4', '52'])
})

it('保存被拒或抛错后保留已确认的排程，过期失败不能污染别的主题', async () => {
  await show('a')
  api.schedule.set.mockResolvedValueOnce({ ok: false, error: '主题不可写' })
  await act(async () => toggle()!.click())
  expect(schedule().textContent).toContain('主题不可写')
  expect(toggle()!.getAttribute('aria-pressed')).toBe('true')
  api.schedule.set.mockRejectedValueOnce(new Error('写盘失败'))
  await act(async () => toggle()!.click())
  expect(schedule().textContent).toContain('写盘失败')
  expect(toggle()!.getAttribute('aria-pressed')).toBe('true')
  const write = Promise.withResolvers<{ ok: boolean; error: string }>()
  api.schedule.set.mockReturnValueOnce(write.promise)
  await act(async () => toggle()!.click())
  await act(async () => toggle()!.click())
  expect(api.schedule.set).toHaveBeenCalledTimes(3)
  await show('b')
  await act(async () => write.resolve({ ok: false, error: '过期失败' }))
  expect(host.textContent).not.toContain('过期失败')
  expect(hours()).toEqual(['11', '10'])
})

it('立即采集和重新成稿都使用当前主题，上次运行取主进程的采集记录', async () => {
  await show('a')
  await show('b')
  expect(manual().textContent).toContain('主题b')
  expect(schedule().textContent).toContain('主题b')
  const at = Date.UTC(2026, 9, 10, 10, 30)
  api.runNow.mockImplementationOnce(async () => {
    api.schedule.get.mockResolvedValue({ ...noon, lastRunAt: at })
    api.updated()
    return { ok: true, notice: '本次仅部分来源成功' }
  })
  await click('立即采集')
  expect(api.runNow.mock.calls).toEqual([['b']])
  expect(manual().textContent).toContain('本次仅部分来源成功')
  const formatted = new Date(at).toLocaleString('zh-CN', { hour12: false })
  expect(schedule().textContent).toContain(formatted)
  await click('重新成稿')
  expect(api.composeNow.mock.calls).toEqual([['b']])
  expect(manual().textContent).toContain('复用 2 条素材（简报已降级）')
  expect(schedule().textContent).toContain(formatted)
})

it.each([{ ok: true, notice: '甲主题完成' }, { ok: false, error: '甲主题失败' }])(
  '切换主题后旧采集的进度和结果不修改当前页面 %#', async (result) => {
    const pending = Promise.withResolvers<RunNowPayload>()
    api.runNow.mockReturnValueOnce(pending.promise)
    await show('a')
    await click('立即采集')
    await act(async () => api.report('b'))
    expect(manual().textContent).not.toContain('来源b')
    await act(async () => api.report('a'))
    expect(manual().textContent).toContain('来源a')
    await show('b')
    await act(async () => api.report('a'))
    expect(manual().textContent).not.toContain('来源a')
    expect(manual().textContent).not.toContain('取消')
    await click('立即采集')
    expect(api.runNow).toHaveBeenCalledTimes(1)
    await act(async () => pending.resolve(result))
    expect(host.textContent).not.toContain('甲主题')
    expect(schedule().textContent).toContain('从未运行')
    await click('立即采集')
    expect(api.runNow.mock.calls).toEqual([['a'], ['b']])
  }
)

it('未选主题时不提交隐式默认主题，切回正在运行的主题仍可取消', async () => {
  await show('')
  expect(api.schedule.get).not.toHaveBeenCalled()
  for (const button of manual().querySelectorAll('button')) {
    if (button.textContent === '立即采集' || button.textContent === '重新成稿') await act(async () => button.click())
  }
  expect(api.runNow).not.toHaveBeenCalled()
  expect(api.composeNow).not.toHaveBeenCalled()
  const pending = Promise.withResolvers<RunNowPayload>()
  api.runNow.mockReturnValueOnce(pending.promise)
  await show('a')
  await click('立即采集')
  await show('b')
  await show('a')
  await click('取消')
  expect(api.cancelRun).toHaveBeenCalledOnce()
  expect(manual().textContent).toContain('已请求取消')
  await act(async () => pending.resolve({ ok: false, error: '已取消' }))
  expect(manual().textContent).toContain('已取消')
})

it('取消回执迟到时不覆盖下一次任务的结果', async () => {
  const request = Promise.withResolvers<RunNowPayload>()
  const cancel = Promise.withResolvers<{ ok: boolean; cancelled: boolean }>()
  api.runNow.mockReturnValueOnce(request.promise)
  api.cancelRun.mockReturnValueOnce(cancel.promise)
  await show('a')
  await click('立即采集')
  await click('取消')
  await act(async () => request.resolve({ ok: false, error: '已取消' }))
  await click('重新成稿')
  await act(async () => cancel.resolve({ ok: true, cancelled: true }))
  expect(manual().textContent).toContain('复用 2 条素材')
  expect(manual().textContent).not.toContain('已请求取消')
})

it('保存期间收到简报更新，保留输入，保存失败也不回退主进程记录的时间', async () => {
  await show('b')
  const write = Promise.withResolvers<{ ok: boolean; error: string }>()
  api.schedule.set.mockReturnValueOnce(write.promise)
  const hour = schedule().querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(hour, '13')
    hour.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(api.schedule.set).toHaveBeenCalledExactlyOnceWith({ topicId: 'b', enabled: true, hour: 13, minute: 10 })
  const at = Date.UTC(2026, 10, 8, 5, 30)
  api.schedule.get.mockResolvedValue({ ...noon, lastRunAt: at })
  await act(async () => api.updated())
  expect(hours()).toEqual(['13', '10'])
  await act(async () => write.resolve({ ok: false, error: '未保存' }))
  expect(hours()).toEqual(['11', '10'])
  expect(schedule().textContent).toContain(new Date(at).toLocaleString('zh-CN', { hour12: false }))
  expect(schedule().textContent).toContain('未保存')
})

it('关于页检查更新后直接打开匹配当前设备的安装包', async () => {
  await show('a')
  const about = section('关于')
  await click('检查更新')
  expect(about.textContent).toContain('发现新版本 v0.2.0')
  const download = [...about.querySelectorAll('button')].find((b) => b.textContent?.includes('下载 v0.2.0'))
  expect(download).toBeDefined()
  await act(async () => download!.click())
  expect(api.update.open).toHaveBeenCalledWith(
    'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-arm64.dmg'
  )
})

it('设置只读 Webhook 指纹，保留地址时不提交原值，替换后擦除输入，清空需确认', async () => {
  const push = {
    get: vi.fn(async () => ({ enabled: true, hasWebhook: true, maskedWebhook: '1234abcd', platform: 'slack' })),
    set: vi.fn(async (_config: unknown) => ({ ok: true })),
    test: vi.fn(async () => ({ ok: true }))
  }
  Object.assign(api, { push })
  await show('a')
  expect(host.textContent).toContain('1234abcd')
  expect(host.textContent).toContain('该事件的个人判断')
  const input = host.querySelector<HTMLInputElement>('[aria-label="Webhook 地址"]')!
  const controls = input.closest('fieldset')!
  expect(input.type).toBe('password')
  expect(input.value).toBe('')
  const use = async (name: string) => {
    const button = [...controls.querySelectorAll('button')].find(b => b.textContent === name)!
    await act(async () => button.click())
  }
  await use('保存')
  expect(push.set.mock.calls[0]).toEqual([{ enabled: true, platform: 'slack' }])
  const url = 'https://hooks.slack.com/services/UI_MARKER'
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, url)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await use('保存并发送测试')
  expect(push.set.mock.calls[1]).toEqual([{ enabled: true, platform: 'slack', webhookUrl: url }])
  expect(push.test).toHaveBeenCalledOnce()
  expect(input.value).toBe('')
  expect(host.innerHTML).not.toContain('UI_MARKER')
  vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true))
  await use('清除地址')
  expect(push.set).toHaveBeenCalledTimes(2)
  await use('清除地址')
  expect(push.set.mock.calls[2]).toEqual([{ enabled: false, platform: 'slack', webhookUrl: '' }])
})

it('SMTP 编辑配置后隐藏旧测试状态，测试期间防重复，完成后重读当前回执', async () => {
  const prior = {
    host: 'test.invalid', enabled: true, secure: false, port: 587, hasPassword: true,
    user: 'a@example.org', from: '', to: 'b@example.org', lastAt: 100
  }
  const delayed = Promise.withResolvers<{ ok: boolean; error?: string }>()
  const email = {
    get: vi.fn().mockResolvedValueOnce(prior).mockResolvedValueOnce({ ...prior, to: 'new@example.org', lastError: 'SMTP 拒收邮件（550）' }),
    set: vi.fn(async () => ({ ok: true })),
    test: vi.fn(() => delayed.promise)
  }
  Object.assign(api, { email })
  await show('a')
  const input = host.querySelector<HTMLInputElement>('[placeholder^="单个收件人邮箱"]')!
  const panel = input.closest('fieldset')!
  expect(panel.textContent).toContain('SMTP 已接受')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'new@example.org')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(panel.textContent).not.toContain('SMTP 已接受')
  await click('保存并发送测试邮件')
  expect(panel.disabled).toBe(true)
  await act(async () => panel.querySelector('button')!.click())
  expect(email.set).toHaveBeenCalledTimes(1)
  expect(email.test).toHaveBeenCalledTimes(1)
  await act(async () => delayed.resolve({ ok: false, error: '无法确认' }))
  expect(panel.disabled).toBe(false)
  expect(panel.textContent).toContain('550')
  expect(panel.textContent).not.toContain('SMTP 已接受')
})

function visibleSections() {
  return [...host.querySelectorAll('section > h2')]
    .filter(heading => !heading.closest('[hidden], details:not([open])'))
    .map(heading => heading.textContent)
}

it('设置从主题开始，分类可直接抵达选材并保留草稿，账号独立显示', async () => {
  await show('a')
  expect(visibleSections()).toEqual(['主题'])
  const menu = host.querySelector('nav[aria-label="设置分类"]')!
  expect(menu.querySelector('[aria-current="page"]')?.textContent).toBe('主题与领域')
  await click('选材策略')
  expect(visibleSections()).toEqual(['选材策略'])
  const field = section('选材策略').querySelectorAll('input')[1]!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '37')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('账号')
  expect(visibleSections()).toEqual(['账号'])
  await click('选材策略')
  expect(section('选材策略').querySelectorAll('input')[1]!.value).toBe('37')
  expect(menu.querySelector('[aria-current="page"]')?.textContent).toBe('选材策略')
  expect(api.runNow).not.toHaveBeenCalled()
})

it('窄窗切换分类后，诊断反馈与简报导出分别留在各自的页面', async () => {
  Object.assign(api, { exportDiagnostic: vi.fn(async () => ({ ok: true, path: '诊断样本.txt' })) })
  await show('a')
  const chooser = host.querySelector<HTMLSelectElement>('select[aria-label="设置分类"]')!
  expect(chooser).not.toBeNull()
  expect([...chooser.options].slice(0, 5).map(o => o.textContent)).toEqual([
    '主题与领域', '本主题订阅', '管理全部事实源', '每日排程', '模型与密钥'
  ])
  const target = [...chooser.options].find(o => o.textContent === '排查问题')!
  await act(async () => {
    chooser.value = target.value
    chooser.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(visibleSections()).toEqual(['排查问题'])
  await click('导出诊断包')
  expect(section('排查问题').textContent).toContain('诊断样本.txt')
  expect(manual().textContent).not.toContain('诊断样本.txt')
})
