import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, dialog, safeStorage } from 'electron'
import Database from 'better-sqlite3'
import { LATEST_VERSION } from '../src/adapters/store-sqlite/schema'
import { MAX_TOPIC_SOURCES } from '../src/app/topics'
import type { ProductHistoryEntry, ProductPreview, ReleaseRecord } from '../src/core/domain/product'
import type { Source } from '../src/core/domain/types'

/**
 * IPC 边界测试。
 *
 * 这里不测业务逻辑（那些在 app/core 里已经有测试），只测一件事：
 * **renderer 传进来的东西不可信时，handler 必须返回结构化失败，而不是抛异常或写坏数据**。
 *
 * 做法是 mock 掉 electron，把 ipcMain.handle 注册的 handler 抓进一张表里直接调用——
 * 这样测的就是真实的 handler（含 zod 校验、错误文案、store 读写），
 * 而不是另写一份"和 handler 长得一样"的校验函数。
 */
const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))

vi.mock('electron', () => {
  class FakeTray {
    setToolTip(): void {}
    setContextMenu(): void {}
    on(): void {}
    destroy(): void {}
    getBounds(): { x: number; y: number; width: number; height: number } {
      return { x: 0, y: 0, width: 16, height: 16 }
    }
  }
  class FakeWindow {
    static getAllWindows(): unknown[] {
      return []
    }
  }
  return {
    app: {
      getVersion: () => '0.0.1-test',
      getPath: () => dir,
      getAppPath: () => dir,
      isPackaged: false,
      on: () => {},
      once: () => {},
      whenReady: () => Promise.resolve(),
      quit: () => {},
      exit: () => {}
    },
    ipcMain: {
      handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn),
      on: () => {}
    },
    BrowserWindow: FakeWindow,
    Tray: FakeTray,
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
    Notification: class {
      static isSupported(): boolean {
        return true
      }
      show(): void {}
    },
    nativeImage: {
      createFromPath: () => ({ isEmpty: () => true, resize: () => ({ isEmpty: () => true }) }),
      createEmpty: () => ({ isEmpty: () => true })
    },
    shell: { openExternal: async () => {}, showItemInFolder: () => {}, openPath: async () => '' },
    net: {
      fetch: async () => ({ ok: false, status: 404, json: async () => ({}) })
    },
    clipboard: { writeText: () => {} },
    dialog: {
      showSaveDialog: async () => ({ canceled: true }),
      showOpenDialog: async () => ({ canceled: true, filePaths: [] })
    },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 800 } }) },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (s: string) => Buffer.from(s),
      decryptString: (s: Buffer) => s.toString()
    }
  }
})

const dir = mkdtempSync(join(tmpdir(), 'meerkat-ipc-'))

// Load the IPC module after the mock's profile directory is available.
const { initStore, registerIpc, closeStore, getStore } = await import('../src/main/ipc')
const { beginRun, endRun, resetRunControl } = await import('../src/main/run-control')

/** 直接调用 handler，第一个参数是 IpcMainInvokeEvent，这里给个最小替身 */
function call(name: string, ...args: unknown[]): any {
  const fn = handlers.get(name)
  if (!fn) throw new Error(`handler 未注册: ${name}`)
  return fn({ sender: { isDestroyed: () => true, send: () => {} } }, ...args)
}

beforeAll(() => {
  initStore(join(dir, 'test.db'))
  registerIpc()
})

afterAll(() => {
  closeStore()
  rmSync(dir, { recursive: true, force: true })
})

describe('周回顾与视频归属边界', () => {
  it('周回顾通过独立入口返回整个业务周快照', () => {
    expect(call('review:week')).toMatchObject({ decisions: [], eventNotes: [], briefCount: 0, activeDays: 0 })
  })

  it('列表与缓存均要核对归属，错配在请求字幕或模型前拦截', async () => {
    const youtube = await import('../src/adapters/youtube/creator')
    const mocked = vi.spyOn(youtube, 'fetchCreatorVideos').mockImplementation(async (id) => [
      { videoId: id + '001', title: '视频' + id, url: 'https://youtube.com/watch?v=' + id + '001' }
    ])
    const store = getStore()!
    const creators = ['ca', 'cb']
    try {
      for (const id of creators) {
        store.videos.upsertCreator({ id, channelId: id, name: '博主' + id, createdAt: 1, updatedAt: 1 })
        const list = await call('videos:list', id)
        expect(list.videos[0]).toMatchObject({ creatorId: id, videoId: id + '001' })
      }
      const report = {
        id: 'r1', videoId: 'ca001', creatorId: 'ca', title: '视频甲', url: 'https://youtube.com/watch?v=ca001',
        transcriptMd: '字幕', summaryMd: '摘要', createdAt: 1, updatedAt: 1, model: 'test'
      }
      store.videos.saveReport(report)
      const pair = { creatorId: 'ca', videoId: 'ca001' }
      expect(await call('videos:generate', pair)).toMatchObject({ ok: true, report: { creatorId: 'ca' } })
      expect(await call('videos:generate', { ...report, creatorId: 'cb' })).toMatchObject({ ok: false, error: expect.stringContaining('归属') })
      expect(await call('videos:generate', { ...pair, videoId: 'cb001' })).toMatchObject({ ok: false, error: expect.stringContaining('归属') })
      store.videos.saveReport({ ...report, id: 'r2', videoId: 'cb001' })
      expect(await call('videos:generate', { creatorId: 'cb', videoId: 'cb001' })).toMatchObject({ ok: false, error: expect.stringContaining('归属') })
      expect(mocked).toHaveBeenCalledTimes(2)
    } finally {
      mocked.mockRestore()
      for (const id of creators) store.videos.removeCreator(id)
    }
  })
})

describe('IPC：领域与主题的两层结构', () => {
  it('默认领域存在，且主题都挂在它下面', () => {
    const list = call('domains:list') as Array<{ id: string; name: string; topicCount: number }>
    expect(list.map((d) => d.id)).toEqual(['ai'])
    expect(list[0]!.name).toBe('AI')
    expect(list[0]!.topicCount).toBeGreaterThanOrEqual(1)
    const topics = call('topics:list') as Array<{ id: string; domainId: string }>
    expect(topics.every((t) => t.domainId === 'ai')).toBe(true)
    expect(topics.some((t) => t.id === 'hn')).toBe(true)
    expect(call('topics:sourceIds', 'hn')).toEqual(['hn'])
  })

  it('领域名不能重复', () => {
    expect(call('domains:create', { name: 'AI' })).toEqual({ ok: false, error: '领域名重复' })
  })

  it('建主题时领域必须存在', () => {
    expect(call('topics:create', { id: 'x1', name: 'X', domainId: 'nope' })).toEqual({
      ok: false,
      error: '领域不存在'
    })
  })

  it('sources:recommend 非法入参返回空数组，合法入参返回候选列表', () => {
    expect(call('sources:recommend', 'nope')).toEqual([])
    const list = call('sources:recommend', { topicId: 'ai', limit: 3 }) as unknown[]
    expect(Array.isArray(list)).toBe(true)
    expect(list.length).toBeLessThanOrEqual(3)
  })

  it('update:current 返回版本；没有缓存时 latest 为 null；检查失败给可读原因', async () => {
    expect(call('update:current')).toBe('0.0.1-test')
    expect(call('update:latest')).toBeNull()
    const r = (await call('update:check')) as { ok: boolean; error?: string }
    expect(r.ok).toBe(false)
    expect(r.error).toContain('找不到 Release')
  })

  it('update:latest 按当前版本重算缓存，升级后不再提示同一版本', () => {
    const store = getStore()!
    store.settings.set('update.cached', {
      ok: true,
      current: '0.0.0-old',
      latest: 'v0.0.1-test',
      hasUpdate: true,
      url: 'https://github.com/husleng24/meerkat/releases/tag/v0.0.1-test'
    })
    try {
      expect(call('update:latest')).toMatchObject({
        current: '0.0.1-test',
        hasUpdate: false,
        latest: 'v0.0.1-test'
      })
      store.settings.set('update.cached', {
        ok: true,
        current: '0.0.0-old',
        latest: 'v9.9.9',
        hasUpdate: true
      })
      expect(call('update:latest')).toMatchObject({ current: '0.0.1-test', hasUpdate: true })
    } finally {
      store.settings.set('update.cached', null)
    }
  })

  it('update:open 只接受本仓库的 Release 链接', async () => {
    expect(await call('update:open', 'https://example.com/evil')).toEqual({
      ok: false,
      error: '不支持的地址'
    })
    expect(await call('update:open', 'not-a-url')).toEqual({ ok: false, error: '参数非法' })
    expect(await call('update:open', 'https://github.com/husleng24/meerkat/releases/tag/v0.2.0')).toEqual({
      ok: true
    })
    expect(
      await call(
        'update:open',
        'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-arm64.dmg'
      )
    ).toEqual({ ok: true })
  })

  it('stats:overview 返回全局计数与 schema 版本', () => {
    const r = call('stats:overview') as Record<string, number>
    for (const key of ['items', 'briefs', 'read', 'saved', 'failingSources', 'totalSources', 'schemaVersion']) {
      expect(typeof r[key], key).toBe('number')
    }
    expect(r.schemaVersion).toBe(LATEST_VERSION)
  })

  it('sources:exportPack 取消保存时不写文件', async () => {
    const r = (await call('sources:exportPack', { scope: 'all' })) as { ok: boolean; canceled?: boolean }
    expect(r).toEqual({ ok: false, canceled: true })
  })

  it('旧库频道重复时在选择保存路径前提示两条记录和保留主题归属的办法', async () => {
    const { sources } = getStore()!
    const channel = {
      kind: 'youtube', tier: 2, bucketHint: 'video', channelId: 'UC' + 'k'.repeat(22),
      enabled: true, failStreak: 0
    } as const
    sources.upsert({ ...channel, id: 'old-channel', name: '旧频道' })
    sources.upsert({ ...channel, id: 'alias', name: '别名频道' })
    const dialogSpy = vi.spyOn(dialog, 'showSaveDialog')
    try {
      const result = await call('sources:exportPack', { scope: 'all' })
      expect(result.ok).toBe(false)
      expect(result.error).toContain('频道重复')
      expect(result.error).toContain('旧频道')
      expect(result.error).toContain('别名频道')
      expect(result.error).toContain('主题')
      expect(dialogSpy).not.toHaveBeenCalled()
    } finally {
      dialogSpy.mockRestore()
      sources.remove('alias')
      sources.remove('old-channel')
    }
  })

  it('导出前按 UTF-8 字节数检查导入上限，避免保存后无法恢复', async () => {
    const { sources, topics } = getStore()!
    const records = Array.from({ length: 200 }, (_, i) => ({
      id: '源'.repeat(72) + i, name: '订阅' + i, kind: 'rss', tier: 2, bucketHint: 'product',
      url: 'https://example.org/' + i, enabled: true, failStreak: 0
    } as const))
    const subscriptions = vi.spyOn(sources, 'list').mockReturnValue(records)
    const template = topics.get('ai')!
    const selected = vi.spyOn(topics, 'list').mockReturnValue(Array.from({ length: 50 }, (_, i) => ({
      ...template, id: 't' + i, name: '主题' + i
    })))
    const ids = vi.spyOn(topics, 'sourceIds').mockReturnValue(records.map((s) => s.id))
    const save = vi.spyOn(dialog, 'showSaveDialog')
    try {
      expect(await call('sources:exportPack', { scope: 'all' })).toMatchObject({
        ok: false, error: expect.stringContaining('2 MB')
      })
      expect(save).not.toHaveBeenCalled()
    } finally {
      for (const spy of [subscriptions, selected, ids, save]) spy.mockRestore()
    }
  })

  it('sources:importPack 取消打开时安全返回', async () => {
    expect(await call('sources:importPack')).toEqual({ ok: false, canceled: true })
  })

  it('sources:exportPack 写出可再解析的 JSON', async () => {
    const file = join(dir, 'export.json')
    const d = dialog as unknown as {
      showSaveDialog: () => Promise<{ canceled: boolean; filePath?: string }>
    }
    const original = d.showSaveDialog
    d.showSaveDialog = async () => ({ canceled: false, filePath: file })
    try {
      const r = (await call('sources:exportPack', { scope: 'all' })) as { ok: boolean; path?: string }
      expect(r.ok).toBe(true)
      expect(r.path).toBe(file)
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { format: string; sources: unknown[] }
      expect(raw.format).toBe('meerkat/source-pack')
      expect(Array.isArray(raw.sources)).toBe(true)
    } finally {
      d.showSaveDialog = original
    }
  })

  it('sources:importPack 读取合法包并给出计划', async () => {
    const file = join(dir, 'import.json')
    writeFileSync(
      file,
      JSON.stringify({
        format: 'meerkat/source-pack',
        version: 1,
        exportedAt: new Date(0).toISOString(),
        domains: [{ id: 'ai', name: 'AI' }],
        topics: [{ id: 'import-test', name: '导入测试', domainId: 'ai', sources: ['import-src'] }],
        sources: [
          {
            id: 'import-src',
            name: 'Import Source',
            kind: 'rss',
            url: 'https://example.com/import',
            tier: 2,
            bucketHint: 'research'
          }
        ]
      }),
      'utf8'
    )
    const d = dialog as unknown as {
      showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }>
    }
    const original = d.showOpenDialog
    d.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    try {
      const r = (await call('sources:importPack')) as {
        ok: boolean
        pack?: { format: string }
        plan?: { counts: { sources: { create: number } } }
      }
      expect(r.ok).toBe(true)
      expect(r.pack?.format).toBe('meerkat/source-pack')
      expect(r.plan?.counts.sources.create).toBe(1)
    } finally {
      d.showOpenDialog = original
    }
  })

  it('sources:applyPack 拒绝非法包且不写库', () => {
    const before = (call('sources:list') as unknown[]).length
    const r = call('sources:applyPack', { format: 'nope', version: 1 }) as { ok: boolean; error?: string }
    expect(r.ok).toBe(false)
    expect(r.error).toContain('不是 Meerkat source pack')
    expect((call('sources:list') as unknown[]).length).toBe(before)
  })

  it('领域下还有主题时不能删领域', () => {
    const r = call('domains:remove', 'ai')
    expect(r.ok).toBe(false)
    expect(r.error).toContain('还有主题')
  })
})

