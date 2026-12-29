import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { fetchSource } from '../src/adapters/sources'
import { parseBriefTrace } from '../src/app/brief-trace'
import { markOnboardingComplete } from '../src/app/onboarding'
import { resolveSelectionPolicy } from '../src/app/selection-policy'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { listStoryProgress, topicProgress } from '../src/app/story-progress'
import { startWatch } from '../src/app/story-tracking'
import { applyImport, parsePack } from '../src/app/source-pack'
import { collectReusableItems, recomposeDaily, runDaily, type DailyDeps } from '../src/main/daily'
import { runStoriesAfterCollect } from '../src/main/story-runner'
import { createProviderInstance } from '../src/main/providers'
import { buildPushText } from '../src/main/push'
import { buildEmailMessage } from '../src/main/email'
import * as push from '../src/main/push'
import * as email from '../src/main/email'
import { Scheduler } from '../src/main/scheduler'
import { parseBrief } from '../src/renderer/src/lib/parseBrief'

function readTrace(json?: string) {
  const trace = parseBriefTrace(json)
  if (!trace) throw new Error('缺少有效的简报追溯记录')
  return trace
}

const showNotification = vi.hoisted(() => vi.fn())
const send = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { send } }],
    getFocusedWindow: () => null
  },
  Notification: class {
    static isSupported() { return true }
    constructor(private options: { body: string }) {}
    on() {}
    show() { showNotification(this.options.body) }
  }
}))
vi.mock('../src/main/export', () => ({}))
vi.mock('../src/main/paths', () => ({}))

vi.mock('../src/main/email-secret', () => ({ getSmtpPassword: () => 'pw' }))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))
vi.mock('../src/main/providers', () => ({ createProviderInstance: vi.fn() }))
vi.mock('../src/adapters/sources', () => ({ fetchSource: vi.fn() }))

const now = Date.parse('2026-11-01T04:00:00Z')
const deps: DailyDeps = { promptText: '测试', compose: { provider: 'deepseek', model: 'test', key: '' } }
const local: DailyDeps = { promptText: '', compose: null, refreshWatches: runStoriesAfterCollect }
const products = [
  'Arctic generator releases sensors', 'Bronze software ships licenses', 'Cliff ocean launches fishery',
  'Delta unveils satellites', 'Eagle rolls out panels', 'Falling prices in markets', 'Globe unveils satellites',
  'Haven office update', 'Island bridge restored', 'Jupiter medical equipment'
]
const papers = ['New dataset lunar rocks', 'Green forest benchmark', 'Black hole physics paper', 'Cobalt ion quantum research']

const card = (i: number) => `- **${products[i]}**\n  [来源p](https://example.org/p${i})`

function setup(count: number, research = false, failures = 0) {
  const store = createMemoryStore()
  const sources = ['p', ...(research ? ['r'] : []), ...Array.from({ length: failures }, (_, i) => 'f' + i)]
  store.sources.upsertMany(sources.map((id) => ({
    id, name: '来源' + id, kind: 'rss', enabled: true, failStreak: 0,
    tier: id === 'r' ? 3 : 1, bucketHint: id === 'r' ? 'research' : 'product'
  })))
  store.topics.setSources('ai', sources)
  vi.mocked(fetchSource).mockImplementation(async ({ id }) => {
    if (id.startsWith('f')) return { ok: false, error: '超时', ms: 1 }
    const titles = id === 'r' ? papers : products.slice(0, count)
    const items = titles.map((title, i) => ({ title, url: 'https://example.org/' + id + i, publishedAt: now }))
    return { ok: true, items, ms: 1 }
  })
  const reply = (text: string) => {
    vi.mocked(createProviderInstance).mockReturnValue({
      id: 'test', listModels: () => [],
      chat: async () => ({ ok: true, text, usage: { input: 1, output: 2 }, model: 'test' })
    })
  }
  reply(card(0))
  return {
    store, reply,
    setCount: (next: number) => { count = next },
    run: (offset = 0, config = deps) => runDaily(store, config, { now: now + offset, topicId: 'ai' }),
    rewrite: () => recomposeDaily(store, deps, { now: now + 1, topicId: 'ai' })
  }
}

