import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { fetch as fetchFeed } from 'undici'
import { createStore } from '../src/adapters/store-sqlite/store'
import { markOnboardingComplete } from '../src/app/onboarding'
import { lastRunKey, skippedSlotKey } from '../src/core/domain/schedule'
import { runDaily, recomposeDaily } from '../src/main/daily'
import { isRunning } from '../src/main/run-control'
import { Scheduler } from '../src/main/scheduler'

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }))
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  Notification: class {
    static isSupported() { return true }
    constructor(private options: unknown) {}
    on() {}
    show() { notify(this.options) }
  }
}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))
vi.mock('../src/main/paths', () => ({}))
vi.mock('undici', () => ({ fetch: vi.fn(), Agent: class {} }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const titles = ['Arctic generator releases sensors', 'Bronze software ships licenses', 'Cliff ocean launches fishery']
const feed = '<rss><channel>' + titles.map((title, i) =>
  '<item><title>' + title + '</title><link>https://example.org/' + i + '</link></item>'
).join('') + '</channel></rss>'
const response = (title: string) => Response.json({
  choices: [{ message: { content: '- **' + title + '**\n  [来源](https://example.org/0)' } }]
})

it.each(['超时', '主动取消'])('休眠后补跑遇到%s，采集证据独立保留，迟到结果不重复发布', async mode => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 4, 10, 30))
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-slots-'))
  const path = join(dir, 'run.db')
  let store = createStore(path)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  markOnboardingComplete(store)
  for (const topic of store.topics.list()) store.topics.upsert({ ...topic, enabled: false })
  const base = store.topics.get('ai')!
  for (const [i, id] of ['a', 'b'].entries()) {
    store.sources.upsert({
      id, kind: 'rss', name: id, enabled: true, url: 'https://' + (mode === '超时' ? 'slow' : 'cancel') + id + '.example.org',
      failStreak: 0, tier: 1, bucketHint: 'product'
    })
    store.topics.upsert({ ...base, id, name: id, enabled: true, hour: 8, minute: 30, createdAt: i + 1 })
    store.topics.setSources(id, [id])
  }
  vi.mocked(fetchFeed).mockImplementation(async () => new Response(feed) as never)
  const waiting = Promise.withResolvers<void>()
  const late = Promise.withResolvers<Response>()
  const timer = new AbortController()
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const clock = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 180_000 ? timer.signal : timeout(ms))
  const network = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
    waiting.resolve()
    return late.promise
  }).mockImplementation(async () => response('后续主题'))
  vi.stubGlobal('fetch', network)
  const createScheduler = () => new Scheduler({
    store, getWindow: () => null, showWindow: () => {},
    runOnce: (topicId, signal, onPublished) => runDaily(store, {
      compose: { provider: 'openai', key: 'test', model: 'test' }, promptText: '测试', onPublished
    }, { topicId, signal })
  })
  const scheduler = createScheduler()
  const batch = scheduler['tick']()
  await waiting.promise
  await scheduler['tick']()
  expect(fetchFeed).toHaveBeenCalledOnce()
  expect(store.items.forTopicSince('a', 0)).toHaveLength(3)
  expect(store.briefs.count()).toBe(0)

  vi.setSystemTime(Date.now() + 180_000)
  if (mode === '主动取消') {
    expect(scheduler.cancelCurrent()).toBe(true)
    const fresh = await recomposeDaily(store, { compose: null, promptText: '' }, { topicId: 'a' })
    expect(fresh.markedBriefed).toBe(3)
  } else {
    timer.abort(new DOMException('超时', 'TimeoutError'))
    clock.mockRestore()
  }
  late.resolve(response('已过期的稿件'))
  await batch
  expect(isRunning()).toBe(false)
  expect(store.briefs.latest('a')?.markdown).not.toContain('已过期的稿件')
  if (mode === '主动取消') {
    expect(store.briefs.latest('a')?.markdown).toContain(titles[0])
    expect(store.settings.get(skippedSlotKey('a'))).toBeTypeOf('number')
    expect(store.settings.get(lastRunKey('a'))).toBeUndefined()
    expect(store.briefs.latest('b')).toBeUndefined()
    expect(fetchFeed).toHaveBeenCalledOnce()
    expect(store.deliveries.list()).toEqual([])
    expect(notify).not.toHaveBeenCalled()
  } else {
    expect(store.briefs.latest('a')?.markdown).toContain('模型请求超时')
    expect(store.items.briefedIds(0, 'a').size).toBe(0)
    expect(store.briefs.latest('b')?.markdown).toContain('后续主题')
    expect(store.items.briefedIds(0, 'b').size).toBe(1)
    expect(store.deliveries.list().map(r => r.topicId)).toEqual(['b', 'b'])
    expect(notify).toHaveBeenCalledTimes(2)
    store.close()
    store = createStore(path)
    await createScheduler()['tick']()
    expect(fetchFeed).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledTimes(2)
  }
})