describe('IPC 边界：非法入参必须返回结构化失败', () => {
  it('注册了预期的 handler 集合', () => {
    for (const name of ['brief:latest', 'flags:set', 'sources:add', 'schedule:set', 'items:search', 'stats:overview', 'sources:applyPack']) {
      expect(handlers.has(name), name).toBe(true)
    }
  })

  it('最新、回看和列表统一使用成稿类型，仅无类型的旧稿按模型字段还原', () => {
    const store = getStore()!
    const topicId = 'edition-kind'
    store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '稿件类型' })
    const base = { topicId, model: 'incomplete', markdown: '# 简报', tokensIn: 0, tokensOut: 0 }
    try {
      store.briefs.save({ ...base, id: 'legacy-kind', date: '2026-12-16', createdAt: 1 })
      const irJson = JSON.stringify({ version: 1, kind: 'model', cited: [] })
      store.briefs.save({ ...base, id: 'known-kind', date: '2026-12-17', createdAt: 2, irJson })
      expect(call('brief:latest', topicId)).toMatchObject({ kind: 'model', model: 'incomplete' })
      expect(call('brief:get', { topicId, date: '2026-12-16' }).kind).toBe('incomplete')
      expect(call('brief:list', topicId)).toMatchObject([{ kind: 'model' }, { kind: 'incomplete' }])
    } finally {
      store.topics.remove(topicId)
    }
  })

  it('同一卡片跨期仍按当期引用的条目操作，旧稿精确反查，不被 2001 条高分新闻挤掉', () => {
    const store = getStore()!
    const topicId = 'card-ids'
    const now = Date.now()
    const url = 'https://example.org/original'
    const original = {
      id: 'old-item', title: '原报道', sourceId: topicId, url, summary: '', bucket: 'product' as const,
      score: 1, formulaVersion: 1, alsoIn: [], publishedAt: now - 13 * 86400_000, fetchedAt: now - 10
    }
    store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '卡片归属' })
    store.sources.upsert({ id: topicId, name: '卡片来源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    try {
      store.items.upsertMany([
        original,
        { ...original, id: 'replacement', title: '同地址更新稿', fetchedAt: now + 1 },
        { ...original, id: 'low-score', url: 'https://example.org/low', publishedAt: now },
        ...Array.from({ length: 2001 }, (_, i) => ({
          ...original, id: 'hot-' + i, score: 100, url: 'https://example.org/hot/' + i, publishedAt: now
        }))
      ])
      const irJson = JSON.stringify({
        version: 1, cited: [{ itemId: original.id, title: original.title, url, urls: [url],
          sourceName: '卡片来源', tier: 1, score: 1, alsoIn: [] }]
      })
      const base = { topicId, model: 'test', createdAt: now, tokensIn: 0, tokensOut: 0 }
      store.briefs.save({ ...base, date: '2026-12-17', id: 'legacy', markdown: '## 产品\n- **旧稿** [来源](https://example.org/low)' })
      store.briefs.save({ ...base, date: '2026-12-18', id: 'traced', markdown: '## 产品\n- **原报道** [来源](' + url + ')', irJson })
      expect(call('brief:latest', topicId).urlToIds).toEqual({ [url]: [original.id] })
      expect(call('brief:get', { topicId, date: '2026-12-17' }).urlToIds).toEqual({ 'https://example.org/low': ['low-score'] })
      const unread = () => call('topics:list').find((t: { id: string }) => t.id === topicId).unreadCount
      expect(unread()).toBe(1)
      expect(call('flags:set', { itemId: original.id, patch: { isRead: true } })).toEqual({ ok: true })
      expect(unread()).toBe(0)
    } finally {
      store.topics.remove(topicId)
      store.sources.remove(topicId)
    }
  })

  it('flags:set 拒绝非对象与空 patch', () => {
    expect(call('flags:set', 'not-an-object')).toEqual({ ok: false, error: '参数非法' })
    expect(call('flags:set', null)).toEqual({ ok: false, error: '参数非法' })
    // patch 里一个字段都没有 → refine 拦下
    expect(call('flags:set', { itemId: 'x', patch: {} })).toEqual({ ok: false, error: '参数非法' })
    // id 空串
    expect(call('flags:set', { itemId: '', patch: { isRead: true } })).toEqual({ ok: false, error: '参数非法' })
  })

  it('flags:set 合法入参但条目不存在时，报"条目不存在"而不是参数非法', () => {
    expect(call('flags:set', { itemId: 'no-such-item', patch: { isRead: true } })).toEqual({
      ok: false,
      error: '条目不存在'
    })
  })

  it('flags:get 非法入参返回空对象（界面不必处理异常）', () => {
    expect(call('flags:get', 'oops')).toEqual({})
    expect(call('flags:get', [''])).toEqual({})
  })

  it('schedule:set 拒绝越界时间与错误类型', () => {
    expect(call('schedule:set', { enabled: true, hour: 25, minute: 0 })).toEqual({
      ok: false,
      error: '参数非法'
    })
    expect(call('schedule:set', { enabled: true, hour: 8, minute: 60 })).toEqual({
      ok: false,
      error: '参数非法'
    })
    expect(call('schedule:set', { enabled: 'yes', hour: 8, minute: 0 })).toEqual({
      ok: false,
      error: '参数非法'
    })
  })

  it.each([
    ['youtube', 'UC' + 'z'.repeat(22), 'https://www.youtube.com/channel/UC' + 'z'.repeat(22), 'UC' + 'w'.repeat(22)],
    ['rss', 'https://news.example/feed', 'https://NEWS.example/feed/?utm_medium=email', 'https://news.example/other']
  ])('手工新增和编辑 %s 共用订阅判定，改名与不同订阅同名不受影响', (kind, url, alias, other) => {
    const input = { name: '订阅一', kind, tier: 2, bucketHint: 'product', url }
    const first = call('sources:add', input)
    const second = call('sources:add', { ...input, url: other })
    expect(first.ok && second.ok).toBe(true)
    const { sources } = getStore()!
    const before = sources.list()
    try {
      expect(call('sources:add', { ...input, name: '另一个名称', url: alias })).toMatchObject({
        ok: false, error: expect.stringContaining('订阅一')
      })
      expect(call('sources:update', { ...input, id: second.id, url: alias })).toMatchObject({ ok: false })
      expect(sources.list()).toEqual(before)
      expect(call('sources:update', { ...input, id: first.id, name: '改名后', url: alias })).toEqual({ ok: true })
    } finally {
      for (const s of sources.list()) {
        if (s.id === first.id || s.id === second.id || s.name === '另一个名称') sources.remove(s.id)
      }
    }
  })

  it('sources:add 与所有归属同一事务，主题失效、容量不足或写入失败时均可原样重试', () => {
    const { sources, topics } = getStore()!
    const input = { name: '新订阅', kind: 'rss', tier: 2, bucketHint: 'research', url: 'https://atomic.example/rss' }
    const before = topics.sourceIds('ai')
    const ids = Array.from({ length: 500 }, (_, i) => 'batch-' + i)
    const topicId = 'full'
    const add = (second: string) => call('sources:add', { ...input, topicIds: ['ai', second, 'ai'] })
    const original = topics.addSource.bind(topics)
    const bind = vi.spyOn(topics, 'addSource')
    try {
      expect(add('missing')).toMatchObject({ ok: false, error: expect.stringContaining('主题不存在') })
      topics.upsert({ ...topics.get('ai')!, id: topicId, name: '满员' })
      sources.upsertMany(ids.map((id) => ({
        id, name: id, kind: 'rss', tier: 2, bucketHint: 'research', url: 'https://atomic.example/' + id,
        enabled: true, failStreak: 0
      })))
      topics.setSources(topicId, ids)
      expect(add(topicId)).toMatchObject({ ok: false, error: expect.stringMatching(/满员.*500/) })
      expect(topics.sourceIds('ai')).toEqual(before)
      expect(topics.sourceIds(topicId)).toHaveLength(500)
      topics.removeSource(topicId, ids[0]!)
      bind.mockImplementationOnce(original).mockImplementationOnce(() => { throw new Error('故障') })
      expect(add(topicId)).toMatchObject({ ok: false })
      expect(topics.sourceIds('ai')).toEqual(before)
      expect(topics.sourceIds(topicId)).toHaveLength(499)
      expect(sources.list().some((s) => s.url === input.url)).toBe(false)
      const result = add(topicId)
      expect(result.ok).toBe(true)
      expect(topics.sourceIds('ai')).toEqual(expect.arrayContaining([...before, result.id]))
      expect(topics.sourceIds('ai')).toHaveLength(before.length + 1)
      expect(topics.sourceIds(topicId)).toHaveLength(500)
      expect(topics.sourceIds(topicId)).toContain(result.id)
    } finally {
      bind.mockRestore()
      topics.remove(topicId)
      for (const s of sources.list()) if (ids.includes(s.id) || s.url === input.url) sources.remove(s.id)
    }
  })

  it('sources:add 拒绝缺字段与超长名字', () => {
    expect(call('sources:add', {})).toEqual({ ok: false, error: '参数非法' })
    expect(
      call('sources:add', { name: 'x'.repeat(81), kind: 'rss', tier: 1, bucketHint: 'product' })
    ).toEqual({ ok: false, error: '参数非法' })
  })

  it('sources:remove 拒绝空 id / 非字符串', () => {
    expect(call('sources:remove', '')).toEqual({ ok: false, error: '参数非法' })
    expect(call('sources:remove', 42)).toEqual({ ok: false, error: '参数非法' })
  })

  it('永久删除来源后通知已打开的简报重新加载可操作的条目', () => {
    const store = getStore()!
    const id = 'removed-while-open'
    store.sources.upsert({ id, name: '临时来源', kind: 'rss', tier: 1, enabled: true, failStreak: 0, bucketHint: 'product' })
    store.items.upsertMany([{ id, sourceId: id, title: '已打开的卡片', url: 'https://example.org/removed',
      summary: '', bucket: 'product', score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: Date.now() }])
    const send = vi.fn(() => expect(store.items.get(id)).toBeUndefined())
    const win = { isDestroyed: () => false, webContents: { send } } as unknown as BrowserWindow
    const windows = vi.spyOn(BrowserWindow, 'getAllWindows').mockReturnValue([win])
    try {
      expect(call('sources:remove', id)).toEqual({ ok: true, action: 'delete' })
      expect(send).toHaveBeenCalledWith('brief:updated')
      expect(call('sources:remove', id).ok).toBe(false)
      expect(send).toHaveBeenCalledOnce()
    } finally {
      windows.mockRestore()
      store.sources.remove(id)
    }
  })

  it('删除预览拒绝无效编号，返回实际清除范围', () => {
    expect(call('sources:removalImpact', '')).toBeNull()
    expect(call('topics:removalImpact', 'no-such-topic')).toBeNull()
    expect(call('topics:removalImpact', 'ai')).toEqual({ briefs: 0, evaluations: 0, threads: 0, stories: 0 })
  })

  it('预览后新增判断和收藏时仍自动归档，回顾能读到原始标题、链接、日期和源名称', () => {
    const store = getStore()!
    const id = 'archive-fixture'
    const url = 'https://example.com/archive'
    const publishedAt = Date.now() - 1000
    store.sources.upsert({ id, name: '归档测试源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    try {
      store.items.upsertMany([{
        id, sourceId: id, title: '原始标题', url, publishedAt, summary: '', bucket: 'product',
        score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: Date.now()
      }])
      expect(call('sources:removalImpact', id).action).toBe('delete')
      expect(call('sources:recentTitles', id)).toEqual(['原始标题'])
      expect(call('decisions:save', { itemId: id, note: '后续核实' }).ok).toBe(true)
      store.flags.set(id, { isSaved: true })
      expect(call('sources:remove', id)).toEqual({ ok: true, action: 'archive' })
      expect(call('decisions:recent')).toContainEqual(expect.objectContaining({
        itemId: id, title: '原始标题', url, publishedAt, sourceName: '归档测试源', note: '后续核实'
      }))
      expect(call('flags:get', [id])[id].isSaved).toBe(true)
    } finally {
      store.decisions.remove(id)
      if (store.items.get(id)) store.flags.set(id, { isSaved: false })
      store.sources.remove(id)
    }
  })

  it('key:set 拒绝空值与超长值', () => {
    expect(call('key:set', '')).toEqual({ ok: false, error: '参数非法' })
    expect(call('key:set', 'k'.repeat(201))).toEqual({ ok: false, error: '参数非法' })
  })

  it('brief:get 非法日期返回 null（不是抛异常）', () => {
    expect(call('brief:get', 123)).toBeNull()
    expect(call('brief:get', 'x'.repeat(30))).toBeNull()
  })

  it.each(['sources:test', 'sources:testAll'])('%s 拒绝探测期间已改址的结果', async name => {
    const store = getStore()!
    const id = 'probe-config'
    store.sources.upsert({
      id, name: '探测', url: 'https://example.org/old', kind: 'rss',
      enabled: true, tier: 1, bucketHint: 'product', failStreak: 2
    })
    const fetch = vi.spyOn(await import('../src/adapters/sources'), 'fetchSource').mockImplementation(async s => {
      if (s.id === id) store.sources.upsert({ ...s, url: 'https://example.org/new' })
      return { ok: true, items: [], ms: 1 }
    })
    try {
      const res = await call(name, id)
      const result = name === 'sources:test' ? res : res.results.find((r: { id: string }) => r.id === id)
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining('变更') })
      expect(store.sources.get(id)?.failStreak).toBe(2)
    } finally {
      fetch.mockRestore()
      store.sources.remove(id)
    }
  })

  it('items:search 区分合法空结果和非法查询', () => {
    expect(call('items:search', { q: 'x' })).toEqual([])
    expect(call('items:search', { q: '🚀'.repeat(200) })).toEqual([])
    expect(call('items:search', { q: 'x\0x' })).toMatchObject({ ok: false })
    expect(call('items:search', { q: 'x', bucket: '不存在' })).toMatchObject({ ok: false })
    expect(call('items:search', { q: 'x', sourceId: '' })).toMatchObject({ ok: false })
    expect(call('items:search', 1)).toMatchObject({ ok: false, error: expect.any(String) })
    expect(call('items:search', { q: '字'.repeat(201) })).toMatchObject({ ok: false, error: expect.stringContaining('200') })
  })

  it('没有简报时 brief:latest 返回 null', () => {
    expect(call('brief:latest')).toBeNull()
  })

  it('sources:list 在空库上返回数组而不是 undefined', () => {
    expect(Array.isArray(call('sources:list'))).toBe(true)
  })

  it('topics:list 至少包含默认主题', () => {
    const list = call('topics:list') as Array<{ id: string; sourceCount: number }>
    expect(list.some((t) => t.id === 'ai')).toBe(true)
    expect(typeof list[0]!.sourceCount).toBe('number')
  })

  it('主题创建和改名统一去除两端空白并拒绝重名', () => {
    const { topics } = getStore()!
    const name = ' ' + topics.get('ai')!.name + ' '
    const id = 'rename-test'
    const conflict = { ok: false, error: expect.stringMatching(/主题.*重复/) }
    try {
      expect(call('topics:create', { id, name })).toMatchObject(conflict)
      expect(call('topics:create', { id, name: ' 新领域主题 ', sourceIds: [] }).ok).toBe(true)
      expect(call('topics:update', { id, name })).toMatchObject(conflict)
      expect(topics.get(id)?.name).toBe('新领域主题')
      expect(call('topics:update', { id, name: ' 新领域主题 ' })).toEqual({ ok: true })
      expect(call('topics:update', { id, name: '   ' }).ok).toBe(false)
    } finally {
      topics.remove(id)
    }
  })

  it('topics:create 拒绝非法入参', () => {
    expect(call('topics:create', {})).toEqual({ ok: false, error: '参数非法' })
    expect(call('topics:create', { id: '', name: 'x' })).toEqual({ ok: false, error: '参数非法' })
    expect(call('topics:create', { id: 'chip', name: 'x'.repeat(31) })).toEqual({
      ok: false,
      error: '参数非法'
    })
  })

  it('新主题默认只带推荐源，显式 sourceIds 时以传入为准', () => {
    const created = call('topics:create', { id: 'auto-sources', name: '芯片与算力' }) as { ok: boolean }
    expect(created.ok).toBe(true)
    const auto = call('topics:sourceIds', 'auto-sources') as string[]
    expect(auto.length).toBeLessThanOrEqual(8)

    const all = call('sources:list') as Array<{ id: string }>
    const explicit = [all[0]!.id, all[1]!.id]
    expect(call('topics:create', { id: 'explicit-sources', name: '显式主题', sourceIds: explicit }).ok).toBe(true)
    expect(call('topics:sourceIds', 'explicit-sources')).toEqual(explicit)

    // 清掉本用例创建的主题，后面的"不能删最后一个主题"仍然成立
    expect(call('topics:remove', 'auto-sources').ok).toBe(true)
    expect(call('topics:remove', 'explicit-sources').ok).toBe(true)
  })

  it('topics:create 成功后出现在列表里，重复创建被拒', () => {
    expect(call('topics:create', { id: 'chip', name: '芯片与算力' })).toMatchObject({ ok: true, id: 'chip' })
    expect(call('topics:create', { id: 'chip', name: '芯片' })).toEqual({
      ok: false,
      error: '主题已存在'
    })
    const list = call('topics:list') as Array<{ id: string }>
    expect(list.map((t) => t.id)).toContain('chip')
  })

  it('topics:update / remove 校验目标存在', () => {
    expect(call('topics:update', { id: 'nope', name: 'x' })).toEqual({
      ok: false,
      error: '主题不存在'
    })
    expect(call('topics:remove', 'nope')).toEqual({ ok: false, error: '主题不存在' })
  })

  it('topics:remove 拒绝删掉最后一个主题', () => {
    // 测试库现在还预置了 YouTube 博主；先清掉 ai 以外的主题，再删 ai 必须被拦住
    const before = call('topics:list') as Array<{ id: string }>
    for (const t of before) {
      if (t.id !== 'ai') expect(call('topics:remove', t.id)).toEqual({ ok: true })
    }
    expect(call('topics:remove', 'ai')).toEqual({ ok: false, error: '至少要保留一个主题' })
  })

  it('正在生成简报时禁止删除相应主题，防止旧任务写回已删除的简报', () => {
    const id = 'running-topic'
    expect(call('topics:create', { id, name: '正在成稿', sourceIds: [] }).ok).toBe(true)
    const handle = beginRun({ topicId: id, kind: 'compose' })!
    try {
      expect(call('topics:remove', id).ok).toBe(false)
    } finally {
      endRun(handle)
    }
    expect(call('topics:remove', id)).toEqual({ ok: true })
  })

  it('topics:setSources 拒绝不存在的主题', () => {
    expect(call('topics:setSources', { topicId: 'nope', sourceIds: [] })).toEqual({
      ok: false,
      error: '主题不存在'
    })
  })

  it('替换请求缺少原源、候选或指定主题时不改变现有归属', () => {
    const before = call('topics:sourceIds', 'ai')
    expect(call('topics:replaceSource', { topicId: 'ai', toId: 'target' })).toEqual({ ok: false, error: '参数非法' })
    expect(call('topics:replaceSource', { topicId: 'ai', fromId: 'missing', toId: 'target' }).ok).toBe(false)
    expect(call('topics:sourceIds', 'ai')).toEqual(before)
  })

  it('run:cancel 在空闲时返回 cancelled:false', () => {
    expect(call('run:cancel')).toEqual({ ok: true, cancelled: false })
  })

  it('run:compose 校验主题与运行状态', async () => {
    // handler 是 async 的，必须 await 才能拿到结构化结果
    expect(await call('run:compose', { topicId: '' })).toEqual({ ok: false, error: '参数非法' })
    expect(await call('run:compose', 123)).toEqual({ ok: false, error: '参数非法' })
  })

  it('chat:ensure 拒绝非法入参', () => {
    expect(call('chat:ensure', {})).toBeNull()
    expect(call('chat:ensure', { topicId: '' })).toBeNull()
  })

  it('同一毫秒改稿时简报修订和会话过期状态一起更新，旧对话仍可回看', () => {
    const store = getStore()!
    const topicId = 'chat-edition'
    store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '简报修订' })
    const edition = { id: 'edition', date: '2026-12-17', topicId, model: 'test', createdAt: 42, tokensIn: 0, tokensOut: 0 }
    const open = () => call('chat:ensure', { topicId, briefDate: edition.date })
    try {
      store.briefs.save({ ...edition, markdown: '# 甲' })
      const before = call('brief:latest', topicId)
      const thread = open()
      expect(thread.briefStale).toBe(false)
      store.chat.addMessage({ id: 'question', threadId: thread.id, role: 'user', content: '旧版问题', createdAt: 43 })
      store.briefs.save({ ...edition, markdown: '# 乙' })
      expect(call('brief:latest', topicId).revision).not.toBe(before.revision)
      expect(open()).toMatchObject({ id: thread.id, briefStale: true })
      expect(store.chat.messages(thread.id)).toMatchObject([{ content: '旧版问题' }])
    } finally {
      store.topics.remove(topicId)
    }
  })

  it('同日重查按主题返回最新采集，保留原稿和引用，历史读取不混入新检查', async () => {
    const store = getStore()!
    const topicId = 'collection-coverage'
    const at = Date.parse('2026-12-18T01:00:00Z')
    const topic = { ...store.topics.get('ai')!, id: topicId, name: '采集覆盖' }
    const edition = {
      topicId, id: 'retained', date: '2026-12-18', createdAt: at, model: 'test', tokensIn: 0, tokensOut: 0,
      markdown: '# 简报', irJson: JSON.stringify({ version: 1, kind: 'model', cited: [], sourceCount: 49, failedSources: 11 })
    }
    const ids = ['coverage-a', 'coverage-b']
    const latest = () => call('brief:latest', topicId)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(at + 1)
    const fetch = vi.spyOn(await import('../src/adapters/sources'), 'fetchSource')
    const ok = { ok: true as const, items: [{ title: '新报道', url: 'https://example.org/coverage', publishedAt: at }], ms: 1 }
    const failed = { ok: false, error: '超时', ms: 1 } as const
    try {
      store.topics.upsert(topic)
      store.sources.upsertMany(ids.map(id => ({ id, name: id, kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })))
      store.topics.setSources(topicId, ids)
      store.briefs.save(edition)
      const original = latest()
      expect(original).not.toHaveProperty('latestCollection')
      fetch.mockImplementation(async s => s.id === ids[0] ? ok : failed)
      const first = await call('run:now', topicId)
      expect(first).toMatchObject({ ok: true, keptExisting: true, nSources: 2, nOk: 1 })
      expect(first.notice).toContain('1 个信息源抓取失败')
      expect(first.retainedReason).toContain('新报道')
      expect(first.retainedReason).not.toContain('抓取失败')
      expect(latest()).toEqual({
        ...original, latestCollection: { startedAt: at + 1, finishedAt: at + 1, sourceCount: 2, failedSources: 1 }
      })
      expect(call('brief:get', { topicId, date: edition.date })).toEqual(original)
      clock.mockReturnValue(at + 2)
      fetch.mockResolvedValue(ok)
      expect(await call('run:now', topicId)).toMatchObject({ ok: true, keptExisting: true, nOk: 2 })
      expect(latest().latestCollection).toMatchObject({ startedAt: at + 2, failedSources: 0 })
      clock.mockReturnValue(at + 3)
      fetch.mockResolvedValue(failed)
      expect(await call('run:now', topicId)).toMatchObject({ ok: false })
      expect(latest().latestCollection).toMatchObject({ startedAt: at + 3, failedSources: 2 })
      expect(latest().trace).toEqual(original.trace)
      store.briefs.save({ ...edition, createdAt: at + 3 })
      expect(latest()).not.toHaveProperty('latestCollection')
      store.briefs.save({ ...edition, createdAt: at + 4, irJson: JSON.stringify({ version: 1, cited: [], reusedSources: 2 }) })
      expect(latest().latestCollection).toMatchObject({ startedAt: at + 3, failedSources: 2 })
    } finally {
      clock.mockRestore()
      fetch.mockRestore()
      store.topics.remove(topicId)
      for (const id of ids) store.sources.remove(id)
    }
  })

  it('重新成稿只报告复用素材和期次，不虚构来源成功数', async () => {
    const daily = await import('../src/main/daily')
    const items = ['a', 'b'].map(id => ({
      id, sourceId: 's', sourceName: '示例', title: id, summary: '', url: 'https://example.org/' + id,
      bucket: 'product' as const, score: 1, formulaVersion: 1, fetchedAt: 1, alsoIn: []
    }))
    const run = vi.spyOn(daily, 'recomposeDaily').mockResolvedValueOnce({
      kind: 'recompose', date: '2026-12-18', reuse: { items, contributors: [{ name: '示例', n: 2 }] },
      title: '简报', degraded: false, noChange: false, droppedAsBriefed: 0, filterOverridden: false, markedBriefed: 2,
      linkCheck: { good: 1, total: 1, rate: 1 }, save: { write: true, reason: 'replaced', detail: '重写' }
    })
    try {
      const result = await call('run:compose', 'ai')
      expect(result).toMatchObject({ ok: true, date: '2026-12-18', nKept: 2 })
      expect(result).not.toHaveProperty('nOk')
      expect(result).not.toHaveProperty('nSources')
    } finally {
      run.mockRestore()
    }
  })

  it('chat:send 拒绝非法入参', async () => {
    expect(await call('chat:send', {})).toEqual({ ok: false, error: '参数非法' })
    expect(await call('chat:send', { threadId: 'x', text: 'hi', actionId: 'nope' })).toEqual({
      ok: false,
      error: '参数非法'
    })
  })

  it('chat:cancel 空闲时返回 cancelled:false', async () => {
    expect(await call('chat:cancel')).toEqual({ cancelled: false })
  })

  it('schedule:set 必须带 topicId', () => {
    expect(call('schedule:set', { enabled: true, hour: 8, minute: 30 })).toEqual({
      ok: false,
      error: '参数非法'
    })
    expect(call('schedule:set', { topicId: 'nope', enabled: true, hour: 8, minute: 30 })).toEqual({
      ok: false,
      error: '主题不存在'
    })
  })
})

