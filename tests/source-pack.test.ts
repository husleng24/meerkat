import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import * as http from '../src/adapters/http/client'
import { fetcherFor, fetchSource } from '../src/adapters/sources'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { seedSources } from '../src/app/seed-sources'
import { seedDefaultMembership } from '../src/app/topics'
import { parseTopicPresets, seedTopicPresets } from '../src/app/topic-presets'
import { applyImport, buildPack, parsePack, planImport } from '../src/app/source-pack'
import { validateSource } from '../src/app/source-edit'
import { SOURCE_KINDS, type Source } from '../src/core/domain/types'

const topicPresets = parseTopicPresets(JSON.parse(readFileSync('resources/topic-presets.json', 'utf8')))

const source = (over: Partial<Source> = {}): Source => ({
  id: 's1',
  name: 'S1',
  kind: 'rss',
  url: 'https://example.com/feed',
  tier: 2,
  bucketHint: 'research',
  enabled: true,
  failStreak: 0,
  ...over
})

const pack = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  format: 'meerkat/source-pack',
  version: 1,
  exportedAt: '2026-11-12T00:00:00.000Z',
  domains: [{ id: 'ai', name: 'AI' }],
  topics: [],
  sources: [],
  ...over
})

describe('源包与抓取器契约', () => {
  const url = 'https://www.anthropic.com/news'

  it.each(['rss', 'atom', 'html', 'anthropic'] as const)('%s 缺少有效订阅地址时不能导入', kind => {
    for (const invalid of [undefined, ' ', 'https://']) {
      expect(() => parsePack(pack({ sources: [source({ kind, url: invalid })] }))).toThrow('url')
    }
  })

  it.each([undefined, ' ', 'UC123', 'UC' + 'a'.repeat(23)])('拒绝无效频道 ID · %s', channelId => {
    expect(() => parsePack(pack({ sources: [source({ kind: 'youtube', channelId })] }))).toThrow('channelId')
  })

  it.each(['arxiv', 'hn', 'github-trending', 'hfpapers'] as const)('%s 有内置地址，可手工添加和导入', kind => {
    const entry = source({ kind, url: undefined })
    expect(parsePack(pack({ sources: [entry] })).sources[0]?.kind).toBe(kind)
    expect(validateSource({ name: entry.name, kind, tier: 2, bucketHint: 'research' }, [])).toMatchObject({
      ok: true, source: { kind }
    })
  })

  it('手工新增不能重复订阅已有的内置默认来源，arXiv 自定义分类仍可单独订阅', () => {
    const store = createMemoryStore()
    try {
      seedSources(store, JSON.parse(readFileSync('resources/sources.json', 'utf8')))
      const sources = store.sources.list()
      const input = { name: '我的订阅', tier: 1, bucketHint: 'research', kind: 'arxiv' }
      for (const kind of ['arxiv', 'hn', 'github-trending', 'hfpapers']) {
        expect(validateSource({ ...input, kind }, sources)).toMatchObject({
          ok: false, error: expect.stringContaining('该订阅已存在')
        })
      }
      const custom = { ...sources.find((s) => s.kind === 'arxiv')!, parser: 'cs.RO' }
      expect(validateSource(input, [custom]).ok).toBe(true)
      expect(validateSource({ ...input, kind: 'hfpapers', url: 'https://example.com/papers' }, sources).ok).toBe(true)
    } finally {
      store.close()
    }
  })

  it('每个 v1 类型通过导入校验后都能路由到抓取器', () => {
    for (const kind of SOURCE_KINDS) {
      const parsed = parsePack(pack({ sources: [{ ...source(), kind, url, channelId: 'UC' + 'x'.repeat(22) }] }))
      expect(fetcherFor(source(parsed.sources[0])), kind).toBeDefined()
    }
  })

  it.each(['html', 'anthropic'] as const)('%s 要求有效地址，导入后可抓取、编辑并原样导出', async (kind) => {
    const store = createMemoryStore()
    const entry = source({ kind, url })
    for (const invalid of [undefined, 'file:///tmp/news']) {
      expect(() => parsePack(pack({ sources: [{ ...entry, url: invalid }] }))).toThrow(/url/)
    }
    applyImport(store, parsePack(pack({ sources: [entry] })))
    const saved = store.sources.get(entry.id)!
    const request = vi.spyOn(http, 'httpGet').mockResolvedValue({
      status: 200, contentType: 'text/html',
      body: '<time>2026-11-02</time><a href="/news/release"><img alt="发布内容"></a>'
    })
    try {
      const result = await fetchSource(saved, { now: 0, windowHours: 24 })
      expect(request).toHaveBeenCalledWith(url, {})
      expect(result).toMatchObject({ ok: true, items: [{ title: '发布内容', url: url + '/release' }] })
    } finally {
      request.mockRestore()
    }
    expect(validateSource({ id: saved.id, name: '新名称', tier: 2, bucketHint: 'research', url }, [saved]))
      .toMatchObject({ ok: true, source: { kind } })
    const exported = parsePack(buildPack(store, { kind: 'all' }))
    expect(exported.sources).toMatchObject([{ kind, url }])
    const restored = createMemoryStore()
    applyImport(restored, exported)
    expect(restored.sources.get(saved.id)).toMatchObject({ kind, url })
  })

  it('anthropic 与内置 html 订阅对齐，其他类型仍然冲突', () => {
    const store = createMemoryStore()
    applyImport(store, parsePack(pack({ sources: [source({ kind: 'html', url })] })))
    const incoming = (kind: Source['kind']) => parsePack(pack({ sources: [source({ id: 'news', kind, url })] }))
    applyImport(store, incoming('anthropic'))
    expect(store.sources.list()).toMatchObject([{ id: 's1', url }])
    expect(() => applyImport(store, incoming('rss'))).toThrow(/类型冲突/)
  })
})

