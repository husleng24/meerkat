import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetch as getFeed } from 'undici'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createStore } from '../src/adapters/store-sqlite/store'
import { briefCards, resolveItemIds } from '../src/app/brief-cards'
import { parseBriefTrace } from '../src/app/brief-trace'
import { markOnboardingComplete } from '../src/app/onboarding'
import { startWatch } from '../src/app/story-tracking'
import { weeklyReview } from '../src/app/weekly-review'
import { runDaily } from '../src/main/daily'
import { dispatchDelivery } from '../src/main/delivery'
import { savePushConfig } from '../src/main/push'
import { Scheduler } from '../src/main/scheduler'
import { runStoriesAfterCollect } from '../src/main/story-runner'

const notify = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'test',
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (data: Buffer) => data.toString()
  },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  Notification: class {
    static isSupported() { return true }
    constructor(private readonly options: unknown) {}
    on() {}
    show() { notify(this.options) }
  }
}))
vi.mock('undici', () => ({ fetch: vi.fn(), Agent: class {} }))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))
vi.mock('../src/main/paths', () => ({}))

const plan = 'Orbit 计划支持自托管 SAML 登录'
const release = 'Orbit 3.8 自托管正式版已支持 SAML 登录'
const note = '暂缓内部部署，等正式版后重测'
const official = 'https://official.example.org/feed'
const news = 'https://news.example.org/feed'
const webhook = 'https://webhook.example.invalid/synthetic'
const article = (title: string, url: string) => '<item><title>' + title + '</title><link>' + url + '</link></item>'
const rss = (...stories: string[]) => new Response('<rss><channel>' + stories.join('') + '</channel></rss>')