describe('IPC：首启引导', () => {
  it('新库返回待引导；非法入参结构化失败', async () => {
    const status = call('onboarding:get') as {
      shouldShow: boolean
      version: number
      completedVersion: number
    }
    expect(status.shouldShow).toBe(true)
    expect(status.version).toBe(1)
    expect(status.completedVersion).toBe(0)

    expect(call('onboarding:complete', 'nope')).toEqual({ ok: false, error: '参数非法' })
    expect(call('onboarding:complete', { skipped: false })).toEqual({ ok: false, error: '参数非法' })
    expect(call('onboarding:complete', {})).toEqual({ ok: false, error: '参数非法' })
    expect(await call('onboarding:start', null)).toEqual({ ok: false, error: '参数非法' })
    expect(await call('onboarding:start', { topicId: 'nope' })).toEqual({
      ok: false,
      error: '主题不存在'
    })
    // 失败路径不能写完成标记
    expect((call('onboarding:get') as { shouldShow: boolean }).shouldShow).toBe(true)
  })

  async function mockFirstRunRetries() {
    const { RunCancelledError } = await import('../src/app/run-cancel')
    const daily = await import('../src/main/daily')
    return vi.spyOn(daily, 'runDaily')
      .mockRejectedValueOnce(new Error('网络连接失败'))
      .mockRejectedValueOnce(new RunCancelledError('collect'))
      .mockResolvedValueOnce({
        kind: 'collect', date: '2026-12-18',
        collect: { nKept: 2, nOk: 1, nSources: 1 },
        linkCheck: { good: 2, total: 2 }, save: { write: true, reason: 'first', detail: '首次' }
      } as Awaited<ReturnType<typeof daily.runDaily>>)
  }

  it('首跑拿锁不代表生成成功，失败、取消后仍引导，重试成功后才放行', async () => {
    const store = getStore()!
    const source = store.sources.list()[0]!
    const original = store.topics.sourceIds('ai')
    store.topics.setSources('ai', [source.id])
    const run = await mockFirstRunRetries()
    try {
      expect(call('onboarding:get').sourcePreviews.ai).toEqual({ count: 1, examples: [source.name] })
      for (const error of ['网络连接失败', '已取消']) {
        expect(await call('onboarding:start', { topicId: 'ai' })).toEqual({ ok: false, error })
        expect(call('onboarding:get').shouldShow).toBe(true)
      }
      expect(await call('onboarding:start', { topicId: 'ai' })).toMatchObject({
        ok: true, date: '2026-12-18', nKept: 2, nOk: 1, nSources: 1
      })
      expect(call('onboarding:get').shouldShow).toBe(false)
    } finally {
      run.mockRestore()
      store.topics.setSources('ai', original)
      store.settings.set('onboarding.state', { version: 0, at: Date.now() })
    }
  })

  it('首跑失败和取消后改选，仅成功的方向可以自动采集', async () => {
    const store = getStore()!
    const existing = store.sources.get('hn')
    if (!existing) {
      store.sources.upsert({ id: 'hn', name: '测试源', kind: 'hn', tier: 2, bucketHint: 'community', enabled: true, failStreak: 0 })
    }
    const run = await mockFirstRunRetries()
    try {
      for (const error of ['网络连接失败', '已取消']) {
        expect(await call('onboarding:start', { topicId: 'chip' })).toEqual({ ok: false, error })
        expect(store.topics.get('chip')?.enabled).toBe(false)
      }
      expect(await call('onboarding:start', { topicId: 'dev' })).toMatchObject({ ok: true })
      expect(call('onboarding:get').shouldShow).toBe(false)
      expect(store.topics.get('chip')?.enabled).toBe(false)
      expect(store.topics.get('dev')?.enabled).toBe(true)
    } finally {
      run.mockRestore()
      for (const id of ['dev', 'chip']) store.topics.remove(id)
      if (!existing) store.sources.remove('hn')
      store.settings.set('onboarding.state', { version: 0, at: Date.now() })
    }
  })

  it('跳过写标记后不再出现', () => {
    expect(call('onboarding:complete', { skipped: true })).toEqual({ ok: true })
    const status = call('onboarding:get') as {
      shouldShow: boolean
      completedVersion: number
    }
    expect(status.shouldShow).toBe(false)
    expect(status.completedVersion).toBe(1)
  })
})