describe('source pack：导出', () => {
  it('手工新增长路径且前缀相同的订阅，生成的 ID 和主题引用都能回读', () => {
    const store = createMemoryStore()
    const urls = ['one', 'two'].map((end) => `https://example.com/${'a'.repeat(120)}/${end}`)
    for (const url of urls) {
      const result = validateSource({ name: '长路径', kind: 'rss', tier: 2, bucketHint: 'research', url }, store.sources.list())
      if (!result.ok) throw new Error(result.error)
      store.sources.upsert(result.source)
      store.topics.addSource('ai', result.source.id)
    }
    const restored = createMemoryStore()
    applyImport(restored, parsePack(buildPack(store, { kind: 'all' })))
    expect(restored.sources.list().map((s) => s.url).sort()).toEqual(urls)
    expect(restored.topics.sourceIds('ai')).toHaveLength(2)
    restored.close()
    store.close()
  })

  it('旧库中两个主题使用同一频道的不同记录，可分主题导出并恢复全部归属', () => {
    const old = createMemoryStore()
    const restored = createMemoryStore()
    const video = source({ kind: 'youtube', channelId: 'UC' + 'x'.repeat(22) })
    old.sources.upsert(video)
    old.sources.upsert({ ...video, id: 's2', name: '频道别名' })
    old.topics.upsert({ ...old.topics.get('ai')!, id: 'dev', name: '开发工具' })
    old.topics.setSources('ai', ['s1'])
    old.topics.setSources('dev', ['s2'])
    expect(() => buildPack(old, { kind: 'all' })).toThrow('频道重复')
    for (const topicId of ['ai', 'dev']) {
      const exported = buildPack(old, { kind: 'topic', topicId })
      applyImport(restored, parsePack(JSON.parse(JSON.stringify(exported))))
    }
    expect(restored.sources.list()).toHaveLength(1)
    expect(restored.topics.sourceIds('ai')).toEqual(['s1'])
    expect(restored.topics.sourceIds('dev')).toEqual(['s1'])
    expect(old.topics.sourceIds('dev')).toEqual(['s2'])
    old.close()
    restored.close()
  })

  it('主题包只带该主题的源和领域，不带排程与健康度', () => {
    const store = createMemoryStore()
    store.sources.upsert(source({ id: 'a', name: 'A' }))
    store.sources.upsert(source({ id: 'b', name: 'B', url: 'https://example.com/b' }))
    store.topics.upsert({
      id: 'robotics',
      name: '机器人',
      domainId: 'ai',
      enabled: true,
      hour: 9,
      minute: 15,
      editorialFocus: '只关注人形机器人融资与失败',
      createdAt: 1,
      updatedAt: 1
    })
    store.topics.setSources('robotics', ['a'])

    const p = buildPack(store, { kind: 'topic', topicId: 'robotics' })
    expect(p.sources.map((s) => s.id)).toEqual(['a'])
    expect(p.topics).toHaveLength(1)
    expect(p.topics[0]?.focus).toBe('只关注人形机器人融资与失败')
    expect(p.topics[0]).not.toHaveProperty('hour')
    expect(p.topics[0]).not.toHaveProperty('minute')
    expect(p.topics[0]).not.toHaveProperty('enabled')
    expect(p.sources[0]).not.toHaveProperty('failStreak')
    expect(p.domains.map((d) => d.id)).toEqual(['ai'])

    store.close()
  })

  it('全部包包含所有源与主题', () => {
    const store = createMemoryStore()
    store.sources.upsert(source({ id: 'a', name: 'A' }))
    const p = buildPack(store, { kind: 'all' })
    expect(p.sources.map((s) => s.id)).toEqual(['a'])
    expect(p.topics.map((t) => t.id)).toContain('ai')
    store.close()
  })
})

