import { afterEach, expect, it, vi } from 'vitest'
import { fetch } from 'undici'
import { httpGet } from '../src/adapters/http/client'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { markOnboardingComplete } from '../src/app/onboarding'
import { runCollect, COLLECT_DEFAULTS } from '../src/app/run-collect'
import { RunCancelledError } from '../src/app/run-cancel'
import { lastRunKey } from '../src/core/domain/schedule'
import { Scheduler } from '../src/main/scheduler'

vi.mock('electron', () => ({ Notification: { isSupported: () => false } }))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))
vi.mock('../src/main/export', () => ({}))
vi.mock('../src/main/paths', () => ({}))
vi.mock('../src/main/email', () => ({}))
vi.mock('undici', () => ({ fetch: vi.fn(), Agent: class {} }))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

it.each(['抛错', '返回失败', '返回成功'])('用户取消时抓取器%s也不会改写健康度或进度', async (mode) => {
  const store = createMemoryStore()
  store.sources.upsert({ id: 's1', name: '源', enabled: true, kind: 'rss', tier: 1, bucketHint: 'product', failStreak: 2 })
  const ctrl = new AbortController()
  const onProgress = vi.fn()
  const pending = runCollect({
    store,
    fetchSource: async () => {
      ctrl.abort()
      if (mode === '抛错') throw ctrl.signal.reason
      if (mode === '返回成功') return { ok: true, items: [], ms: 1 }
      return { ok: false, error: '中断', ms: 1 }
    }
  }, { ...COLLECT_DEFAULTS, now: Date.now(), signal: ctrl.signal, onProgress })
  await expect(pending).rejects.toThrow(RunCancelledError)
  expect(store.sources.get('s1')?.failStreak).toBe(2)
  expect(onProgress).not.toHaveBeenCalled()
})

it.each([429, 503, 0])('HTTP %i 后退避期间取消立即退出，不再请求', async (status) => {
  const ctrl = new AbortController()
  const request = vi.mocked(fetch)
  if (status) request.mockResolvedValueOnce(new Response('', { status }) as never)
  else request.mockRejectedValueOnce(new Error('临时网络故障'))
  const result = httpGet('https://retry' + status + '.example.org', { signal: ctrl.signal }).catch(e => e.name)
  await new Promise(resolve => setImmediate(resolve))
  ctrl.abort()
  expect(await Promise.race([result, new Promise(resolve => setTimeout(resolve, 200))])).toBe('AbortError')
  expect(request).toHaveBeenCalledTimes(1)
})

it('等待同域限速时可以取消，不触发第二个请求', async () => {
  const ctrl = new AbortController()
  const url = 'https://limit.example.org'
  vi.mocked(fetch).mockResolvedValueOnce(new Response('ok') as never)
  await httpGet(url)
  const result = httpGet(url, { signal: ctrl.signal }).catch(e => e.name)
  ctrl.abort()
  expect(await Promise.race([result, new Promise(resolve => setTimeout(resolve, 200))])).toBe('AbortError')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('取消只跳过这次触发，重建调度器后仍有效，手动可试，次日继续', async () => {
  vi.useFakeTimers()
  const store = createMemoryStore()
  markOnboardingComplete(store)
  for (const t of store.topics.list()) store.topics.upsert({ ...t, enabled: t.id === 'ai', hour: 8, minute: 30 })
  const runOnce = vi.fn(async () => { throw new RunCancelledError() })
  const scheduler = () => new Scheduler({ store, runOnce, getWindow: () => null, showWindow: () => {} })
  vi.setSystemTime(new Date(2026, 11, 4, 8, 30))
  await scheduler()['tick']()
  vi.setSystemTime(new Date(2026, 11, 4, 8, 31))
  await scheduler()['tick']()
  expect(runOnce).toHaveBeenCalledTimes(1)
  expect(store.settings.get(lastRunKey('ai'))).toBeUndefined()
  await scheduler().runNow('ai')
  expect(runOnce).toHaveBeenCalledTimes(2)
  vi.setSystemTime(new Date(2026, 11, 5, 8, 30))
  await scheduler()['tick']()
  expect(runOnce).toHaveBeenCalledTimes(3)
})