describe('IPC：运行状态', () => {
  it('空闲时 running:false；开始后带类型、主题和开始时间', () => {
    resetRunControl()
    try {
      expect(call('run:status')).toEqual({ running: false })

      const handle = beginRun({ kind: 'collect', topicId: 'ai' })!
      const status = call('run:status') as {
        running: boolean
        kind?: string
        topicId?: string
        startedAt?: number
      }
      expect(status.running).toBe(true)
      expect(status.kind).toBe('collect')
      expect(status.topicId).toBe('ai')
      expect(status.startedAt).toBeGreaterThan(0)

      endRun(handle)
      expect(call('run:status')).toEqual({ running: false })
    } finally {
      resetRunControl()
    }
  })
})

describe('IPC：产品跟踪', () => {
  const target = { productId: 'codex-cli', topicId: 'product-dev' } as const
  const official = 'https://github.com/openai/codex/releases.atom'
  const imported: Source = {
    id: 'user-feed', name: '自订发布源', url: official, kind: 'rss', tier: 2, bucketHint: 'agent',
    enabled: false, windowHours: 96, failStreak: 0
  }
  const preview = (): ProductPreview => call('stories:productPreview', target)
  const start = (token: string) => call('stories:startProduct', { ...target, token })

  // Release evidence is shared across topics. Isolate the whole repository history per test.
  beforeEach(() => {
    closeStore()
    const store = initStore(':memory:')
    store.topics.upsert({ ...store.topics.get('ai')!, id: target.topicId, name: '开发工具', enabled: false })
  })
  afterAll(() => {
    closeStore()
    initStore(join(dir, 'test.db'))
  })

  it('拒绝非法产品、主题和确认参数，不能跨产品或主题复用确认', () => {
    const { sources, topics, stories } = getStore()!
    const before = sources.list()
    const { token } = preview()
    for (const input of [null, { ...target, productId: 'openai' }, { ...target, topicId: '' }]) {
      expect(call('stories:productPreview', input)).toMatchObject({ error: expect.any(String), token: '' })
      expect(call('stories:startProduct', { ...input, token })).toMatchObject({ ok: false })
    }
    for (const value of [undefined, '', 1, 'x'.repeat(4097)]) {
      expect(call('stories:startProduct', { ...target, token: value })).toMatchObject({ ok: false })
    }
    for (const change of [{ productId: 'claude-code' }, { topicId: 'ai' }, { topicId: 'missing' }]) {
      expect(call('stories:startProduct', { ...target, ...change, token })).toMatchObject({ ok: false })
    }
    expect(sources.list()).toEqual(before)
    expect(topics.sourceIds(target.topicId)).toEqual([])
    expect(stories.list()).toEqual([])
  })

  it('预览不写入，确认后只增补官方源，保留原有同 ID 来源与手动采集偏好', () => {
    const { sources, topics, stories } = getStore()!
    const id = 'github-com-openai'
    sources.upsert({ ...imported, id, url: 'https://example.org/feed', enabled: true })
    topics.addSource(target.topicId, id)
    const original = sources.list()
    const ai = topics.sourceIds('ai')
    const plan = preview()
    expect(plan).toMatchObject({ sourceUrl: official, change: expect.stringContaining('添加官方发布源') })
    expect(sources.list()).toEqual(original)
    expect(topics.sourceIds(target.topicId)).toEqual([id])
    expect(stories.list()).toEqual([])
    const result = start(plan.token)
    expect(result).toMatchObject({ ok: true, title: 'Codex CLI' })
    const added = sources.list().find(s => s.url === official)!
    expect(added).toMatchObject({ kind: 'atom', enabled: true })
    expect(sources.list().filter(s => s.id !== added.id)).toEqual(original)
    expect(topics.sourceIds(target.topicId).sort()).toEqual([id, added.id].sort())
    expect(topics.sourceIds('ai')).toEqual(ai)
    expect(topics.get(target.topicId)?.enabled).toBe(false)
    expect(call('stories:list')).toMatchObject([{ ...target, id: result.storyId, pendingCount: 0 }])
  })

  it('来源变更后拒绝旧确认，重新确认才启用共享来源，健康检查不改变用户选择', () => {
    const { sources, topics, stories } = getStore()!
    sources.upsert(imported)
    topics.addSource('ai', imported.id)
    const plan = preview()
    expect(plan.change).toContain('影响所有订阅它的主题')
    const renamed = { ...imported, name: '已改名的发布源' }
    sources.upsert(renamed)
    expect(start(plan.token)).toMatchObject({ ok: false, error: expect.stringContaining('重新预览') })
    expect(sources.get(imported.id)).toMatchObject(renamed)
    expect(topics.sourceIds(target.topicId)).toEqual([])
    expect(stories.list()).toEqual([])
    const current = preview()
    sources.recordSuccess(imported.id, 3, 20, 1234)
    expect(start(current.token)).toMatchObject({ ok: true })
    expect(sources.get(imported.id)).toMatchObject({ ...renamed, enabled: true, lastOkAt: 1234 })
    expect(topics.sourceIds('ai')).toContain(imported.id)
    expect(topics.sourceIds(target.topicId)).toEqual([imported.id])
    expect(sources.list().filter(s => s.url === official)).toHaveLength(1)
  })

  it('重复发起保留暂停，其他主题独立开启，普通跟踪入口不能更改产品提醒规则', () => {
    const { sources, stories } = getStore()!
    const { token } = preview()
    const { storyId: id } = start(token)
    expect(call('stories:setStatus', { id, status: 'paused' })).toMatchObject({ ...target, status: 'paused' })
    expect(preview().storyId).toBe(id)
    expect(start(token)).toMatchObject({ ok: true, storyId: id })
    expect(call('stories:configure', { id, watch: { mode: 'weekly' } })).toMatchObject({ ok: false })
    expect(call('stories:configure', { id, watch: { mode: 'condition', condition: '正式发布' } })).toMatchObject({ ok: false })
    const other = { ...target, topicId: 'ai' }
    const plan = call('stories:productPreview', other)
    const second = call('stories:startProduct', { ...other, token: plan.token })
    expect(second.ok).toBe(true)
    expect(second.storyId).not.toBe(id)
    expect(stories.get(second.storyId)).toMatchObject({ ...other, status: 'active' })
    expect(stories.get(id)).toMatchObject({ ...target, status: 'paused', watch: { mode: 'progress' } })
    expect(stories.list()).toHaveLength(2)
    expect(sources.list().filter(s => s.url === official)).toHaveLength(1)
  })

  it('确认时重新检查主题容量，不提前启用来源，已订阅的来源不额外占名额', () => {
    const { sources, topics, stories } = getStore()!
    sources.upsert(imported)
    const { token } = preview()
    const entries = Array.from({ length: MAX_TOPIC_SOURCES }, (_, index) => ({
      ...imported, id: 'feed-' + index, url: 'https://example.org/feed/' + index, enabled: true
    }))
    sources.upsertMany(entries)
    topics.setSources(target.topicId, entries.map(s => s.id))
    expect(preview().error).toContain('上限')
    expect(start(token)).toMatchObject({ ok: false, error: expect.stringContaining('上限') })
    expect(sources.get(imported.id)?.enabled).toBe(false)
    expect(stories.list()).toEqual([])
    topics.removeSource(target.topicId, entries[0]!.id)
    topics.addSource(target.topicId, imported.id)
    const current = preview()
    expect(current.error).toBeUndefined()
    expect(start(current.token)).toMatchObject({ ok: true })
    expect(topics.sourceIds(target.topicId)).toHaveLength(MAX_TOPIC_SOURCES)
    expect(sources.get(imported.id)?.enabled).toBe(true)
  })

  it('跟踪保存失败时回滚新增来源和主题归属，允许用原确认重试', () => {
    const { sources, topics, stories } = getStore()!
    const before = sources.list()
    const { token } = preview()
    const write = vi.spyOn(stories, 'create').mockImplementationOnce(() => { throw new Error('写入失败') })
    try {
      expect(start(token)).toMatchObject({ ok: false, error: expect.any(String) })
      expect(sources.list()).toEqual(before)
      expect(topics.sourceIds(target.topicId)).toEqual([])
      expect(stories.list()).toEqual([])
      expect(start(token)).toMatchObject({ ok: true })
    } finally {
      write.mockRestore()
    }
  })

  it('公开检索与预览仅接受限定范围内的引用，拒绝附带私文、伪造链接和重复选择', () => {
    const { stories } = getStore()!
    const tag = 'rust-v1.2.3'
    const url = 'https://github.com/openai/codex/releases/tag/' + tag
    stories.recordReleases(target.productId, { records: [{
      tag, url, releaseId: '80', title: tag, summary: 'Public notes', phase: 'stable', publishedAt: 1
    }] }, 2, 3)
    const { storyId: id } = start(preview().token)
    const input = { id, query: 'notes', offset: 0 }
    const lookup = (data: unknown) => call('stories:searchEvidence', data)
    expect(lookup({ ...input, query: tag, exactTag: true })?.rows).toMatchObject([{ tag }])
    expect(lookup({ ...input, exactTag: true })?.rows).toEqual([])
    expect(lookup({ ...input, exactTag: true, query: 'v'.repeat(160) })?.rows).toEqual([])
    for (const query of ['', 'v'.repeat(161)]) expect(lookup({ ...input, exactTag: true, query })).toBeNull()
    expect(lookup({ ...input, exactTag: 'yes' })).toBeNull()
    for (const fields of [{ offset: -1 }, { offset: 0.2 }, { query: 'a'.repeat(121) }, { url }]) {
      expect(lookup({ ...input, ...fields })).toBeNull()
    }
    const item = lookup(input).rows[0].ref
    const copy = (items: unknown[]) => call('stories:previewEvidence', { id, items })
    expect(copy([item])).toMatchObject({ ok: true, text: expect.stringContaining(url) })
    for (const items of [[], [item, item], [item, item, item], [{ ...item, anchor: -1 }],
      [{ ...item, quote: 'PRIVATE_MARKER' }], [{ ...item, url: 'https://example.invalid' }]]) {
      const result = copy(items)
      expect(result.ok).toBe(false)
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE_MARKER|example.invalid/)
    }
    expect(stories.updates(id)).toEqual([])
  })

  it('检查历史只能读取本地产品跟踪与有效自然周，拒绝附带参数', () => {
    const { storyId: id } = start(preview().token)
    const input = { id, day: '2027-01-04', zone: 'Asia/Shanghai' }
    const lookup = (raw: unknown) => call('stories:checkHistory', raw)
    for (const fields of [{ zone: 'invalid/location' }, { day: '2027-02-29' }, { zone: '' }, { id: 'no' },
      { day: '2027-1-1' }, { topicId: 'OTHER' }, { summary: 'PRIVATE_FIXTURE' }, { url: 'https://example.invalid' }]) {
      expect(lookup({ ...input, ...fields })).toBeNull()
    }
    expect(lookup(input)).toMatchObject({ id, checks: [], reminders: 0 })
  })

  it('按发布时间分页查阅产品历史，旧版可预览但不会补发，非法分页不返回记录', () => {
    const { stories } = getStore()!
    const records = Array.from({ length: 11 }, (_, index): ReleaseRecord => {
      const tag = 'rust-v1.2.' + index
      return {
        releaseId: String(index + 1), tag, title: tag, phase: 'stable', summary: 'Changes',
        url: 'https://github.com/openai/codex/releases/tag/' + tag, publishedAt: index + 1
      }
    })
    stories.recordReleases(target.productId, { records }, 1, 20)
    const plan = preview()
    expect(plan.sample).toMatchObject({ tag: 'rust-v1.2.10', label: '仅历史' })
    const { storyId: id } = start(plan.token)
    const page = (offset: unknown) => call('stories:productHistory', { id, offset })
    const first = page(0)
    expect(first.hasMore).toBe(true)
    expect(first.entries.map((e: ProductHistoryEntry) => e.tag)).toEqual(records.slice(1).reverse().map(r => r.tag))
    expect(page(10)).toMatchObject({ entries: [{ tag: records[0]!.tag }], hasMore: false })
    for (const offset of [11, -1, 0.5, '0', undefined]) expect(page(offset)).toEqual({ entries: [], hasMore: false })
    expect(call('stories:productHistory', { id: 'missing', offset: 0 })).toEqual({ entries: [], hasMore: false })
    expect(stories.updates(id)).toEqual([])
    expect(stories.releaseStatus(target.productId)).toEqual({ batchId: 1, observedAt: 20 })
  })
})