function trackedProduct() {
  const store = createMemoryStore()
  onTestFinished(() => {
    send.mockReset()
    store.close()
  })
  const target = { topicId: 'ai', productId: 'claude-code' } as const
  const { token } = previewProduct(store, target, now)
  const started = startProduct(store, { ...target, token }, now)
  if (!started.ok) throw new Error(started.error)
  showNotification.mockClear()
  send.mockClear()
  return { store, storyId: started.storyId }
}

describe('从采集到交付', () => {
  it('无跟踪的主题推进共享扫描后，已打开的首页立即显示缺口，只有原主题核实后才提醒', async () => {
    const { store, storyId } = trackedProduct()
    store.topics.upsert({ ...store.topics.get('ai')!, id: 'other', name: '另一主题' })
    store.topics.setSources('other', store.topics.sourceIds('ai'))
    const run = (topicId: string, offset: number) => runDaily(store, local, { topicId, now: now + offset })
    const release = {
      releaseId: '1', tag: 'v2.0.1', phase: 'stable', publishedAt: now + 2, revisedAt: now + 2,
      title: 'v2.0.1', summary: 'Official notes', url: 'https://github.com/anthropics/claude-code/releases/tag/v2.0.1'
    } as const
    vi.mocked(fetchSource)
      .mockResolvedValueOnce({ ok: true, ms: 1, items: [], releaseScan: { records: [] } })
      .mockResolvedValue({ ok: true, ms: 1, items: [], releaseScan: { records: [release] } })
    // The open window reads again only when the main process invalidates its story list.
    const summaries: string[] = []
    send.mockImplementation(channel => {
      if (channel === 'stories:updated') summaries.push(topicProgress(listStoryProgress(store), 'ai').summary)
    })
    await run('ai', 1)
    expect(summaries).toEqual(['1 项已检查 · 暂无待看进展'])
    await run('other', 3)
    expect(summaries.at(-1)).toBe('1 项检查不完整')
    expect(store.stories.get(storyId)?.check?.verifiedAt).toBe(now + 1)
    expect(store.stories.pendingPage(storyId, 0)).toEqual([])
    expect(showNotification).not.toHaveBeenCalled()
    await run('other', 2)
    expect(send.mock.calls).toEqual([['stories:updated'], ['stories:updated']])
    await run('ai', 4)
    expect(summaries.at(-1)).toBe('1 条进展待看 · 1 项已检查')
    expect(showNotification).toHaveBeenCalledOnce()
  })

  it('共享发布扫描只收到缺口并且跟踪读取失败时，仍刷新已提交的检查状态', async () => {
    const { store, storyId } = trackedProduct()
    vi.mocked(fetchSource).mockResolvedValueOnce({
      ok: true, ms: 1, items: [], releaseScan: { records: [], historyWarning: 'HTTP 503' }
    })
    const onSourcesUpdated = () => {
      vi.spyOn(store.stories, 'list').mockImplementationOnce(() => { throw new Error('跟踪暂不可读') })
    }
    await runDaily(store, { ...local, onSourcesUpdated }, { topicId: 'ai', now: now + 1 })
    expect(store.stories.releaseStatus('claude-code')?.historyWarning).toBe('HTTP 503')
    expect(store.stories.get(storyId)?.check).toBeUndefined()
    expect(send.mock.calls).toEqual([['stories:updated']])
    expect(showNotification).not.toHaveBeenCalled()
  })

  it.each([true, false])('评论写入失败后原批至多重试一次，独立跟踪照常送达 · 是否恢复 %s', async (recover) => {
    const { store, run } = setup(0)
    const query = 'Orbit 计划支持自托管 SAML 登录'
    store.chat.create({ id: 'thread', title: query, topicId: 'ai', scope: 'item', itemId: 'orbit',
      model: 'demo', createdAt: now, updatedAt: now, archived: false })
    for (const id of ['bad', 'healthy']) {
      store.stories.create({ id, title: query, query, status: 'active', aliases: ['Orbit'], topicId: 'ai',
        threadId: id === 'bad' ? 'thread' : undefined, watch: { mode: 'progress' },
        createdAt: now, updatedAt: now, missCount: 0 })
    }
    const fail = () => { throw new Error('写入失败') }
    const writes = vi.spyOn(store.chat, 'addMessage')
    if (recover) writes.mockImplementationOnce(fail)
    else writes.mockImplementation(fail)
    vi.mocked(fetchSource).mockResolvedValueOnce({ ok: true, ms: 1, items: [
      { title: 'Orbit 3.8 自托管正式版已支持 SAML 登录', url: 'https://example.org/release' }
    ] })
    showNotification.mockClear()
    await run(1, local)
    expect(writes).toHaveBeenCalledTimes(2)
    expect(store.stories.updates('healthy')).toHaveLength(1)
    expect(store.stories.updates('bad')).toHaveLength(recover ? 1 : 0)
    expect(store.chat.messages('thread')).toHaveLength(recover ? 1 : 0)
    expect(showNotification).toHaveBeenCalledTimes(recover ? 2 : 1)
    store.close()
  })

  it('同一链接变更摘要、修改标题及原样重抓，按真实采集生成的 ID 持续对照', async () => {
    const { store, run } = setup(0)
    const url = 'https://example.org/notes'
    const collect = async (offset: number, title: string, summary: string) => {
      vi.mocked(fetchSource).mockResolvedValueOnce({ ok: true, ms: 1, items: [{ title, summary, url }] })
      const outcome = await run(offset, local)
      return outcome.collect.items[0]!.id
    }
    const title = 'Orbit 自托管 SAML 登录公告'
    const itemId = await collect(0, title, '仅开放测试')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 1)
    const { storyId } = startWatch(store, { topicId: 'ai', itemId, watch: { mode: 'progress' } })
    clock.mockRestore()
    expect(await collect(2, title, '自托管正式版已支持 SAML')).toBe(itemId)
    const published = store.stories.summaries()[0]!.pending[0]!
    expect(published.kind).toBe('progress')
    expect(store.stories.markUpdateRead(published)).toBe(true)
    const correction = 'Orbit 官方撤回自托管 SAML 登录公告'
    const updatedId = await collect(3, correction, '')
    expect(updatedId).not.toBe(itemId)
    await collect(4, correction, '')
    expect(store.stories.summaries()[0]).toMatchObject({
      pendingCount: 1, pending: [{ kind: 'correction', evidence: { itemId: updatedId } }]
    })
    expect(store.stories.updates(storyId!)).toMatchObject([
      { kind: 'correction', evidence: { itemId: updatedId, url } },
      { kind: 'progress', previous: expect.stringContaining('仅开放测试'), evidence: { itemId, url } }
    ])
  })

  it('同一批次的发布与撤回即使标题高度相似也要分别入库，跟踪收到更正', async () => {
    const { store, run } = setup(0)
    store.stories.create({
      id: 'orbit', title: 'Orbit', query: 'Orbit 计划支持自托管 SAML 登录', aliases: ['Orbit'],
      watch: { mode: 'condition', condition: '自托管正式版支持 SAML' },
      topicId: 'ai', status: 'active', createdAt: now, updatedAt: now, missCount: 0
    })
    const release = 'Orbit 3.8 自托管正式版已支持 SAML 登录'
    const correction = 'Orbit 3.8 自托管正式版撤回支持 SAML 登录'
    vi.mocked(fetchSource).mockResolvedValueOnce({
      ok: true, ms: 1, items: [
        { title: release, url: 'https://example.org/release', publishedAt: now + 1 },
        { title: correction, url: 'https://example.org/correction', publishedAt: now + 2 }
      ]
    })
    const outcome = await run(3, local)
    expect(outcome.collect.nKept).toBe(2)
    expect(store.stories.updates('orbit')).toMatchObject([
      { kind: 'correction', previous: release, evidence: { title: correction } },
      { kind: 'condition', evidence: { title: release } }
    ])
  })

  it.each([
    { reversed: false, sameUrl: false }, { reversed: true, sameUrl: false },
    { reversed: false, sameUrl: true }, { reversed: true, sameUrl: true }
  ])('跟踪保留被简报合并的同标题更正，倒序 $reversed、同地址 $sameUrl', async ({ reversed, sameUrl }) => {
    const { store, run } = setup(0, true)
    store.stories.create({
      id: 'orbit', title: 'Orbit', query: 'Orbit 计划支持自托管 SAML 登录', aliases: ['Orbit'],
      watch: { mode: 'condition', condition: '自托管正式版支持 SAML' },
      topicId: 'ai', status: 'active', createdAt: now, updatedAt: now, missCount: 0
    })
    const correction = '官方撤回自托管 SAML 正式发布公告'
    vi.mocked(fetchSource).mockImplementation(async ({ id }) => {
      if ((id === 'p') === reversed) await Promise.resolve()
      const title = 'Orbit 3.8 自托管 SAML 登录公告'
      const summary = id === 'p' ? '已正式发布' : correction
      const url = 'https://example.org/' + (sameUrl ? 'same' : id)
      return { ok: true, ms: 1, items: [{ title, summary, url, publishedAt: now + 1 }] }
    })
    for (const offset of [2, 3]) {
      const { collect } = await run(offset, local)
      expect(collect.nKept).toBe(1)
      expect(store.stories.updates('orbit')[0]).toMatchObject({
        kind: 'correction', at: now + 2, evidence: { summary: correction, sourceName: '来源r' }
      })
    }
  })

  it('重写时按当前主题合并，另一主题的同标题材料不应被全局隐藏', async () => {
    const { store, run } = setup(0, true)
    store.topics.upsert({ ...store.topics.get('ai')!, id: 'other', name: '另一主题' })
    store.topics.setSources('other', ['r'])
    vi.mocked(fetchSource).mockImplementation(async ({ id }) => ({
      ok: true, ms: 1, items: [{ title: 'Orbit 自托管正式版发布', url: 'https://example.org/' + id }]
    }))
    await run(1, local)
    expect(collectReusableItems(store, 'ai', now + 2).items).toHaveLength(1)
    expect(collectReusableItems(store, 'other', now + 2).items).toMatchObject([{ sourceId: 'r' }])
  })

  it('采集中途开启跟踪，首次返回的进展提醒一次，跟踪前的旧内容重抓保持静默', async () => {
    const { store, run } = setup(0)
    const seed = { url: 'https://example.org/base', title: 'Orbit 计划支持自托管 SAML 登录' }
    const old = { url: 'https://example.org/old', title: 'Orbit 3.7 自托管正式版已支持 SAML 登录' }
    const news = { url: 'https://example.org/new', title: 'Orbit 3.8 自托管正式版已支持 SAML 登录' }
    vi.mocked(fetchSource).mockResolvedValueOnce({ ok: true, ms: 1, items: [seed, old] })
    const { collect } = await run(0, local)
    const itemId = collect.items.find((i) => i.url === seed.url)!.id
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 1)
    let storyId: string | undefined
    try {
      vi.mocked(fetchSource).mockImplementation(async () => {
        if (!storyId) {
          clock.mockReturnValue(now + 2)
          storyId = startWatch(store, { topicId: 'ai', itemId, watch: { mode: 'progress' } }).storyId
          clock.mockReturnValue(now + 3)
        }
        return { ok: true, ms: 1, items: [old, news] }
      })
      for (const offset of [1, 4, 5]) {
        clock.mockReturnValue(now + offset)
        await runDaily(store, local, { topicId: 'ai' })
        expect(store.stories.updates(storyId!)).toMatchObject([{ at: now + 3, evidence: { title: news.title } }])
      }
    } finally {
      clock.mockRestore()
    }
  })

  it('导入来源配置不替代检查，下一次采集与全部失败都保留真实覆盖状态', async () => {
    const { store, run } = setup(1)
    const { collect } = await run(0, local)
    const itemId = collect.items[0]!.id
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 1)
    try {
      const id = startWatch(store, { topicId: 'ai', itemId, watch: { mode: 'progress' } }).storyId!
      const status = () => store.stories.get(id)!
      await run(2, local)
      expect(status().check).toMatchObject({ at: now + 2, verifiedAt: now + 2, covered: 1 })
      const pack = parsePack({
        format: 'meerkat/source-pack', version: 1,
        sources: [{ id: 'new', name: '新来源', kind: 'rss', url: 'https://example.org/feed', tier: 1, bucketHint: 'product' }],
        topics: [{ ...store.topics.get('ai')!, sources: ['new'] }]
      })
      applyImport(store, pack, now + 3)
      expect(status().check?.at).toBe(now + 2)
      await run(4, local)
      expect(status().coverageWarning).toContain('来源p')
      expect(status().check).toMatchObject({ at: now + 4, verifiedAt: now + 2, covered: 0, outcome: 'unverified' })
      store.topics.setSources('ai', ['p'])
      vi.mocked(fetchSource).mockResolvedValueOnce({ ok: false, ms: 1, error: '超时' })
      await expect(run(5, local)).rejects.toThrow('所有信息源采集失败')
      expect(status().check).toMatchObject({ at: now + 5, verifiedAt: now + 2, outcome: 'unverified' })
      await run(6, local)
      expect(status().coverageWarning).toBeUndefined()
      expect(status().check?.verifiedAt).toBe(now + 6)
    } finally {
      clock.mockRestore()
      store.close()
    }
  })

  it('采集失败不会声称没有进展，恢复后即使保留今日稿也会记录跟踪进展', async () => {
    const { store, run } = setup(5)
    await run(0, local)
    store.stories.create({
      id: 'progress', title: 'Orbit', query: 'Orbit 计划支持自托管 SAML 登录', aliases: ['Orbit'],
      watch: { mode: 'condition', condition: '自托管正式版支持 SAML' },
      topicId: 'ai', status: 'active', createdAt: now + 1, updatedAt: now + 1, missCount: 0
    })
    vi.mocked(fetchSource).mockResolvedValueOnce({ ok: false, error: '超时', ms: 1 })
    const onSourcesUpdated = vi.fn(() => store.sources.get('p')?.failStreak)
    await expect(run(2, { ...local, onSourcesUpdated })).rejects.toThrow('所有信息源采集失败')
    expect(onSourcesUpdated).toHaveReturnedWith(1)
    expect(store.stories.get('progress')?.coverageWarning).toContain('来源p')
    vi.mocked(fetchSource).mockResolvedValueOnce({
      ok: true, ms: 1, items: [{ title: 'Orbit 3.8 自托管正式版已支持 SAML 登录', url: 'https://example.org/orbit', publishedAt: now + 3 }]
    })
    expect((await run(3, local)).save.write).toBe(false)
    expect(store.stories.get('progress')?.coverageWarning).toBeUndefined()
    expect(store.stories.updates('progress')).toMatchObject([{ kind: 'condition' }])
    const summary = () => store.stories.summaries().find(s => s.id === 'progress')!
    expect(summary()).toMatchObject({ pendingCount: 1, pending: [{ kind: 'condition' }] })
    const pending = summary().pending
    expect((await recomposeDaily(store, local, { now: now + 4, topicId: 'ai' })).save.write).toBe(true)
    expect(summary().pending).toEqual(pending)
  })

  it.each([[5, 1], [2, 1], [1, 4], [4, 3]])(
    '同日先发布 %i 条再采集到 %i 条，保护当日稿和标记，允许主动重写',
    async (initial, extra) => {
      const { store, setCount, run } = setup(initial)
      const first = await run(0, local)
      const original = store.briefs.latest('ai')!
      const ids = store.items.briefedIds(0, 'ai')
      expect(first.markedBriefed).toBe(initial)
      expect(ids.size).toBe(initial)
      expect(readTrace(original.irJson).cited).toHaveLength(initial)

      setCount(initial + extra)
      const update = await run(1, local)
      expect(update.save.write).toBe(false)
      expect(update.notice).toContain('新增 ' + extra + ' 条')
      expect(update.markedBriefed).toBe(0)
      expect(update.delivery).toBeUndefined()
      expect(store.briefs.latest('ai')).toEqual(original)
      expect(store.items.briefedIds(0, 'ai')).toEqual(ids)

      const rewrite = await recomposeDaily(store, local, { now: now + 2, topicId: 'ai' })
      expect(rewrite.save.write).toBe(true)
      const saved = store.briefs.latest('ai')!
      expect(parseBrief(saved.markdown).sections.flatMap(s => s.items)).toHaveLength(initial + extra)
      expect(readTrace(saved.irJson).cited).toHaveLength(initial + extra)
      expect(store.items.briefedIds(0, 'ai').size).toBe(initial + extra)
    }
  )

  it('当天仅有无新增结论时，允许新的本地聚合稿发布', async () => {
    const { run, store, setCount } = setup(0)
    expect((await run(0, local)).noChange).toBe(true)
    setCount(4)
    const next = await run(1, local)
    expect(next.save.write).toBe(true)
    expect(next.delivery?.markdown).toContain(products[0])
    expect(store.items.briefedIds(0, 'ai').size).toBe(4)
  })

  it.each([true, false])('没有类型字段的旧聚合稿也能区分已发布和拒稿预览（已发布 %s）', async (published) => {
    const { store, run, reply } = setup(5)
    reply('无有效引用')
    await run(0, published ? local : deps)
    const old = store.briefs.latest('ai')!
    const trace = readTrace(old.irJson)
    delete trace.kind
    store.briefs.save({ ...old, irJson: JSON.stringify(trace) })
    reply(card(1))
    const result = await run(1)
    expect(result.save.write).toBe(!published)
    expect(store.briefs.latest('ai')?.model).toBe(published ? 'none' : 'test')
    expect(store.items.briefedIds(0, 'ai').size).toBe(published ? 5 : 1)
  })

  it('同日换一批报道也不能删除已经发表的正文，不浪费模型调用', async () => {
    const { run, store, setCount, reply } = setup(1)
    await run()
    const before = store.briefs.latest('ai')
    setCount(5)
    reply(card(2))
    vi.mocked(createProviderInstance).mockClear()
    const update = await run(1)
    expect(update.save.write).toBe(false)
    expect(createProviderInstance).not.toHaveBeenCalled()
    expect(update.notice).toContain('新增 4 条')
    expect(store.briefs.latest('ai')).toEqual(before)
    expect(store.items.briefedIds(0, 'ai').size).toBe(1)
    expect(update.delivery).toBeUndefined()
  })

  it('定时任务不发送被拒的首稿，部分失败时通知和两种交付共享覆盖说明', async () => {
    const rejected = setup(4)
    rejected.reply('无引用')
    const configured = vi.spyOn(push, 'readPushConfig').mockReturnValue({ enabled: true, platform: 'slack', webhookUrl: 'https://example.org/hook' })
    const sendPush = vi.spyOn(push, 'sendPush').mockResolvedValue({ ok: true })
    const sendMail = vi.spyOn(email, 'sendEmail').mockResolvedValue({ ok: true })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    async function scheduled({ store, run }: ReturnType<typeof setup>) {
      markOnboardingComplete(store)
      for (const t of store.topics.list()) {
        store.topics.upsert({ ...t, enabled: t.id === 'ai', hour: new Date(now).getHours(), minute: 0 })
      }
      email.saveEmailConfig(store, { enabled: true, host: 'smtp.invalid', user: 'a@b.org', from: '', to: 'b@b.org', port: 465, secure: true })
      const scheduler = new Scheduler({ store, runOnce: (_, _signal, onPublished) => run(0, { ...deps, onPublished }), getWindow: () => null, showWindow: () => {} })
      await scheduler['tick']()
      return store.deliveries.list()
    }
    try {
      expect(await scheduled(rejected)).toHaveLength(0)
      expect(sendPush).not.toHaveBeenCalled()
      expect(sendMail).not.toHaveBeenCalled()
      expect(showNotification).toHaveBeenLastCalledWith(expect.stringContaining('链接'))
      const receipts = await scheduled(setup(1, false, 9))
      expect(receipts.map(r => r.state)).toEqual(['accepted', 'accepted'])
      const body = showNotification.mock.lastCall![0]
      expect(body).toContain('9 个信息源抓取失败')
      expect(sendPush).toHaveBeenCalledTimes(1)
      expect(sendMail).toHaveBeenCalledTimes(1)
      for (const text of [sendPush.mock.lastCall![1], sendMail.mock.lastCall![2].text]) {
        expect(text).toContain(body)
        expect(text).not.toContain('本期简报没有新条目')
      }
    } finally {
      configured.mockRestore()
      clock.mockRestore()
      sendPush.mockRestore()
      sendMail.mockRestore()
    }
  })

  it('主动重写引用失配时拒绝替换当天好稿，不补标、不重发', async () => {
    const { store, reply, run, rewrite } = setup(5)
    expect((await run()).markedBriefed).toBe(1)
    const saved = store.briefs.latest('ai')
    reply('[编造](https://example.org/missing)')
    const result = await rewrite()
    expect(result.save.write).toBe(false)
    expect(result.notice).toContain('链接')
    expect(result.delivery).toBeUndefined()
    expect(store.briefs.latest('ai')).toEqual(saved)
    expect(store.items.briefedIds(0, 'ai').size).toBe(1)
  })

  it.each([
    'https://example.org/p1',
    '[单独的链接](https://example.org/p1)',
    '## 三句话速览\n1. [仅见于速览](https://example.org/p1)'
  ])('只有合法网址、没有正文卡片时保留当天好稿且不回填、不发送（%s）', async (body) => {
    const { store, reply, run, rewrite } = setup(5)
    const first = await run()
    const saved = store.briefs.latest('ai')!
    const marked = store.items.briefedIds(0, 'ai')
    expect(first.delivery?.markdown).toBe(saved.markdown)
    expect(parseBrief(saved.markdown).sections[0]?.items).toHaveLength(1)
    reply(body)
    const next = await rewrite()
    expect(next.save.write).toBe(false)
    expect(next.notice).toContain('保留')
    expect(next.markedBriefed).toBe(0)
    expect(next.delivery).toBeUndefined()
    expect(store.briefs.latest('ai')).toEqual(saved)
    expect(store.items.briefedIds(0, 'ai')).toEqual(marked)
  })

  it('首稿只含合法网址时仅展示本地素材，重试可发布有证据的卡片', async () => {
    const { store, reply, run } = setup(5)
    reply('https://example.org/p0')
    const first = await run()
    expect(first.delivery).toBeUndefined()
    expect(first.markedBriefed).toBe(0)
    expect(store.items.briefedIds(0, 'ai').size).toBe(0)
    const fallback = store.briefs.latest('ai')!
    expect(fallback.markdown).toContain(products[0])
    expect(readTrace(fallback.irJson).notice).toContain('未发送')
    reply(card(1))
    const retry = await run(1)
    expect(retry.markedBriefed).toBe(1)
    expect(retry.delivery?.markdown).toContain(card(1))
  })

  it('单张缺来源的卡片会阻止整期发送，修正后可重试，后续拒稿不覆盖旧稿', async () => {
    const { store, reply, run, rewrite } = setup(4)
    const missing = card(0) + '\n- **用户破亿** 统计日期未说明。'
    reply(missing)
    const first = await run()
    expect(first.linkCheck).toMatchObject({ good: 1, total: 1 })
    expect(first.briefKind).toBe('preview')
    expect(first.delivery).toBeUndefined()
    expect(first.markedBriefed).toBe(0)
    expect(first.notice).toMatch(/正文第 2 条.*来源/)
    expect(store.briefs.latest('ai')?.markdown).not.toContain('用户破亿')
    expect(store.items.briefedIds(0, 'ai').size).toBe(0)
    reply(card(0) + '\n' + card(1))
    expect(await run(1)).toMatchObject({ markedBriefed: 2, briefKind: 'model' })
    const published = store.briefs.latest('ai')
    reply(missing)
    const result = await rewrite()
    expect(result.delivery).toBeUndefined()
    expect(result.save.write).toBe(false)
    expect(result.briefKind).toBeUndefined()
    expect(store.briefs.latest('ai')).toEqual(published)
    expect(store.items.briefedIds(0, 'ai').size).toBe(2)
  })

  it('首稿被拒时仅本地展示原始素材，下次可以重试', async () => {
    const { store, reply, run } = setup(4)
    reply('模型空壳')
    const result = await run()
    expect(result.degraded).toBe(true)
    expect(result.delivery).toBeUndefined()
    expect(result.markedBriefed).toBe(0)
    const saved = store.briefs.latest('ai')!
    expect(saved.markdown).toContain(products[0])
    expect(saved.markdown).not.toContain('模型空壳')
    expect(readTrace(saved.irJson).notice).toContain('链接')
    reply(card(1))
    expect((await run(1)).markedBriefed).toBe(1)
  })

  it('模型响应为空时保留原始素材，不对外发送', async () => {
    const { run, reply } = setup(5)
    reply('   ')
    const out = await run()
    expect(out.notice).toContain('正文')
    expect(out.delivery).toBeUndefined()
    expect(out.markedBriefed).toBe(0)
  })

  it('一条简讯的最后一张卡片不混入编辑说明分隔线', async () => {
    const { store, run } = setup(1)
    await run()
    const brief = parseBrief(store.briefs.latest('ai')!.markdown)
    expect(brief.sections[0]!.items[0]!.body).toBe('')
  })

  it('当天已有好稿时仍告知简讯的标题、来源，保留原稿和下次选材资格', async () => {
    const { run, store } = setup(3)
    await run()
    const before = store.briefs.latest('ai')
    const followup = await run(1)
    expect(store.briefs.latest('ai')).toEqual(before)
    expect(followup.markedBriefed).toBe(0)
    expect(followup.notice).toContain(products[1])
    expect(followup.notice).toContain('来源p')
  })

  it('写入已推送记录失败时，简报与记录一起回滚', async () => {
    const { store, run } = setup(3)
    vi.spyOn(store.items, 'markBriefed').mockImplementation(() => { throw new Error('写入失败') })
    await expect(run()).rejects.toThrow('写入失败')
    expect(store.briefs.latest('ai')).toBeUndefined()
  })

  it.each([true, false])('先过滤再限额，研究板块不被挤掉（只选研究 %s）', async (onlyResearch) => {
    const { store, run, reply } = setup(10, true)
    const selectionPolicy = resolveSelectionPolicy({ maxItems: 10, ...(onlyResearch ? { buckets: ['research'] } : {}) })
    store.topics.upsert({ ...store.topics.get('ai')!, selectionPolicy })
    if (!onlyResearch) {
      reply(products.map((_, i) => card(i)).join('\n'))
      // 前一天已推送的产品不能挤占今天的选材额度。
      await run()
    }
    reply('- **研究**\n  [研究](https://example.org/r0)')
    const out = await run(onlyResearch ? 1 : 86_400_000)
    expect(store.items.since(0)).toHaveLength(14)
    expect(out.markedBriefed).toBe(1)
    expect(readTrace(store.briefs.latest('ai')!.irJson).candidates).toBe(4)
  })

  it.each([0, 1, 2, 3])('9/10 个来源失败，%i 条候选时各渠道均说明覆盖范围', async (n) => {
    const { store, run } = setup(n, false, 9)
    const out = await run()
    const brief = store.briefs.latest('ai')!
    expect(out.noChange).toBe(false)
    expect(out.briefKind).toBe(readTrace(brief.irJson).kind)
    expect(out.notice).toContain('9 个信息源抓取失败')
    expect(readTrace(brief.irJson).notice).toBe(out.notice)
    const push = buildPushText('主题', brief.date, brief.markdown, out)
    const email = buildEmailMessage('主题', brief.date, brief.markdown, out)
    for (const text of [push, email.subject + email.text]) {
      expect(text).toContain(out.notice)
      expect(text).not.toMatch(/无变化|没有值得改变判断|本期简报没有新条目/)
      if (n === 2) expect(text).toContain('https://example.org/p1')
    }
  })

  it.each([1, 2])('%i 条新候选直接列标题和来源，只有下一次零条才可说无新增', async (n) => {
    const { store, run } = setup(n)
    const out = await run()
    expect(out.noChange).toBe(false)
    expect(out.markedBriefed).toBe(n)
    const saved = store.briefs.latest('ai')!
    expect(saved.markdown).toContain(products[0])
    expect(saved.markdown).toContain('[来源p](https://example.org/p0)')
    const retained = await run(1)
    expect(retained.save.write).toBe(false)
    expect(retained.notice).toContain('本次采集没有可新增的简报条目')
    expect(store.briefs.latest('ai')).toEqual(saved)
  })

  it('全部成功且没有新候选时才给出无新增结论', async () => {
    expect((await setup(0).run()).noChange).toBe(true)
  })
})
