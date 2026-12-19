import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { withProbeStore } from '../src/adapters/store-sqlite/selfcheck'
import { createStore } from '../src/adapters/store-sqlite/store'
import { grandfatherOnboarding, markOnboardingComplete, onboardingStatus, shouldDeferSchedule } from '../src/app/onboarding'
import { runElectronSelfCheck } from '../src/main/selfcheck'
import { seedSources } from '../src/app/seed-sources'

let dir: string
let file: string
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => name === 'userData' ? dir : join(dir, 'docs'),
    getAppPath: () => process.cwd(),
    getVersion: () => 'test'
  },
  nativeImage: {
    createFromPath: () => ({ isEmpty: () => false, getSize: () => ({ width: 32, height: 32 }) })
  }
}))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'meerkat-selfcheck-test-'))
  file = join(dir, 'meerkat.db')
  vi.stubGlobal('process', Object.assign(Object.create(process), { resourcesPath: dir }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})

describe('桌面自检隔离', () => {
  it.each(['rss', 'atom', 'youtube', 'unknown'] as const)('自检与首次灌库都拒绝不可执行的 %s 配置', (kind) => {
    const valid = { id: 'ok', name: '内置', kind: 'hn', tier: 1, bucketHint: 'research', enabled: true, failStreak: 0 } as const
    const entries = [valid, { ...valid, id: 'bad', kind }]
    const resources = mkdirSync(join(dir, 'resources', 'prompts'), { recursive: true })!
    writeFileSync(join(resources, 'sources.json'), JSON.stringify(entries))
    writeFileSync(join(resources, 'prompts', 'compose.zh.md'), readFileSync('resources/prompts/compose.zh.md'))
    const result = runElectronSelfCheck()
    expect(result.ok).toBe(false)
    expect(result.checks).toContainEqual(expect.objectContaining({
      name: '源配置 sources.json', ok: false, detail: expect.stringContaining('sources[1]')
    }))
    withProbeStore(dir, (store) => {
      expect(() => seedSources(store, entries)).toThrow('sources[1]')
      expect(store.sources.list()).toEqual([])
    })
  })

  it('首次启动前可重复验证写入和检索，不创建用户库或覆盖同名文件', () => {
    const marker = join(dir, '.write-probe')
    writeFileSync(marker, '保留')
    for (let i = 0; i < 2; i++) {
      const result = runElectronSelfCheck()
      expect(result.ok).toBe(true)
      expect(result.lines.join('\n')).toContain('写入并检索命中')
      expect(existsSync(file)).toBe(false)
      expect(readFileSync(marker, 'utf8')).toBe('保留')
      expect(readdirSync(dir).sort()).toEqual(['.write-probe', 'docs'])
    }
  })

  it('空库重复自检后仍显示引导，排程继续暂缓', () => {
    createStore(file).close()
    for (let i = 0; i < 2; i++) {
      expect(runElectronSelfCheck().ok).toBe(true)
      const store = createStore(file)
      try {
        expect(grandfatherOnboarding(store)).toBe(false)
        expect(onboardingStatus(store).shouldShow).toBe(true)
        expect(shouldDeferSchedule(store)).toBe(true)
        expect(store.items.count()).toBe(0)
        expect(store.sources.list()).toEqual([])
      } finally {
        store.close()
      }
    }
  })

  it('读取已有库的简报，不改用户数据或首启记录', () => {
    const store = createStore(file)
    const id = 'selfcheck-123'
    try {
      markOnboardingComplete(store)
      store.sources.upsert({
        id: 'local', name: '自选源', kind: 'rss', tier: 1, bucketHint: 'research', enabled: false, failStreak: 0
      })
      store.topics.setSources('ai', ['local'])
      store.topics.upsert({ ...store.topics.get('ai')!, enabled: false, hour: 11, minute: 12 })
      store.items.upsertMany([{
        id, sourceId: 'local', title: '我的文章', url: 'https://example.org/post', summary: '原文',
        bucket: 'research', score: 1, formulaVersion: 1, alsoIn: [], fetchedAt: 1
      }])
      store.flags.set(id, { isSaved: true })
      store.briefs.save({
        id: 'b', topicId: 'ai', date: '2026-11-02', markdown: '已有简报',
        model: 'none', tokensIn: 0, tokensOut: 0, createdAt: 1
      })
    } finally {
      store.close()
    }
    const before = readFileSync(file)
    for (let i = 0; i < 2; i++) {
      const result = runElectronSelfCheck()
      expect(result.ok).toBe(true)
      expect(result.lines.join('\n')).toContain('2026-11-02')
      expect(readFileSync(file).equals(before)).toBe(true)
    }
    const reopened = createStore(file)
    try {
      expect(shouldDeferSchedule(reopened)).toBe(false)
      expect(reopened.items.count()).toBe(1)
      expect(reopened.items.get(id)?.title).toBe('我的文章')
      expect(reopened.flags.get(id)?.isSaved).toBe(true)
      expect(reopened.sources.list()).toMatchObject([{ id: 'local', enabled: false }])
      expect(reopened.topics.sourceIds('ai')).toEqual(['local'])
      expect(reopened.topics.get('ai')).toMatchObject({ enabled: false, hour: 11, minute: 12 })
    } finally {
      reopened.close()
    }
  })

  it('待迁移的用户库只报告版本不符，不自动迁移', () => {
    const old = new Database(file)
    try {
      old.exec(MIGRATIONS[0]!.up)
      old.pragma('user_version = 1')
    } finally {
      old.close()
    }
    const before = readFileSync(file)
    const result = runElectronSelfCheck()
    expect(result.ok).toBe(false)
    expect(result.checks).toContainEqual(expect.objectContaining({
      name: '用户数据库（只读）', ok: false, detail: expect.stringContaining('v1')
    }))
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('用户库损坏时报告失败，仍独立验证临时库并清理', () => {
    writeFileSync(file, '损坏的用户库')
    const result = runElectronSelfCheck()
    expect(result.ok).toBe(false)
    expect(result.checks).toContainEqual(expect.objectContaining({ name: '用户数据库（只读）', ok: false }))
    expect(result.lines.join('\n')).toContain('写入并检索命中')
    expect(readFileSync(file, 'utf8')).toBe('损坏的用户库')
    expect(readdirSync(dir).sort()).toEqual(['docs', 'meerkat.db'])
  })

  it('探针异常时先关闭连接，再清理本次目录', () => {
    let readVersion: () => number
    expect(() => withProbeStore(dir, (store) => {
      readVersion = () => store.schemaVersion()
      throw new Error('模拟探针失败')
    })).toThrow('模拟探针失败')
    expect(readVersion!).toThrow(/closed|not open/i)
    expect(readdirSync(dir)).toEqual([])
  })
})