describe('事件与个人记录共用稳定身份', () => {
  it('跟踪摘要只读一次，展开才读旧进展和时间线，不拉取完整评论', () => {
    const store = getStore()!
    const topicId = 'watch-summary'
    store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '摘要' })
    const fullMessages = vi.spyOn(store.chat, 'messages')
    const ids = vi.spyOn(store.stories, 'itemIds')
    const statements = vi.spyOn(Database.prototype, 'prepare')
    try {
      const timeline = { phases: [{ headline: '完成测试', date: '2026-12-17' }, { headline: '正式发布', date: '2026-12-18' }] }
      const itemId = report('summary', 'a', 18)
      store.chat.create({ id: 'history', topicId, title: '历史', scope: 'item', itemId, model: 'demo',
        createdAt: 1, updatedAt: 1, archived: false })
      for (let index = 0; index < 60; index++) {
        const contextJson = index === 4 ? JSON.stringify({ timeline }) : index === 3 ? JSON.stringify({ timeline: { phases: [] } }) : '{'
        store.chat.addMessage({ id: 'context-' + index, role: 'assistant', threadId: 'history', createdAt: index,
          contextJson, content: '无关评论' })
      }
      for (let i = 0; i < 12; i++) {
        const id = 'summary-' + i
        store.stories.create({ id, topicId, itemId, title: '跟踪', query: 'Orbit', aliases: ['Orbit'],
          status: 'active', threadId: i === 0 ? 'history' : undefined, missCount: 0, createdAt: 1, updatedAt: 1 })
        store.stories.addItems(id, [itemId], 1)
        for (let batchId = 1; batchId <= 8; batchId++) {
          store.stories.addUpdate({ storyId: id, batchId, at: batchId + 1, kind: 'progress', reason: '发布', previous: '测试',
            evidence: { itemId, title: '进展' + batchId, summary: '', url: 'https://example.org', sourceName: '来源' } })
        }
      }
      statements.mockClear()
      const result = call('stories:list').find((s: { id: string }) => s.id === 'summary-0')
      const queryCount = statements.mock.calls.length
      expect(queryCount).toBe(1)
      expect(fullMessages).not.toHaveBeenCalled()
      expect(ids).not.toHaveBeenCalled()
      expect(result).toMatchObject({ itemCount: 1, nodeCount: 2, hasEarlier: true,
        latestEvent: { title: '正式发布', date: '2026-12-18' }, updates: [{ batchId: 8, basisStatus: 'unknown' }] })
      expect(JSON.stringify(result)).not.toContain('无关评论')
      statements.mockClear()
      expect(call('stories:history', { id: 'summary-0' }).map((u: { batchId: number }) => u.batchId)).toEqual([7, 6, 5, 4])
      expect(statements).toHaveBeenCalledOnce()
      expect(call('stories:history', { id: 42 })).toEqual([])
      expect(result.pendingCount).toBe(8)
      expect(call('stories:pendingPage', { id: result.id, offset: -1 })).toEqual([])
      expect(call('stories:pendingPage', { id: result.id, offset: 5 }).map((u: { batchId: number }) => u.batchId)).toEqual([3, 2, 1])
      const { storyId, batchId, changeKey } = result.pending[0]
      const update = { storyId, batchId, changeKey }
      expect(call('stories:markRead', { ...update, batchId: String(batchId) })).toBe(false)
      expect(call('stories:markRead', { ...update, changeKey: 'missing' })).toBe(false)
      expect(call('stories:markRead', update)).toBe(true)
      expect(call('stories:markRead', update)).toBe(false)
      expect(call('stories:list').find((s: { id: string }) => s.id === storyId)).toMatchObject({
        pendingCount: 7, updates: [{ batchId }]
      })
      expect(call('stories:timeline', { id: 'summary-0' })).toEqual({ storyId: 'summary-0', timeline })
      expect(fullMessages).not.toHaveBeenCalled()
    } finally {
      statements.mockRestore()
      ids.mockRestore()
      fullMessages.mockRestore()
      store.topics.remove(topicId)
    }
  })

  function report(entityId: string, suffix: string, day: number, subject = 'Orbit', sourceId = getStore()!.sources.list()[0]!.id) {
    const s = getStore()!
    const id = entityId + '-' + suffix
    s.entities.upsert({ id: entityId, name: entityId, aliases: [entityId], kind: 'company', createdAt: 1, updatedAt: 1 })
    s.items.upsertMany([{
      id, sourceId, title: subject + ' launches', summary: '', url: 'https://example.org/' + id, bucket: 'product',
      score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: Date.UTC(2026, 11, 19), publishedAt: Date.UTC(2026, 11, day)
    }])
    s.entities.link(entityId, [id])
    return id
  }

  const list = (entityId: string) => call('events:list', { entityId })
  const note = (entityId: string, eventKey: string, text = '原判断') =>
    call('events:noteSave', { entityId, eventKey, note: text })

  it('条目快捷跟踪拒绝未覆盖授权和附带规则，已启用原始来源时直接生效', () => {
    const store = getStore()!
    const topicId = 'quick-entry'
    const sourceId = store.sources.list()[0]!.id
    const itemId = report(topicId, 'a', 18, 'Orbit', sourceId)
    const input = { itemId, topicId, watch: 'quick' }
    store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '快捷跟踪测试' })
    try {
      expect(call('stories:start', input)).toMatchObject({ ok: false, coverage: { topicId } })
      store.topics.setSources(topicId, [sourceId])
      for (const extra of [{ allowUncovered: true }, { condition: '正式上线' }]) {
        expect(call('stories:start', { ...input, ...extra }).ok).toBe(false)
      }
      expect(store.stories.list().some(s => s.topicId === topicId)).toBe(false)
      const result = call('stories:start', input)
      expect(result.ok).toBe(true)
      expect(store.stories.get(result.storyId)).toMatchObject({ topicId, itemId, watch: { mode: 'progress' } })
      expect(call('stories:start', input)).toMatchObject({ ok: true, existing: true, storyId: result.storyId })
    } finally {
      store.topics.remove(topicId)
    }
  })

  it('条目可直接跟踪，校验归属、条件和已保存判断，重复启动不会覆盖设置', async () => {
    const store = getStore()!
    const topicId = 'watch-entry'
    const sourceId = store.sources.list()[0]!.id
    const itemId = report('watch-entry', 'a', 18, 'Orbit', sourceId)
    const input = { itemId, topicId, watch: { mode: 'progress' } }
    store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '跟踪测试' })
    try {
      expect(call('stories:start', input).ok).toBe(false)
      store.topics.setSources(topicId, [sourceId])
      for (const watch of [{ mode: 'other' }, { mode: 'condition', condition: '  ' },
        { mode: 'counter' }, { mode: 'condition', condition: '字'.repeat(161) }]) {
        expect(call('stories:start', { ...input, watch }).ok).toBe(false)
      }
      expect(call('stories:start', { ...input, itemId: 'missing' }).ok).toBe(false)
      expect(store.stories.list().filter((s) => s.topicId === topicId)).toHaveLength(0)
      const { storyId } = call('stories:start', input)
      expect(store.stories.get(storyId)).toMatchObject({ topicId, itemId, watch: input.watch, status: 'active' })
      expect(store.stories.itemIds(storyId)).toEqual([itemId])
      const critical = (criticalSourceIds: string[]) =>
        call('stories:configure', { id: storyId, watch: { mode: 'progress', criticalSourceIds } })
      expect(critical(['outside-topic']).ok).toBe(false)
      expect(critical([sourceId, sourceId]).ok).toBe(true)
      expect(store.stories.get(storyId)?.watch?.criticalSourceIds).toEqual([sourceId])
      expect(critical([]).ok).toBe(true)
      expect(store.stories.get(storyId)?.watch).toStrictEqual(input.watch)
      expect(call('stories:configure', { id: storyId, watch: { mode: 'counter' } }).ok).toBe(false)
      expect(call('decisions:save', { itemId, note: 'Orbit 仍不支持 SAML' }).ok).toBe(true)
      const watch = { mode: 'counter', condition: ' SAML ' }
      expect(call('stories:configure', { id: storyId, watch }).ok).toBe(true)
      expect(call('stories:start', input)).toMatchObject({ ok: true, existing: true, storyId })
      expect(call('stories:list')).toContainEqual(expect.objectContaining({
        id: storyId, judgment: 'Orbit 仍不支持 SAML', watch: { mode: 'counter', condition: 'SAML' }, updates: []
      }))
      const thread = call('chat:ensureItem', { topicId, itemId })
      const { sendChatMessage } = await import('../src/main/chat')
      const answer = await sendChatMessage(store, { keys: {} }, {
        threadId: thread.id, text: '@agent 有实质进展再告诉我'
      })
      expect(answer.ok).toBe(true)
      expect(store.stories.byThread(thread.id)?.id).toBe(storyId)
      expect(store.stories.list().filter((s) => s.topicId === topicId)).toHaveLength(1)
      expect(call('stories:configure', { id: 'missing', watch }).ok).toBe(false)
    } finally {
      store.topics.remove(topicId)
      store.decisions.remove(itemId)
    }
  })

  it('全局事件推荐唯一覆盖主题，提交时复核来源并允许主动选用其他主题', () => {
    const store = getStore()!
    const entityId = 'topic-coverage'
    const sourceId = 'coverage-only'
    const topicId = 'covered'
    store.sources.upsert({ id: sourceId, name: '独立来源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '独立主题' })
    store.topics.setSources(topicId, [sourceId])
    const itemId = report(entityId, 'a', 18, 'Orbit', sourceId)
    const { key } = list(entityId)[0]
    const input = { entityId, key, topicId: 'ai' }
    try {
      expect(call('events:toStory', input)).toMatchObject({ ok: false })
      expect(call('stories:coverage', input)).toMatchObject({ topicId, topics: expect.arrayContaining([
        expect.objectContaining({ id: topicId, covered: 1, total: 1 }),
        expect.objectContaining({ id: 'ai', covered: 0, total: 1 })
      ]) })
      expect(call('stories:coverage', { topicId: 'ai', itemId })?.topicId).toBe(topicId)
      store.topics.setSources(topicId, [])
      expect(call('events:toStory', { ...input, topicId })).toMatchObject({ ok: false })
      expect(call('events:toStory', { ...input, allowUncovered: true })).toMatchObject({ ok: true })
    } finally {
      for (const s of store.stories.list().filter((s) => s.eventKey === key)) store.stories.remove(s.id)
      store.topics.remove(topicId)
      store.sources.remove(sourceId)
    }
  })

  it('条目可从后续收录来源所属主题开启，原始主题不串稿', () => {
    const store = getStore()!
    const sourceId = 'coverage-secondary'
    const itemId = report('coverage-secondary', 'a', 18)
    const original = store.items.get(itemId)!
    store.sources.upsert({ id: sourceId, name: '第二来源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
    store.topics.upsert({ ...store.topics.get('ai')!, id: sourceId, name: '第二来源主题' })
    store.topics.setSources(sourceId, [sourceId])
    try {
      store.items.upsertMany([{ ...original, sourceId, summary: '新的摘要' }])
      expect(call('stories:start', { itemId, topicId: sourceId, watch: { mode: 'progress' } })).toMatchObject({ ok: true })
      expect(store.items.get(itemId)).toMatchObject({ sourceId: original.sourceId, summary: original.summary })
    } finally {
      store.topics.remove(sourceId)
      store.sources.remove(sourceId)
    }
  })

  it('从事件启动按事件判断复查，不能借用第一篇报道的判断或重复订阅', () => {
    const entityId = 'watch-event'
    const itemId = report(entityId, 'a', 18)
    const { key } = list(entityId)[0]
    const input = { entityId, key, topicId: 'ai', watch: { mode: 'counter' } }
    expect(call('decisions:save', { itemId, note: '仅关于条目' }).ok).toBe(true)
    expect(call('events:toStory', input).ok).toBe(false)
    expect(note(entityId, key, 'Orbit 尚未正式发布').ok).toBe(true)
    const { storyId } = call('events:toStory', input)
    expect(call('events:toStory', input)).toMatchObject({ ok: true, storyId, existing: true })
    expect(call('stories:list')).toContainEqual(expect.objectContaining({
      id: storyId, eventKey: key, judgment: 'Orbit 尚未正式发布', watch: input.watch
    }))
    expect(call('events:noteRemove', key).ok).toBe(true)
    expect(call('stories:list').find((s: { id: string }) => s.id === storyId).judgment).toBeUndefined()
  })

  it('合并、拆分、恢复自动的每一步都避开已占用的首选键与回退键，列表与详情一致', () => {
    const entityId = 'event-key-collision'
    type Row = { key: string; items: { id: string }[] }
    function check(count: number) {
      const rows: Row[] = list(entityId)
      expect(rows).toHaveLength(count)
      expect(new Set(rows.map((row) => row.key)).size).toBe(count)
      for (const { key, items } of rows) expect(call('events:get', { entityId, key }).items).toEqual(items)
      return (id: string) => rows.find((row) => row.items.some((item) => item.id === id))!.key
    }
    function pair(subject: string, other: string, count: number) {
      const id = report(entityId, subject, 18, 'Orbit for ' + subject)
      const second = report(entityId, other, 18, other)
      const keyFor = check(count + 1)
      const key = keyFor(id)
      expect(note(entityId, key, subject).ok).toBe(true)
      expect(call('events:merge', { entityId, keys: [key, keyFor(second)] })).toMatchObject({ ok: true, key })
      check(count)
      return { key, id, second }
    }
    const first = pair('education', 'Autumn', 1)
    const { key, id, second } = pair('finance', 'Winter', 2)
    const split = call('events:split', { entityId, key, itemIds: [id] })
    expect(split.ok).toBe(true)
    check(3)
    expect(call('events:deleteManual', split.key).ok).toBe(true)
    const keyFor = check(3)
    expect(keyFor(first.id)).toBe(first.key)
    expect(keyFor(second)).toBe(key)
    expect(call('events:get', { entityId, key }).note.note).toBe('finance')
    expect(call('events:get', { entityId, key: keyFor(id) }).note).toBeFalsy()
    expect(check(3)(id)).toBe(keyFor(id))
  })

  it.each(['无', '评论', '跟踪'])('删除判断后仅按实际引用保护手动成员，剩余引用为%s', (kind) => {
    const entityId = 'event-unlock-' + kind
    const topicId = 'event-unlock-' + ['无', '评论', '跟踪'].indexOf(kind)
    const itemId = report(entityId, 'a', 18)
    report(entityId, 'b', 17, 'Summer')
    const keys = list(entityId).map((event: { key: string }) => event.key)
    const { key } = call('events:merge', { entityId, keys })
    expect(note(entityId, key).ok).toBe(true)
    if (kind !== '无') {
      const sourceIds = [getStore()!.items.get(itemId)!.sourceId]
      expect(call('topics:create', { id: topicId, name: '事件引用', sourceIds }).ok).toBe(true)
      if (kind === '评论') expect(call('chat:ensureEvent', { topicId, eventKey: key, title: '评论', itemId })).toBeTruthy()
      if (kind === '跟踪') expect(call('events:toStory', { entityId, key, topicId }).ok).toBe(true)
    }
    expect(call('events:noteRemove', key).ok).toBe(true)
    if (kind !== '无') {
      expect(call('events:deleteManual', key).ok).toBe(false)
      expect(call('entities:remove', entityId).ok).toBe(false)
      expect(call('topics:remove', topicId).ok).toBe(true)
    }
    expect(list(entityId)).toMatchObject([{ key, manual: true, items: [{ id: itemId }, { id: entityId + '-b' }] }])
    expect(call('events:deleteManual', key).ok).toBe(true)
    expect(list(entityId)).toHaveLength(2)
    expect(call('entities:remove', entityId).ok).toBe(true)
  })

  it('不再引用的旧快照允许删除实体、合并和整组拆分，合并保留仍有判断的一方', () => {
    const entityId = 'event-remerge'
    const ids = [report(entityId, 'a', 18), report(entityId, 'b', 17, 'Summer')]
    const keys = list(entityId).map((event: { key: string }) => event.key)
    for (const key of keys) expect(note(entityId, key).ok).toBe(true)
    expect(call('events:noteRemove', keys[0]).ok).toBe(true)
    expect(call('events:merge', { entityId, keys })).toMatchObject({ ok: true, key: keys[1] })
    expect(call('events:noteRemove', keys[1]).ok).toBe(true)
    expect(call('events:split', { entityId, key: keys[1], itemIds: ids }).ok).toBe(true)
    const key = list(entityId)[0].key
    expect(note(entityId, key).ok).toBe(true)
    expect(call('events:noteRemove', key).ok).toBe(true)
    expect(call('entities:remove', entityId).ok).toBe(true)
  })

  it('合并后写入又删除的判断不阻止撤销，旧键已被其他快照使用时则保留现状', () => {
    const entityId = 'released-key-undo'
    report(entityId, 'a', 18)
    report(entityId, 'b', 17, 'Summer')
    const merge = () => call('events:merge', { entityId, keys: list(entityId).map((row: { key: string }) => row.key) })
    const undo = () => call('events:undoMerge', { entityId, historyId: call('events:mergeHistory')[0].id })
    const temporary = merge()
    expect(note(entityId, temporary.key).ok).toBe(true)
    expect(call('events:noteRemove', temporary.key).ok).toBe(true)
    expect(undo().ok).toBe(true)

    const { key } = list(entityId)[0]
    expect(note(entityId, key).ok).toBe(true)
    expect(merge().key).toBe(key)
    expect(call('events:noteRemove', key).ok).toBe(true)
    report(entityId, 'c', 16, 'Winter')
    expect(merge().ok).toBe(true)
    const newest = report(entityId, 'd', 18)
    expect(note(entityId, key, '新判断').ok).toBe(true)
    expect(undo().ok).toBe(false)
    expect(call('events:get', { entityId, key })).toMatchObject({ note: { note: '新判断' }, items: [{ id: newest }] })
  })

  it.each(['判断', '评论', '跟踪'])('只关联事件%s时，移除源也要保留全部事件成员', (kind) => {
    const entityId = 'guard-' + kind
    const sourceId = 'source-' + entityId
    const s = getStore()!
    s.sources.upsert({ id: sourceId, name: sourceId, kind: 'rss', tier: 3, bucketHint: 'product', enabled: true, failStreak: 0 })
    const first = report(entityId, 'a', 18, 'Orbit', sourceId)
    const second = report(entityId, 'b', 17)
    const { key, title } = list(entityId)[0]
    expect(call('sources:removalImpact', sourceId).action).toBe('delete')
    if (kind === '判断') expect(note(entityId, key).ok).toBe(true)
    if (kind === '评论') expect(call('chat:ensureEvent', { topicId: 'ai', eventKey: key, title, itemId: second })).toBeTruthy()
    if (kind === '跟踪') expect(call('events:toStory', { entityId, key, topicId: 'ai' }).ok).toBe(true)
    expect(call('sources:removalImpact', sourceId)).toMatchObject({ action: 'archive', linkedItems: 1 })
    expect(call('sources:remove', sourceId)).toEqual({ ok: true, action: 'archive' })
    expect(s.sources.get(sourceId)?.enabled).toBe(false)
    const detail = call('events:get', { entityId, key })
    expect(detail.items.map((i: { id: string }) => i.id)).toEqual([first, second])
    if (kind === '判断') expect(detail.note.note).toBe('原判断')
  })

  it.each([true, false])('只剩归档素材的事件不再吸收同锚词的新报道，临时停用仍可补录（归档 %s）', (archive) => {
    const entityId = archive ? 'archived-only' : 'paused-only'
    const sourceId = 'site-' + entityId
    const s = getStore()!
    const source = { id: sourceId, name: sourceId, kind: 'rss', tier: 3, bucketHint: 'product', enabled: true, failStreak: 0 } as const
    s.sources.upsert(source)
    s.topics.setSources('ai', [...s.topics.sourceIds('ai'), sourceId])
    const old = report(entityId, 'a', 18, 'Orbit for education', sourceId)
    const { key } = list(entityId)[0]
    expect(note(entityId, key, '只针对教育版').ok).toBe(true)
    if (archive) expect(call('sources:remove', sourceId).action).toBe('archive')
    else s.sources.upsert({ ...source, enabled: false })

    const otherSource = s.sources.list().find(src => src.id !== sourceId && src.enabled)!
    const fresh = report(entityId, 'b', 18, 'Orbit for finance', otherSource.id)
    const original = call('events:get', { entityId, key })
    expect(original.note.note).toBe('只针对教育版')
    expect(original.items.map((i: { id: string }) => i.id).sort()).toEqual(archive ? [old] : [old, fresh])
    if (archive) {
      const second = list(entityId).find((event: { key: string }) => event.key !== key)
      expect(call('events:get', { entityId, key: second.key }).note).toBeNull()
    }
  })

  it('仅剩失效成员的旧快照仍保留事件键，同日同锚点的新报道不能继承判断', () => {
    const entityId = 'lost-anchor'
    const s = getStore()!
    const itemId = report(entityId, 'new', 18)
    const key = list(entityId)[0].key
    const fallback = entityId + ':product:item:' + itemId
    for (const eventKey of [key, fallback]) {
      s.manualEvents.upsert({
        id: eventKey, entityId, eventKey, title: '旧事件', event: 'product',
        itemIds: ['missing'], createdAt: 1, updatedAt: 1
      })
      s.eventNotes.upsert({ eventKey, entityId, note: '仅针对旧稿', createdAt: 1, updatedAt: 1 })
    }
    const [replacement] = list(entityId)
    expect(call('events:get', { entityId, key: replacement.key }).note).toBeNull()
    expect(s.eventNotes.get(key)?.note).toBe('仅针对旧稿')
  })

  it('旧快照中已删除的条目不能充当原事件保留的最后一个成员', () => {
    const entityId = 'partially-lost'
    const itemId = report(entityId, 'a', 18)
    const { key } = list(entityId)[0]
    expect(note(entityId, key).ok).toBe(true)
    const snapshots = getStore()!.manualEvents
    snapshots.upsert({ ...snapshots.byKey(key)!, itemIds: [itemId, 'missing'] })
    expect(call('events:split', { entityId, key, itemIds: [itemId] }).ok).toBe(false)
    expect(call('events:get', { entityId, key }).note.note).toBe('原判断')
  })

  it.each(['判断', '评论', '跟踪'])('第一次写%s后补录前一天的报道，原入口和成员不漂移', (action) => {
    const entityId = 'fixed-' + action
    const first = report(entityId, 'first', 18)
    const { key, title } = list(entityId)[0]
    const comment = () => call('chat:ensureEvent', { topicId: 'ai', eventKey: key, title, itemId: first })
    const saved = action === '判断' ? note(entityId, key)
      : action === '评论' ? comment() : call('events:toStory', { entityId, key, topicId: 'ai' })
    const earlier = report(entityId, 'earlier', 17)
    const clusters = list(entityId)
    expect(clusters).toHaveLength(1)
    expect(clusters[0].key).toBe(key)
    const detail = call('events:get', { entityId, key })
    expect(detail.items.map((i: { id: string }) => i.id)).toEqual([first, earlier])
    if (action === '判断') expect(detail.note.note).toBe('原判断')
    if (action === '评论') expect(comment().id).toBe(saved.id)
    if (action === '跟踪') expect(getStore()!.stories.get(saved.storyId)?.eventKey).toBe(key)
    expect(getStore()!.manualEvents.list(entityId)[0]?.itemIds).toContain(first)
  })

  it('没有个人记录的自动事件仍可自由重新聚类', () => {
    const entityId = 'unbound'
    report(entityId, 'first', 18)
    const key = list(entityId)[0].key
    report(entityId, 'earlier', 17)
    expect(list(entityId)[0].key).not.toBe(key)
    expect(getStore()!.manualEvents.list(entityId)).toHaveLength(0)
  })

  it('已绑定的成员在最近 1000 条之外及别名变更后仍能从同一个入口找回', () => {
    const entityId = 'older-anchor'
    const id = report(entityId, 'a', 18)
    const key = list(entityId)[0].key
    expect(note(entityId, key).ok).toBe(true)
    const s = getStore()!
    const base = s.items.get(id)!
    const more = Array.from({ length: 1001 }, (_, n) => ({
      ...base, id: 'recent-' + n, title: '无关新闻', url: 'https://example.org/recent-' + n, publishedAt: base.publishedAt! + n + 1
    }))
    s.items.upsertMany(more)
    s.entities.link(entityId, more.map((i) => i.id))
    expect(call('events:get', { entityId, key }).note.note).toBe('原判断')
    s.entities.clearLinks(entityId)
    expect(call('events:get', { entityId, key }).items[0].id).toBe(id)
  })

  it('手动合并后同日期和标题的新报道不能冒用已绑定的事件键，撤销可恢复原判断', () => {
    const entityId = 'same-day'
    report(entityId, 'a', 18)
    const key = list(entityId)[0].key
    note(entityId, key)
    report(entityId, 'b', 16, 'Summer')
    expect(call('events:merge', { entityId, keys: [key, list(entityId)[1].key] }).ok).toBe(true)
    const historyId = call('events:mergeHistory')[0].id
    report(entityId, 'c', 18)
    const keys = list(entityId).map((event: { key: string }) => event.key)
    expect(new Set(keys).size).toBe(2)
    expect(call('events:undoMerge', { entityId, historyId }).ok).toBe(true)
    expect(call('events:get', { entityId, key }).note.note).toBe('原判断')
  })

  it('拆分后评论上下文只读取仍在原事件中的成员', async () => {
    const entityId = 'split-context'
    const first = report(entityId, 'a', 18)
    const second = report(entityId, 'b', 17)
    const { key, title } = list(entityId)[0]
    const thread = call('chat:ensureEvent', { topicId: 'ai', eventKey: key, title, itemId: first })
    expect(call('events:split', { entityId, key, itemIds: [first] }).ok).toBe(true)
    const { threadContextSources } = await import('../src/main/chat')
    const sources = threadContextSources(getStore()!, thread, false)
    expect(sources.map((s) => s.text).join(' ')).toContain('https://example.org/' + second)
    expect(sources.map((s) => s.text).join(' ')).not.toContain('https://example.org/' + first)
    const { sendChatMessage } = await import('../src/main/chat')
    const result = await sendChatMessage(getStore()!, { keys: {} }, {
      threadId: thread.id, text: '@agent 帮我持续跟踪这个事件'
    })
    expect(result.ok).toBe(true)
    const story = getStore()!.stories.byThread(thread.id)!
    expect(story).toMatchObject({ eventKey: key, itemId: second })
    expect(getStore()!.stories.itemIds(story.id)).toEqual([second])
  })

  it('能还原只有日期的旧事件判断，只有日期且同一天多个候选时不猜测归属', () => {
    for (const entityId of ['legacy-day', 'legacy-ambiguous']) {
      report(entityId, 'a', 18)
      if (entityId === 'legacy-ambiguous') report(entityId, 'b', 18, 'Summer')
      const key = entityId + ':product:2026-12-18'
      getStore()!.eventNotes.upsert({ eventKey: key, note: '旧判断', createdAt: 1, updatedAt: 1 })
    }
    closeStore()
    initStore(join(dir, 'test.db'))
    expect(list('legacy-day')[0].key).toBe('legacy-day:product:2026-12-18')
    expect(getStore()!.manualEvents.list('legacy-ambiguous')).toHaveLength(0)
  })

  it('重开已有旧版判断和评论的库时，能找回补录前的事件键', () => {
    const entityId = 'legacy-anchor'
    const first = report(entityId, 'a', 18)
    const { key, title } = list(entityId)[0]
    const s = getStore()!
    s.eventNotes.upsert({ eventKey: key, note: '升级前的判断', createdAt: 1, updatedAt: 1 })
    s.chat.create({
      id: 'legacy-chat', title, topicId: 'ai', scope: 'event', eventKey: key,
      itemId: first, model: 'test', createdAt: 1, updatedAt: 1, archived: false
    })
    report(entityId, 'earlier', 17)
    closeStore()
    initStore(join(dir, 'test.db'))
    expect(list(entityId)[0].key).toBe(key)
    expect(call('events:get', { entityId, key }).note.note).toBe('升级前的判断')
    expect(call('chat:ensureEvent', { topicId: 'ai', eventKey: key, title }).id).toBe('legacy-chat')
  })

  it('合并时保留已有身份，拆分后判断仍在原事件，不能通过恢复自动事件删除记录', () => {
    const entityId = 'fixed-merge'
    report(entityId, 'a', 18)
    const key = list(entityId)[0].key
    expect(note(entityId, key).ok).toBe(true)
    const b = report(entityId, 'b', 16, 'Summer')
    const other = list(entityId)[1].key
    const merged = call('events:merge', { entityId, keys: [other, key] })
    expect(merged).toMatchObject({ ok: true, key })
    expect(list(entityId)).toHaveLength(1)
    expect(call('events:get', { entityId, key }).note.note).toBe('原判断')
    expect(call('events:deleteManual', key).ok).toBe(false)
    expect(call('events:split', { entityId, key, itemIds: [b] }).ok).toBe(true)
    expect(call('events:get', { entityId, key }).note.note).toBe('原判断')
    expect(list(entityId)).toHaveLength(2)
  })

  it('两件都有判断时，不能用一次合并丢失任一身份', () => {
    const entityId = 'multi-notes'
    report(entityId, 'a', 18)
    report(entityId, 'b', 16, 'Summer')
    const keys = list(entityId).map((event: { key: string }) => event.key)
    for (const key of keys) expect(note(entityId, key, key).ok).toBe(true)
    expect(call('events:merge', { entityId, keys }).ok).toBe(false)
    for (const key of keys) expect(call('events:get', { entityId, key }).note.note).toBe(key)
  })

  it('合并后新增的判断不会因撤销、整组拆分或恢复自动事件失去入口', () => {
    const entityId = 'after-merge'
    const itemIds = [report(entityId, 'a', 18), report(entityId, 'b', 16, 'Summer')]
    const keys = list(entityId).map((event: { key: string }) => event.key)
    const { key } = call('events:merge', { entityId, keys })
    const historyId = call('events:mergeHistory')[0].id
    expect(note(entityId, key).ok).toBe(true)
    expect(call('events:undoMerge', { entityId, historyId }).ok).toBe(false)
    expect(call('events:split', { entityId, key, itemIds }).ok).toBe(false)
    expect(call('events:deleteManual', key).ok).toBe(false)
    expect(call('events:get', { entityId, key }).note.note).toBe('原判断')
  })

  it('判断写入失败时回滚成员快照，不接受其他实体的键', () => {
    const entityId = 'fixed-failure'
    report(entityId, 'a', 18)
    const { key } = list(entityId)[0]
    const store = getStore()!
    const fail = vi.spyOn(store.eventNotes, 'upsert').mockImplementationOnce(() => { throw new Error('写入失败') })
    try {
      expect(() => note(entityId, key)).toThrow('写入失败')
      expect(store.manualEvents.list(entityId)).toHaveLength(0)
      expect(note('foreign-entity', key).ok).toBe(false)
      expect(store.eventNotes.get(key)).toBeUndefined()
    } finally {
      fail.mockRestore()
    }
  })
})

describe('IPC：提示词保存与恢复默认', () => {
  const topicId = 'pp-' + crypto.randomUUID()
  const draft = { topicId, profileId: 'builtin', profileVersion: 0, systemMd: '为 {topic} 写一份简报' }
  const failure = { ok: false, error: expect.any(String) }

  beforeEach(() => {
    const { topics, prompts } = getStore()!
    const existing = new Set(prompts.list().map(p => p.id))
    topics.upsert({ ...topics.get('ai')!, id: topicId, name: '提示词保存测试', promptProfileId: undefined })
    return () => {
      topics.remove(topicId)
      for (const profile of prompts.list()) if (!existing.has(profile.id)) prompts.remove(profile.id)
    }
  })

  it('拒绝空白正文、缺失主题和不存在的模板，不写入无效绑定', () => {
    const { topics, prompts } = getStore()!
    const before = prompts.list()
    expect(call('topics:update', { id: topicId, promptProfileId: 'missing-profile' })).toMatchObject(failure)
    expect(call('prompts:save', { ...draft, systemMd: '  \n ' })).toMatchObject(failure)
    expect(call('prompts:save', { ...draft, topicId: 'missing-topic' })).toMatchObject(failure)
    expect(topics.get(topicId)?.promptProfileId).toBeUndefined()
    expect(prompts.list()).toEqual(before)
  })

  it('首次保存时若主题绑定失败，新建模板也要回滚', () => {
    const { topics, prompts } = getStore()!
    const before = prompts.list()
    const bind = vi.spyOn(topics, 'upsert').mockImplementationOnce(() => { throw new Error('绑定失败') })
    try {
      expect(call('prompts:save', draft)).toMatchObject(failure)
      expect(topics.get(topicId)?.promptProfileId).toBeUndefined()
      expect(prompts.list()).toEqual(before)
    } finally {
      bind.mockRestore()
    }
    expect(call('prompts:save', draft)).toMatchObject({ ok: true, profile: { version: 1 } })
    expect(prompts.list()).toHaveLength(before.length + 1)
  })

  it('从内置模板创建并绑定，拒绝陈旧保存，更新至第二版后恢复默认保留模板和历史', () => {
    const { topics, prompts } = getStore()!
    const first = call('prompts:save', draft)
    expect(first).toMatchObject({ ok: true, profile: { id: expect.any(String), version: 1, systemMd: draft.systemMd, builtin: false } })
    const { id } = first.profile
    expect(topics.get(topicId)?.promptProfileId).toBe(id)
    const created = prompts.list()
    expect(call('prompts:save', draft)).toMatchObject(failure)
    expect(prompts.list()).toEqual(created)
    const edit = { topicId, profileId: id, profileVersion: 1, name: '自定义简报', systemMd: '优先呈现 {topic} 的重要变化' }
    expect(call('prompts:save', edit)).toMatchObject({
      ok: true, profile: { id, name: edit.name, version: 2, systemMd: edit.systemMd, builtin: false }
    })
    expect(call('prompts:save', { ...edit, systemMd: '过期草稿' })).toMatchObject(failure)
    expect(topics.get(topicId)?.promptProfileId).toBe(id)
    expect(call('topics:update', { id: topicId, promptProfileId: null })).toEqual({ ok: true })
    expect(topics.get(topicId)?.promptProfileId).toBeUndefined()
    expect(prompts.get(id)).toMatchObject({ version: 2, systemMd: edit.systemMd })
    expect(prompts.versions(id)).toMatchObject([{ version: 1, systemMd: draft.systemMd }])
  })
})

describe('试跑评分归属', () => {
  function setupTrials() {
    const store = getStore()!
    const channel = { sender: {} }
    const invoke = (key: string, input: unknown) => handlers.get('prompts:' + key)!(channel, input) as any
    store.sources.upsert({ id: 'ps', name: '试跑源', kind: 'rss', tier: 1, enabled: true, failStreak: 0, bucketHint: 'product' })
    for (const id of ['trial', 'trial-next']) {
      store.topics.upsert({ ...store.topics.get('ai')!, id, name: id })
      store.topics.setSources(id, ['ps'])
    }
    store.items.upsertMany([{ id: 'trial-i', sourceId: 'ps', title: '试跑素材', url: 'https://e.org/x',
      summary: '', bucket: 'product', score: 5, formulaVersion: 1, alsoIn: [], fetchedAt: Date.now() }])
    const draft = { topicId: 'trial', profileId: 'builtin', profileVersion: 0, profileName: '内置', systemMd: '本地草稿' }
    const dispose = () => {
      store.topics.remove('trial')
      store.topics.remove('trial-next')
      store.sources.remove('ps')
    }
    return { invoke, draft, dispose }
  }

  it('同一窗口切换主题，旧试跑晚返回也不能顶掉当前预览', async () => {
    const { invoke, draft, dispose } = setupTrials()
    const daily = await import('../src/main/daily')
    const compose = daily.composePrepared
    const gate = Promise.withResolvers<void>()
    const spy = vi.spyOn(daily, 'composePrepared').mockImplementationOnce(async (...args) => {
      await gate.promise
      return compose(...args)
    })
    try {
      const slow = invoke('dryRun', draft)
      const visible = await invoke('dryRun', { ...draft, topicId: 'trial-next' })
      gate.resolve()
      const late = await slow
      const rating = { trialId: visible.result.trialId, rating: 4 }
      expect(invoke('evaluate', rating).ok).toBe(true)
      expect(invoke('evaluate', rating).ok).toBe(false)
      expect(late.ok).toBe(false)
      expect(invoke('evaluations', 'trial')).toHaveLength(0)
      expect(invoke('evaluations', 'trial-next')).toMatchObject([{
        id: visible.result.trialId, rating: 4, trial: visible.result.trial
      }])
    } finally {
      gate.resolve()
      spy.mockRestore()
      dispose()
    }
  })

  it('只接受本窗口实际试跑的结果，不允许把其他草稿的分数记到已发布版本', async () => {
    const { invoke, draft, dispose } = setupTrials()
    try {
      const first = await invoke('dryRun', draft)
      expect(first.ok).toBe(true)
      const second = await invoke('dryRun', { ...draft, systemMd: '另一份草稿' })
      expect(second.result.trialId).not.toBe(first.result.trialId)
      expect((await invoke('dryRun', { ...draft, profileVersion: 42 })).ok).toBe(false)
      const rating = { trialId: second.result.trialId, rating: 4 }
      expect(invoke('evaluate', { ...rating, trialId: first.result.trialId }).ok).toBe(false)
      expect(call('prompts:evaluate', rating).ok).toBe(false)
      expect(invoke('evaluate', { ...rating, profileVersion: 42, metrics: { items: 7 } }).ok).toBe(true)
      expect(invoke('evaluate', rating).ok).toBe(false)
      const entries = invoke('evaluations', 'trial')
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ profileVersion: 0, metrics: { items: 1 }, trial: second.result.trial })
    } finally {
      dispose()
    }
  })
})