describe('source pack：校验', () => {
  it('允许同名源，但重复频道和规范化后相同的地址必须拒绝', () => {
    const video = { id: 'v', name: '频道', kind: 'youtube', channelId: 'UC' + 'a'.repeat(22), tier: 2, bucketHint: 'research' }
    expect(() => parsePack(pack({ sources: [video, { ...video, id: 'v2', name: '频道二' }] }))).toThrow('频道重复')
    const tracked = source({ id: 's2', url: 'https://example.com/feed?utm_medium=mail' })
    expect(() => parsePack(pack({ sources: [source(), tracked] }))).toThrow('URL 重复')
  })

  it('拒绝错误的 format / version', () => {
    expect(() => parsePack(pack({ format: 'other' }))).toThrow('不是 Meerkat source pack')
    expect(() => parsePack(pack({ version: 2 }))).toThrow('不支持的包版本')
  })

  it('拒绝重复 id 与悬空源引用', () => {
    expect(() =>
      parsePack(
        pack({
          sources: [
            source({ id: 'a', name: 'A' }),
            source({ id: 'a', name: 'B', url: 'https://example.org/b' })
          ]
        })
      )
    ).toThrow('源 id 重复')

    expect(() =>
      parsePack(
        pack({
          topics: [{ id: 't', name: 'T', domainId: 'ai', sources: ['missing'] }]
        })
      )
    ).toThrow('引用了不存在的源')
  })
})