it('首期聚合、个人判断、休眠补跑与覆盖缺口、失败重启后补发、原文回顾形成同一条记录', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-journey-'))
  const file = join(dir, 'journey.db')
  let store = createStore(file)
  onTestFinished(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 16, 8, 30))
  markOnboardingComplete(store)
  const topic = store.topics.get('ai')!
  store.topics.upsert({ ...topic, enabled: true, hour: 8, minute: 30 })
  store.sources.upsertMany([
    { id: 'official', name: '官方公告', url: official }, { id: 'news', name: '新闻报道', url: news }
  ].map(source => ({
    ...source, enabled: true, kind: 'rss', tier: 1, bucketHint: 'product', failStreak: 0
  })))
  store.topics.setSources('ai', ['official', 'news'])
  let stage: 'first' | 'outage' | 'recovered' = 'first'
  vi.mocked(getFeed).mockImplementation(async url => {
    if (url === official) {
      if (stage === 'outage') return new Response('<html>维护中</html>') as never
      return rss(article(plan, 'https://official.example.org/plan')) as never
    }
    if (url !== news) throw new Error('意外的来源请求')
    return rss(
      article('Northwind 新增数据导出接口', 'https://news.example.org/api'),
      article('邻近星系研究公布结果', 'https://news.example.org/study'),
      ...(stage === 'first' ? [] : [article(release, 'https://news.example.org/ga')])
    ) as never
  })
  const post = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 19001 }))
    .mockResolvedValueOnce(Response.json({ code: 0 }))
  vi.stubGlobal('fetch', post)
  const scheduler = () => new Scheduler({
    store, getWindow: () => null, showWindow: () => {},
    runOnce: (topicId, signal, onPublished) => runDaily(store, {
      compose: null, promptText: '', onPublished, refreshWatches: runStoriesAfterCollect
    }, { topicId, signal })
  })

  // Start from the exact card and identity displayed to the reader.
  const desktop = scheduler()
  await desktop['tick']()
  const first = store.briefs.latest('ai')!
  const { parsed, trace, urlToIds } = briefCards(store, first)
  expect(trace).toMatchObject({ kind: 'aggregate', sourceCount: 2, failedSources: 0 })
  expect(first.markdown).toContain('仅聚合')
  const card = parsed.sections.flatMap(s => s.items).find(item => item.title === plan)!
  const itemId = resolveItemIds(parsed, urlToIds, trace).get(card.key)!
  expect(store.items.get(itemId)?.url).toBe('https://official.example.org/plan')
  store.decisions.upsert({ itemId, note, createdAt: Date.now(), updatedAt: Date.now() })
  const watch = startWatch(store, {
    topicId: 'ai', itemId, watch: { mode: 'condition', condition: '自托管正式版支持 SAML', criticalSourceIds: ['official'] }
  })
  expect(watch.ok).toBe(true)
  const progress = () => store.stories.summaries().find(s => s.id === watch.storyId)!
  vi.setSystemTime(Date.now() + 60_000)
  await desktop.runNow('ai')
  const baseline = Date.now()
  expect(progress().check?.verifiedAt).toBe(baseline)
  expect(progress().pendingCount).toBe(0)
  expect(post).not.toHaveBeenCalled()
  expect(savePushConfig(store, { enabled: true, platform: 'feishu', webhookUrl: webhook }).ok).toBe(true)

  // Wake two hours late. The independent report is still actionable.
  stage = 'outage'
  vi.setSystemTime(new Date(2026, 11, 17, 10, 30))
  await desktop['tick']()
  await new Promise<void>(resolve => setImmediate(resolve))
  const second = store.briefs.latest('ai')!
  expect(second.date).not.toBe(first.date)
  expect(parseBriefTrace(second.irJson)).toMatchObject({
    kind: 'short', failedSources: 1, sourceCount: 2, notice: expect.stringContaining('覆盖不全'),
    cited: [{ title: release, url: 'https://news.example.org/ga' }]
  })
  expect(progress()).toMatchObject({
    pendingCount: 1, coverageWarning: expect.stringContaining('官方公告'),
    check: { verifiedAt: baseline, covered: 0, total: 1, outcome: 'progress' },
    pending: [{ kind: 'condition', previous: plan, evidence: { title: release, url: 'https://news.example.org/ga' } }]
  })
  const notices = () => notify.mock.calls.filter(([n]) => n.body === release)
  expect(notices()).toHaveLength(1)
  const failed = store.deliveries.list().find(r => r.date === second.date && r.channel === 'push')!
  expect(failed).toMatchObject({ state: 'failed', reason: expect.stringContaining('19001'), attempt: 1 })
  expect(post).toHaveBeenCalledExactlyOnceWith(webhook, expect.objectContaining({ body: expect.stringContaining(release) }))
  const payload = post.mock.calls[0]![1]!.body
  expect(payload).toContain('覆盖不全')
  expect(payload).not.toContain(note)

  // Reopen the actual file and recheck the sources before retrying the original edition.
  store.close()
  store = createStore(file)
  store.deliveries.recoverInterrupted(Date.now())
  const restarted = scheduler()
  await restarted['tick']()
  expect(post).toHaveBeenCalledOnce()
  expect(getFeed).toHaveBeenCalledTimes(6)
  expect(store.decisions.get(itemId)?.note).toBe(note)
  expect(progress().pendingCount).toBe(1)
  stage = 'recovered'
  vi.setSystemTime(Date.now() + 60_000)
  await restarted.runNow('ai')
  expect(progress().coverageWarning).toBeFalsy()
  expect(progress().check?.verifiedAt).toBe(Date.now())
  expect(progress().pendingCount).toBe(1)
  expect(store.stories.updates(watch.storyId!)).toHaveLength(1)
  expect(notices()).toHaveLength(1)
  expect(store.briefs.latest('ai')).toEqual(second)
  const retry = { attempt: failed.attempt, confirmDuplicate: false }
  expect((await dispatchDelivery(store, failed.id, retry)).ok).toBe(true)
  expect((await dispatchDelivery(store, failed.id, retry)).ok).toBe(false)
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[1]![1]!.body).toBe(payload)
  expect(store.deliveries.get(failed.id)).toMatchObject({ state: 'accepted', attempt: 2, revision: failed.revision })
  expect(weeklyReview(store, Date.now())).toMatchObject({
    briefCount: 2, noChangeCount: 0,
    decisions: [{ itemId, title: plan, note, sourceName: '官方公告', url: 'https://official.example.org/plan' }]
  })
})