describe('事件合并与撤销', () => {
  function pair(entityId: string, prefix = entityId): string[] {
    const store = getStore()!
    const ids = [prefix + '-1', prefix + '-2']
    const sourceId = store.sources.list()[0]!.id
    store.entities.upsert({ id: entityId, name: entityId, aliases: [], kind: 'company', createdAt: 1, updatedAt: 1 })
    for (const id of ids) {
      store.items.upsertMany([{
        id, sourceId, title: id, summary: '', url: 'https://example.org/' + id, bucket: 'product',
        score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: 1
      }])
      store.manualEvents.upsert({ id, entityId, title: id, event: 'product', itemIds: [id], createdAt: 1, updatedAt: 1 })
    }
    store.entities.link(entityId, ids)
    return ids.map((id) => 'manual:' + id)
  }

  function merge(entityId: string) {
    const result = call('events:merge', { entityId, keys: pair(entityId) })
    expect(result.ok).toBe(true)
    return { entityId, historyId: call('events:mergeHistory')[0].id }
  }

  it('只能撤销指定实体的指定记录，不能动其他实体的最新合并', () => {
    const store = getStore()!
    const a = merge('merge-a')
    const b = merge('merge-b')
    expect(call('events:undoMerge')).toMatchObject({ ok: false })
    expect(call('events:undoMerge', { ...a, historyId: b.historyId })).toMatchObject({ ok: false })
    expect(call('events:undoMerge', a)).toMatchObject({ ok: true })
    expect(store.manualEvents.list(a.entityId)).toHaveLength(2)
    expect(store.manualEvents.list(b.entityId)).toHaveLength(1)
    expect(call('events:mergeHistory')[0].id).toBe(b.historyId)
    expect(call('events:undoMerge', a)).toMatchObject({ ok: false })
  })

  it('同一实体有更新的合并时，不能用旧记录跳过最新一步', () => {
    const old = merge('twice')
    const { entityId } = old
    const keys = pair(entityId, 'second')
    expect(call('events:merge', { entityId, keys })).toMatchObject({ ok: true })
    const latest = { entityId, historyId: call('events:mergeHistory')[0].id }
    expect(call('events:undoMerge', old)).toMatchObject({ ok: false })
    expect(call('events:undoMerge', latest)).toMatchObject({ ok: true })
    expect(call('events:undoMerge', old)).toMatchObject({ ok: true })
  })

  it('即使拆分与合并落在同一毫秒，旧撤销也不得覆盖拆分', () => {
    const store = getStore()!
    const undo = merge('split')
    const { entityId } = undo
    const [merged] = store.manualEvents.list(entityId)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(merged!.updatedAt)
    try {
      expect(call('events:split', {
        entityId, key: 'manual:' + merged!.id, itemIds: [merged!.itemIds[0]]
      })).toMatchObject({ ok: true })
    } finally {
      clock.mockRestore()
    }
    const before = store.manualEvents.list(entityId)
    expect(call('events:undoMerge', undo)).toMatchObject({ ok: false })
    expect(store.manualEvents.list(entityId)).toEqual(before)
  })

  it('拒绝重复或混入别的实体的事件，全部保留原状', () => {
    const entityId = 'mixed'
    const keys = pair(entityId)
    const foreign = pair('foreign')
    for (const bad of [[keys[0], keys[0]], [...keys, foreign[0]]]) {
      expect(call('events:merge', { entityId, keys: bad })).toMatchObject({ ok: false })
    }
    expect(getStore()!.manualEvents.list(entityId)).toHaveLength(2)
    expect(getStore()!.manualEvents.list('foreign')).toHaveLength(2)
  })

  it('写历史失败时，合并与撤销都必须回滚', () => {
    const store = getStore()!
    const entityId = 'rollback'
    const keys = pair(entityId)
    const fail = () => { throw new Error('写历史失败') }
    const write = vi.spyOn(store.settings, 'set')
    try {
      write.mockImplementationOnce(fail)
      expect(() => call('events:merge', { entityId, keys })).toThrow('写历史失败')
      expect(store.manualEvents.list(entityId)).toHaveLength(2)
      expect(call('events:merge', { entityId, keys })).toMatchObject({ ok: true })
      const undo = { entityId, historyId: call('events:mergeHistory')[0].id }
      write.mockImplementationOnce(fail)
      expect(() => call('events:undoMerge', undo)).toThrow('写历史失败')
      expect(store.manualEvents.list(entityId)).toHaveLength(1)
      expect(call('events:undoMerge', undo)).toMatchObject({ ok: true })
    } finally {
      write.mockRestore()
    }
  })
})

