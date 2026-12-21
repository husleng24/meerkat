import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { markOnboardingComplete } from '../src/app/onboarding'
import { RunCancelledError } from '../src/app/run-cancel'
import { lastRunKey, skippedSlotKey } from '../src/core/domain/schedule'
import type { DailyOutcome } from '../src/main/daily'
import { deliverBriefEmail } from '../src/main/email'
import { log } from '../src/main/log'
import { deliverBriefPush } from '../src/main/push'
import { isRunning } from '../src/main/run-control'
import { Scheduler, type SchedulerDeps } from '../src/main/scheduler'

const { notifications } = vi.hoisted(() => ({ notifications: vi.fn() }))
vi.mock('electron', () => ({
  Notification: class {
    static isSupported() { return true }
    constructor(private options: unknown) {}
    on() {}
    show() { notifications(this.options) }
  }
}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))
vi.mock('../src/main/export', () => ({}))
vi.mock('../src/main/paths', () => ({}))
vi.mock('../src/main/email', () => ({ deliverBriefEmail: vi.fn(async () => ({ ok: true })) }))
vi.mock('../src/main/push', () => ({ deliverBriefPush: vi.fn(async () => ({ ok: true })) }))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

const outcome: DailyOutcome = {
  kind: 'collect', date: '2026-12-04', title: '简报', noChange: false, degraded: false,
  collect: {
    runId: 'r', nSources: 1, nOk: 1, nRaw: 1, nFiltered: 1, nKept: 1,
    items: [], sourceStats: [], elapsedMs: 1
  },
  droppedAsBriefed: 0, filterOverridden: false, markedBriefed: 1,
  linkCheck: { good: 1, total: 1, rate: 1 },
  save: { write: true, reason: 'first', detail: '已发布' },
  delivery: { date: '2026-12-04', markdown: '简报内容' }
}

function batch() {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  markOnboardingComplete(store)
  for (const topic of store.topics.list()) store.topics.upsert({ ...topic, enabled: false })
  const base = store.topics.get('ai')!
  for (const [i, id] of ['甲', '乙', '丙'].entries()) {
    store.topics.upsert({ ...base, id, name: id, enabled: true, hour: 8, minute: 30, createdAt: i + 1 })
  }
  const runOnce = vi.fn<SchedulerDeps['runOnce']>().mockResolvedValue(outcome)
  const send = vi.fn()
  const window = { webContents: { send } } as unknown as BrowserWindow
  const scheduler = new Scheduler({ store, runOnce, getWindow: () => window, showWindow: vi.fn() })
  return { scheduler, store, runOnce, send }
}

it('通知只说明本期简报没有新条目，覆盖不全时使用实际告警', async () => {
  const { scheduler, runOnce } = batch()
  const notice = '覆盖不全，1 个信息源抓取失败'
  runOnce.mockResolvedValueOnce({ ...outcome, noChange: true }).mockResolvedValueOnce({ ...outcome, notice })
  await scheduler.runNow('甲')
  await scheduler.runNow('乙')
  expect(notifications).toHaveBeenNthCalledWith(1, expect.objectContaining({ body: '本期简报没有新条目' }))
  expect(notifications).toHaveBeenNthCalledWith(2, expect.objectContaining({ body: notice }))
})

it('托盘跳过未启用主题，单个失败仍完成其余主题，并一次刷新部分成功结果', async () => {
  const { scheduler, store, runOnce, send } = batch()
  runOnce.mockResolvedValueOnce(outcome).mockRejectedValueOnce(new Error('无法采集'))
  await scheduler.runNow()
  expect(runOnce.mock.calls.map(([id]) => id)).toEqual(['甲', '乙', '丙'])
  expect(store.settings.get(lastRunKey('甲'))).toBeTypeOf('number')
  expect(store.settings.get(lastRunKey('乙'))).toBeUndefined()
  expect(store.settings.get(lastRunKey('丙'))).toBe(store.settings.get(lastRunKey()))
  expect(send).toHaveBeenCalledExactlyOnceWith('brief:updated')
  expect(notifications).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringMatching(/乙.*无法采集/) }))
  expect(log).toHaveBeenCalledWith('error', expect.stringMatching(/乙.*无法采集/))
  expect(scheduler['lastSummary']).toMatch(/失败.*乙|乙.*失败/)
  expect(deliverBriefEmail).not.toHaveBeenCalled()
  expect(deliverBriefPush).not.toHaveBeenCalled()
  expect(isRunning()).toBe(false)
})

