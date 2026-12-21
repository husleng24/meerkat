import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { runBrief } from '../scripts/brief'
import { composeOnce } from '../scripts/compose-once'
import { createStore } from '../src/adapters/store-sqlite/store'
import { parseBriefTrace } from '../src/app/brief-trace'

it('历史命令区分同名模型和无新条目的简报，保留旧稿原文', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-list-'))
  const db = join(dir, 'meerkat.db')
  const store = createStore(db)
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const data = { topicId: 'ai', tokensIn: 0, tokensOut: 0, markdown: '# 原文', createdAt: 1 }
    store.briefs.save({ ...data, id: 'new', date: '2026-12-18', model: 'no-change',
      irJson: JSON.stringify({ version: 1, cited: [], kind: 'model' }) })
    store.briefs.save({ ...data, id: 'old', date: '2026-12-17', model: 'old',
      irJson: JSON.stringify({ version: 1, cited: [], noChange: true }) })
    const args = ['--topic', 'ai', '--db', db]
    runBrief(['list', ...args])
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining('2026-12-17  本期简报没有新条目'))
    runBrief(['list', ...args, '--json'])
    expect(JSON.parse(stdout.mock.lastCall![0])).toMatchObject([
      { date: '2026-12-18', noChange: false }, { date: '2026-12-17', noChange: true }
    ])
    runBrief(['show', ...args, '--date', '2026-12-17'])
    expect(stdout).toHaveBeenLastCalledWith('# 原文')
  } finally {
    stdout.mockRestore()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('成稿与历史命令按同一主题读写，拒稿不导出、不标记、不覆盖当日正文', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-compose-'))
  const db = join(dir, 'meerkat.db')
  const now = Date.parse('2026-11-01T16:15:00Z')
  const markdown = join(dir, '芯片-简报-2026-11-02.md')
  const store = createStore(db)
  try {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    vi.stubEnv('DEEPSEEK_API_KEY', 'test')
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetch = vi.spyOn(globalThis, 'fetch')
    const compose = (topic: string, content: string) => {
      fetch.mockImplementation(async () => Response.json({
        choices: [{ message: { content }, finish_reason: 'stop' }]
      }))
      return composeOnce(['--topic', topic, '--out-dir', dir, '--db', db])
    }

    store.sources.upsertMany(['s', 'other'].map((id) => ({
      id, name: id, kind: 'rss', enabled: true, tier: 1, failStreak: 0, bucketHint: 'product'
    })))
    store.topics.upsert({ ...store.topics.get('ai')!, id: 'chip', name: '芯片' })
    store.topics.setSources('ai', ['other'])
    store.topics.setSources('chip', ['s'])
    store.items.upsertMany(['晶圆扩产', '光刻机上市', '量子处理器', '其他主题', '昨日简报'].map((title, i) => ({
      id: String(i), title, sourceId: i === 3 ? 'other' : 's', url: 'https://example.org/' + i,
      summary: '', bucket: 'product', formulaVersion: 1, score: 10, alsoIn: [], fetchedAt: now - 3_600_000
    })))
    store.items.markBriefed(['4'], now - 3_600_000, 'chip')

    await expect(compose('芯片', '没有可核对的来源')).rejects.toThrow('未导出新简报')
    const latest = () => store.briefs.latest('chip')
    expect(parseBriefTrace(latest()?.irJson)).toMatchObject({ kind: 'preview', candidates: 3 })
    expect(store.items.briefedIds(now, 'chip').size).toBe(0)
    expect(existsSync(markdown)).toBe(false)

    await compose('chip', '- **晶圆扩产**\n  [来源](https://example.org/0)')
    const saved = latest()!
    expect(saved.id).toBe('2026-11-02-chip')
    expect(saved.markdown).toContain('# 芯片 简报 · 2026-11-02（周一）')
    expect(saved.markdown).toContain('2026-11-02 00:15')
    expect(saved.markdown).toContain('复用 1 个来源的 3 条本地素材')
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining('复用 1 个来源的 3 条本地素材，未重新抓取'))
    expect(parseBriefTrace(saved.irJson)).toMatchObject({ kind: 'model', cited: [{ itemId: '0' }] })
    expect(store.items.briefedIds(now, 'chip')).toEqual(new Set(['0']))
    expect(store.briefs.latest('ai')).toBeUndefined()
    expect(readFileSync(markdown, 'utf8')).toBe(saved.markdown)

    await expect(compose('chip', '错误链接 [来源](https://example.org/3)')).rejects.toThrow('已保留当天已有的简报')
    expect(latest()).toEqual(saved)
    expect(readFileSync(markdown, 'utf8')).toBe(saved.markdown)
    runBrief(['list', '--topic', '芯片', '--json', '--db', db])
    expect(JSON.parse(stdout.mock.lastCall![0])).toMatchObject([{ topicId: 'chip', date: '2026-11-02' }])
    runBrief(['show', '--topic', 'chip', '--date', '2026-11-02', '--db', db])
    expect(stdout).toHaveBeenLastCalledWith(saved.markdown)

    store.topics.upsert({ ...store.topics.get('ai')!, name: '芯 片' })
    await compose('chip', '- **光刻机上市**\n  [来源](https://example.org/1)')
    expect(readFileSync(join(dir, '芯片-简报~chip-2026-11-02.md'), 'utf8')).toBe(latest()?.markdown)
    expect(readFileSync(markdown, 'utf8')).toBe(saved.markdown)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