it('Webhook 接口只读指纹，保存状态不回传地址，旧测试回执不覆盖新配置', async () => {
  const url = 'https://hooks.slack.com/services/IPC_MARKER?token=TOKEN_MARKER'
  const config = { enabled: true, platform: 'slack', webhookUrl: url }
  const encryption = vi.spyOn(safeStorage, 'isEncryptionAvailable')
  const delayed = Promise.withResolvers<Response>()
  const request = vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(new Response('SERVER_MARKER', { status: 403 }))
  try {
    expect(call('push:set', config)).toMatchObject({ ok: false })
    expect(call('push:get')).toMatchObject({ enabled: false, hasWebhook: false })
    encryption.mockReturnValue(true)
    expect(call('push:set', config)).toEqual({ ok: true })
    const state = call('push:get')
    expect(state).toMatchObject({ enabled: true, platform: 'slack', hasWebhook: true, maskedWebhook: expect.stringMatching(/^[a-f\d]{8}$/) })
    expect(state).not.toHaveProperty('webhookUrl')
    expect(JSON.stringify(state)).not.toContain('_MARKER')
    const first = call('push:test')
    expect(call('push:set', { ...config, webhookUrl: url + '2' })).toEqual({ ok: true })
    const second = await call('push:test')
    expect(second).toMatchObject({ ok: false, error: expect.stringContaining('403') })
    delayed.resolve(new Response('ok'))
    await first
    const latest = call('push:get')
    expect(latest.lastError).toContain('403')
    expect(JSON.stringify([second, latest])).not.toContain('_MARKER')
    expect(call('push:set', { enabled: true, platform: 'generic' })).toEqual({ ok: true })
    expect(call('push:get')).not.toHaveProperty('lastAt')
    expect(call('push:get')).not.toHaveProperty('lastError')
    expect(call('push:set', { ...config, enabled: false, webhookUrl: '' })).toEqual({ ok: true })
    expect(call('push:get')).toMatchObject({ enabled: false, hasWebhook: false })
    expect((await call('push:test')).ok).toBe(false)
    expect(request).toHaveBeenCalledTimes(2)
  } finally {
    request.mockRestore()
    encryption.mockRestore()
  }
})