it('手动批量全部失败时不冒充更新、不占用定时时段，仍可单独重试', async () => {
  const { scheduler, store, runOnce, send } = batch()
  runOnce.mockRejectedValue('离线')
  await scheduler.runNow()
  expect(runOnce).toHaveBeenCalledTimes(3)
  expect(store.settings.get(lastRunKey())).toBeUndefined()
  expect(store.settings.get(lastRunKey('甲'))).toBeUndefined()
  expect(store.settings.get(skippedSlotKey('甲'))).toBeUndefined()
  expect(send).not.toHaveBeenCalled()
  runOnce.mockResolvedValue(outcome)
  await scheduler.runNow('甲')
  expect(runOnce).toHaveBeenCalledTimes(4)
  expect(send).toHaveBeenCalledExactlyOnceWith('brief:updated')
})

it.each(['取消异常', '取消后返回成功'])('手动运行遇到%s立即停止，已完成主题仍刷新', async mode => {
  const { scheduler, store, runOnce, send } = batch()
  runOnce.mockResolvedValueOnce(outcome).mockImplementationOnce(async () => {
    if (mode === '取消异常') throw new RunCancelledError()
    scheduler.cancelCurrent()
    return outcome
  })
  await scheduler.runNow()
  expect(runOnce.mock.calls.map(([id]) => id)).toEqual(['甲', '乙'])
  expect(store.settings.get(lastRunKey('甲'))).toBeTypeOf('number')
  expect(store.settings.get(lastRunKey('乙'))).toBeUndefined()
  expect(store.settings.get(skippedSlotKey('乙'))).toBeUndefined()
  expect(notifications).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledExactlyOnceWith('brief:updated')
  expect(scheduler['lastSummary']).toContain('已取消')
  expect(isRunning()).toBe(false)
})

it('定时失败仍消耗该时段，只有定时成功的主题才触发投递', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 4, 8, 30))
  const { scheduler, store, runOnce } = batch()
  runOnce.mockRejectedValueOnce(new Error('离线'))
  await scheduler['tick']()
  await scheduler['tick']()
  expect(runOnce).toHaveBeenCalledTimes(3)
  expect(store.settings.get(lastRunKey('甲'))).toBe(Date.now())
  expect(deliverBriefEmail).toHaveBeenCalledTimes(2)
  expect(deliverBriefPush).toHaveBeenCalledTimes(2)
})

it('桌面通知故障不会把成功误报为失败，也不阻止后续主题执行', async () => {
  const { scheduler, runOnce, send } = batch()
  notifications.mockImplementationOnce(() => { throw new Error('通知不可用') })
  await scheduler.runNow()
  expect(runOnce).toHaveBeenCalledTimes(3)
  expect(send).toHaveBeenCalledExactlyOnceWith('brief:updated')
  expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('通知不可用'))
  expect(scheduler['lastSummary']).not.toContain('失败')
})

it('定时运行时窗口刷新失败不阻断其他主题和投递', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 4, 8, 30))
  const { scheduler, runOnce, send } = batch()
  send.mockImplementationOnce(() => { throw new Error('窗口已关闭') })
  await scheduler['tick']()
  expect(runOnce).toHaveBeenCalledTimes(3)
  expect(deliverBriefPush).toHaveBeenCalledTimes(3)
  expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('窗口已关闭'))
  expect(isRunning()).toBe(false)
})