describe('source pack：导入', () => {
  it('真实默认全量包能同库往返、恢复到空库、重复导入，保留两条同名订阅及各自的归属', () => {
    const original = createMemoryStore()
    seedSources(original, JSON.parse(readFileSync('resources/sources.json', 'utf8')))
    seedDefaultMembership(original)
    seedTopicPresets(original, topicPresets)
    const exported = buildPack(original, { kind: 'all' })
    const parsed = parsePack(JSON.parse(JSON.stringify(exported)))
    const restored = createMemoryStore()
    for (const db of [original, restored]) {
      applyImport(db, parsed)
      const again = applyImport(db, parsed)
      expect(again.counts.sources.create).toBe(0)
      expect(again.counts.topics.create).toBe(0)
      expect(db.sources.list()).toHaveLength(exported.sources.length)
      expect(db.sources.list().filter((s) => s.name === 'Latent Space').map((s) => s.kind).sort())
        .toEqual(['rss', 'youtube'])
      for (const topic of exported.topics) {
        expect(db.topics.sourceIds(topic.id).sort()).toEqual([...topic.sources].sort())
      }
      db.close()
    }
  })

  it('同名不同地址不能覆盖；同频道即使改名也应复用本机 id', () => {
    const store = createMemoryStore()
    store.sources.upsert(source())
    const channel = { kind: 'youtube', channelId: 'UC' + 'b'.repeat(22), tier: 2, bucketHint: 'research' } as const
    store.sources.upsert({ ...channel, id: 'local', name: '原频道', enabled: true, failStreak: 2 })
    const p = parsePack(pack({
      sources: [
        source({ id: 's2', url: 'https://other.example/feed' }),
        { ...channel, id: 'video', name: 'S1' }
      ],
      topics: [{ id: 'ai', name: 'AI 综合', domainId: 'ai', sources: ['s2', 'video'] }]
    }))
    applyImport(store, p)
    expect(store.sources.get('s1')?.url).toBe('https://example.com/feed')
    expect(store.sources.get('local')).toMatchObject({ name: 'S1', failStreak: 2 })
    expect(store.topics.sourceIds('ai').sort()).toEqual(['local', 's2'])
    store.close()
  })

  it('id 与订阅地址命中不同源或两条配置命中同一个源时，中止导入', () => {
    const store = createMemoryStore()
    store.sources.upsert(source())
    store.sources.upsert(source({ id: 's2', name: 'S2', url: 'https://other.example/feed' }))
    const conflict = parsePack(pack({ sources: [source({ url: 'https://other.example/feed' })] }))
    expect(() => applyImport(store, conflict)).toThrow('冲突')
    const duplicate = parsePack(pack({ sources: [
      source({ url: 'https://new.example/feed' }), source({ id: 's3', name: 'S3' })
    ] }))
    expect(() => applyImport(store, duplicate)).toThrow('冲突')
    expect(store.sources.get('s1')?.url).toBe('https://example.com/feed')
    store.close()
  })

  it.each(['主题', '领域'])('按 ID 和旧名称命中同一本机%s时，预览和应用均拒绝，顺序不影响结果', (kind) => {
    const store = createMemoryStore()
    try {
      store.sources.upsert(source({ id: 'old', url: 'https://example.com/old', failStreak: 3 }))
      store.topics.setSources('ai', ['old'])
      const snapshot = () => ({
        domains: store.domains.list(),
        topics: store.topics.list(),
        sources: store.sources.list(),
        membership: store.topics.sourceIds('ai')
      })
      const before = snapshot()
      const domains = [{ id: 'ai', name: '新领域名' }]
      const topics = [{ id: 'ai', name: '新主题名', domainId: 'ai', sources: ['s1'] }]
      if (kind === '领域') domains.push({ id: 'other', name: 'AI' })
      else topics.push({ id: 'other', name: 'AI 综合', domainId: 'ai', sources: ['s2'] })
      const sources = [source(), source({ id: 's2', url: 'https://example.com/two' })]

      const conflict = new RegExp(`${kind}.*冲突.*other.*ai`)
      for (const records of [{ domains, topics }, { domains: domains.toReversed(), topics: topics.toReversed() }]) {
        const parsed = parsePack(pack({ ...records, sources }))
        expect(() => planImport(store, parsed)).toThrow(conflict)
        expect(() => applyImport(store, parsed)).toThrow(conflict)
        expect(snapshot()).toEqual(before)
      }
    } finally {
      store.close()
    }
  })

  it('预览后本机主题改名导致新冲突，确认时重新匹配并保留改名', () => {
    const store = createMemoryStore()
    try {
      const parsed = parsePack(pack({ topics: [
        { id: 'ai', name: '新主题名', domainId: 'ai', sources: [] },
        { id: 'other', name: '机器学习', domainId: 'ai', sources: [] }
      ] }))
      expect(planImport(store, parsed).counts.topics).toEqual({ update: 1, create: 1 })
      const renamed = { ...store.topics.get('ai')!, name: '机器学习' }
      store.topics.upsert(renamed)
      expect(() => applyImport(store, parsed)).toThrow('主题归属冲突')
      expect(store.topics.list()).toEqual([renamed])
    } finally {
      store.close()
    }
  })

  it('按 ID 改名不得与未导入主题重名，拒绝整个包，交换名称后仍可往返', () => {
    const store = createMemoryStore()
    try {
      const current = store.topics.get('ai')!
      store.topics.upsert({ ...current, id: 'chip', name: '芯片' })
      const chip = { id: 'chip', name: current.name, domainId: 'ai', sources: ['s1'] }
      const incoming = parsePack(pack({ sources: [source()], topics: [chip] }))
      expect(() => planImport(store, incoming)).toThrow(/主题.*重复/)
      expect(() => applyImport(store, incoming)).toThrow(/主题.*重复/)
      expect(store.topics.get('chip')?.name).toBe('芯片')
      expect(store.sources.get('s1')).toBeUndefined()
      const ai = { id: 'ai', name: '芯片', domainId: 'ai', sources: [] }
      applyImport(store, { ...incoming, topics: [chip, ai] })
      expect(buildPack(store, { kind: 'all' }).topics).toEqual(expect.arrayContaining([chip, ai]))
    } finally {
      store.close()
    }
  })

  it('旧库同名主题不能靠名称盲选或分包覆盖，按 ID 解开冲突后可分别恢复', () => {
    const store = createMemoryStore()
    const fresh = createMemoryStore()
    try {
      const current = store.topics.get('ai')!
      store.sources.upsert(source())
      store.topics.setSources('ai', ['s1'])
      store.topics.upsert({ ...current, id: 'other' })
      const topic = { id: 'third', name: current.name, domainId: 'ai', sources: [] }
      expect(() => applyImport(store, parsePack(pack({ topics: [topic] })))).toThrow(/主题.*重复/)
      expect(() => buildPack(store, { kind: 'topic', topicId: 'other' })).toThrow(/主题.*重复/)
      applyImport(store, parsePack(pack({ topics: [{ ...topic, id: 'other', name: '其他' }] })))
      for (const topicId of ['ai', 'other']) applyImport(fresh, buildPack(store, { kind: 'topic', topicId }))
      expect(fresh.topics.sourceIds('ai')).toEqual(['s1'])
      expect(fresh.topics.get('other')?.name).toBe('其他')
      expect(fresh.topics.sourceIds('other')).toEqual([])
    } finally {
      fresh.close()
      store.close()
    }
  })

  it('同名领域、主题按类别独立匹配，保留本机 ID 和排程', () => {
    const store = createMemoryStore()
    try {
      const local = { ...store.topics.get('ai')!, enabled: false, hour: 11, minute: 42 }
      store.topics.upsert(local)
      const parsed = parsePack(pack({
        domains: [{ id: 'remote', name: 'AI' }],
        sources: [source({ id: 'ai' })],
        topics: [{ id: 'remote', name: local.name, domainId: 'remote', sources: ['ai'] }]
      }))
      const now = local.updatedAt + 1000
      const plan = planImport(store, parsed, now)
      expect(applyImport(store, parsed, now)).toEqual(plan)
      expect(store.domains.list().map((d) => d.id)).toEqual(['ai'])
      expect(store.topics.list()).toEqual([{ ...local, updatedAt: now }])
      expect(store.topics.sourceIds('ai')).toEqual(['ai'])
    } finally {
      store.close()
    }
  })

  it('新主题默认 08:30，源与归属一次建好', () => {
    const store = createMemoryStore()
    const p = parsePack(
      pack({
        sources: [{ id: 'a', name: 'A', kind: 'rss', url: 'https://example.com/a', tier: 2, bucketHint: 'research' }],
        topics: [{ id: 'robotics', name: '机器人', domainId: 'ai', sources: ['a'] }]
      })
    )
    const plan = applyImport(store, p)

    expect(plan.counts.sources.create).toBe(1)
    expect(plan.counts.topics.create).toBe(1)
    const topic = store.topics.get('robotics')
    expect(topic?.hour).toBe(8)
    expect(topic?.minute).toBe(30)
    expect(store.topics.sourceIds('robotics')).toEqual(['a'])
    store.close()
  })

  it('同名主题整组替换源归属，但保留本机排程与源健康度', () => {
    const store = createMemoryStore()
    store.sources.upsert(
      source({
        id: 'old-source',
        name: 'arXiv cs.RO',
        url: 'https://new.example/feed?utm_medium=mail',
        lastOkAt: 1234,
        lastError: '网络不可用',
        failStreak: 3
      })
    )
    store.sources.upsert(source({ id: 'extra', name: 'Extra', url: 'https://extra.example/feed' }))
    store.topics.upsert({
      id: 'robotics',
      name: '机器人',
      domainId: 'ai',
      enabled: false,
      hour: 9,
      minute: 15,
      createdAt: 1,
      updatedAt: 1
    })
    store.topics.setSources('robotics', ['old-source', 'extra'])

    const p = parsePack(
      pack({
        sources: [
          {
            id: 'pack-source',
            name: 'arXiv cs.RO',
            kind: 'rss',
            url: 'https://new.example/feed',
            tier: 2,
            bucketHint: 'research'
          }
        ],
        topics: [{ id: 'pack-topic', name: '机器人', domainId: 'ai', enabled: true, sources: ['pack-source'] }]
      })
    )
    const plan = planImport(store, p)
    expect(plan.counts.sources.update).toBe(1)
    expect(plan.sources[0]?.source).toMatchObject({ lastOkAt: 1234, lastError: '网络不可用' })
    expect(plan.counts.topics.update).toBe(1)
    applyImport(store, p)

    const topic = store.topics.get('robotics')
    expect(topic?.enabled).toBe(false)
    expect(topic?.hour).toBe(9)
    expect(topic?.minute).toBe(15)
    expect(store.topics.sourceIds('robotics')).toEqual(['old-source'])
    const updated = store.sources.get('old-source')
    expect(updated?.url).toBe('https://new.example/feed')
    expect(updated).toMatchObject({ failStreak: 3, lastOkAt: 1234, lastError: '网络不可用' })
    // 导入只换主题归属，不删库里没进包/没进主题的源
    expect(store.sources.get('extra')).toBeDefined()
    store.close()
  })

  it('导出再导入是幂等的', () => {
    const store = createMemoryStore()
    store.sources.upsert(source({ id: 'a', name: 'A' }))
    store.topics.upsert({
      id: 'robotics',
      name: '机器人',
      domainId: 'ai',
      enabled: true,
      hour: 9,
      minute: 15,
      createdAt: 1,
      updatedAt: 1
    })
    store.topics.setSources('robotics', ['a'])

    const exported = buildPack(store, { kind: 'all' })
    const plan = applyImport(store, parsePack(JSON.parse(JSON.stringify(exported))))

    expect(plan.counts.sources.create).toBe(0)
    expect(plan.counts.topics.create).toBe(0)
    expect(store.topics.get('robotics')?.hour).toBe(9)
    expect(store.topics.sourceIds('robotics')).toEqual(['a'])
    store.close()
  })
})