it('SMTP 测试回执绑定本次配置及尝试，改主机不能沿用旧密码', async () => {
  const { app } = await import('electron')
  const email = await import('../src/main/email')
  const data = vi.spyOn(app, 'getPath').mockReturnValue(dir)
  const encryption = vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(true)
  const config = { enabled: true, host: 'first.invalid', port: 587, secure: false, user: 'a@example.org', from: '', to: 'a@example.org' }
  const delayed = Promise.withResolvers<{ ok: boolean }>()
  const later = Promise.withResolvers<{ ok: boolean }>()
  const send = vi.spyOn(email, 'sendEmail').mockReturnValueOnce(delayed.promise).mockReturnValueOnce(later.promise)
    .mockResolvedValue({ ok: false, error: 'SMTP 拒收邮件（550）' })
  try {
    expect(call('email:set', { ...config, password: 'PRIVATE_MARKER' })).toEqual({ ok: true })
    expect(call('email:set', { ...config, host: 'new.invalid' }).ok).toBe(false)
    expect(call('email:get').host).toBe(config.host)
    expect(JSON.stringify(call('email:get'))).not.toContain('PRIVATE_MARKER')
    const first = call('email:test')
    expect(call('email:set', { ...config, to: 'b@example.org' })).toEqual({ ok: true })
    delayed.resolve({ ok: true })
    expect((await first).ok).toBe(false)
    expect(call('email:get')).not.toHaveProperty('lastAt')
    const second = call('email:test')
    expect((await call('email:test')).ok).toBe(false)
    later.resolve({ ok: true })
    expect((await second).ok).toBe(false)
    expect(call('email:get').lastError).toContain('550')
    expect(call('email:set', config)).toEqual({ ok: true })
    expect(call('email:get')).not.toHaveProperty('lastError')
    expect(call('email:get')).not.toHaveProperty('lastAt')
    expect(send).toHaveBeenCalledTimes(3)
  } finally {
    send.mockRestore()
    encryption.mockRestore()
    data.mockRestore()
  }
})
