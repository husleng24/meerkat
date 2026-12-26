import { spawnSync } from 'node:child_process'
import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, onTestFinished } from 'vitest'
import Database from 'better-sqlite3'
import { MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { createStore } from '../src/adapters/store-sqlite/store'
import { refreshStories } from '../src/app/story-tracking'
import { productForSource } from '../src/core/domain/product'
import { drawWeek, freezeWeek, scoreAudits } from '../scripts/trial/audit'
import { prepareAuditExample } from '../scripts/trial/audit-example'

const days = ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']
const read = (name: string) => JSON.parse(readFileSync(name, 'utf8'))
const write = (name: string, value: unknown) => writeFileSync(name, JSON.stringify(value))

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-audit-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, '合成')
  prepareAuditExample(home)
  const { weeks, replayAt, ...scope } = read(join(home, 'plan.json'))
  const request = { ...scope, ...weeks[0] }
  const db = join(home, 'isolated.db')
  const store = createStore(db, { readOnly: true })
  onTestFinished(() => store.close())
  return { home, db, store, request, now: Date.parse(replayAt) }
}

it('七项中只选 01–04，旧待看、已读、通知失败和整周暂停各自分列', () => {
  const { store, request, now, db } = fixture()
  const bytes = readFileSync(db)
  const sample = drawWeek(store, request, now)
  expect(sample).toMatchObject({
    candidates: ['01', '02', '03', '04'], population: 4, selected: '01',
    inactive: ['07'], reminded: ['05', '06'], unknown: []
  })
  expect(sample.rows).toMatchObject([
    { checks: 1, gaps: 0 }, { checks: 1, gaps: 0 }, { checks: 2, gaps: 2 }, { checks: 0 },
    { reminders: 1 }, { reminders: 1, progress: 1, corrections: 1, deliveryFailed: 1 }, { checks: 0, initial: 'paused' }
  ])
  expect(sample.material).toMatchObject({ zone: 'Asia/Shanghai', start: '2027-01-04', next: '2027-01-11' })
  expect(sample.material?.checks[0]?.releases[0]).toMatchObject({
    stage: '预发布', url: expect.stringContaining('https://github.com/')
  })
  expect(store.stories.pendingPage(request.items[3].id, 0)).toHaveLength(1)
  expect(store.stories.pendingPage(request.items[4].id, 0)).toHaveLength(0)
  expect(sample).toEqual(drawWeek(store, { ...request, items: [...request.items].reverse() }, now))
  const reopened = createStore(db, { readOnly: true })
  try {
    expect(drawWeek(reopened, request, now)).toEqual(sample)
  } finally { reopened.close() }
  expect(readFileSync(db)).toEqual(bytes)
  for (const item of request.items) expect(JSON.stringify(sample)).not.toContain(item.id)
  expect(JSON.stringify(sample)).not.toMatch(/合成私密|复核密钥|原文内文/)
})

it('四个候选都能抽到，空池、单项、重复、缺记录和未结束周均有明确边界', () => {
  const { store, request, now } = fixture()
  const draw = (options: object) => drawWeek(store, { ...request, ...options }, now)
  const picks = Array.from({ length: 32 }, (_, i) => draw({ seed: 'trial' + i }).selected)
  expect(new Set(picks)).toEqual(new Set(['01', '02', '03', '04']))
  const items = request.items
  expect(draw({ items: items.slice(4) })).toMatchObject({ selected: null, population: 0 })
  expect(draw({ items: items.slice(3) })).toMatchObject({ selected: '04', population: 1 })
  expect(draw({ items: [items[1]] }).material?.checks[0]).toMatchObject({
    reason: expect.stringContaining('开启前'), releases: [{ stage: expect.stringContaining('正式'), url: expect.stringContaining('/tag/') }]
  })
  const failed = draw({ items: [items[2]] }).material
  expect(failed?.checks).toHaveLength(2)
  expect(failed?.checks.every(c => !c.complete && c.gap?.includes('503'))).toBe(true)
  expect(JSON.stringify(failed)).not.toContain('复核密钥')
  const unchecked = draw({ items: [items[3]] }).material
  expect(unchecked?.checks).toEqual([])
  expect(unchecked?.days.every(d => d.status === 'unchecked')).toBe(true)
  expect(draw({ items: [...items, { code: '08', id: 'missing' }] })).toMatchObject({ selected: null, unknown: ['08'] })
  expect(() => draw({ items: [...items, { ...items[1], code: '08' }] })).toThrow()
  expect(() => draw({ items: [...items, { code: '01', id: 'missing' }] })).toThrow()
  expect(() => draw({ day: '2027-01-03' })).toThrow()
  expect(() => draw({ zone: 'bad zone' })).toThrow()
  expect(() => drawWeek(store, request, Date.parse('2027-01-10T15:59:59Z'))).toThrow()
  expect(drawWeek(store, request, Date.parse('2027-01-10T16:00:00Z')).population).toBe(4)
})

it('后续补查和标为已看不改变旧周证据，脱离 SQLite 仍可复核', () => {
  const { home, db, store, request, now } = fixture()
  freezeWeek(home, request.day)
  const file = join(home, request.day, 'draw.json')
  const original = readFileSync(file)
  const before = drawWeek(store, request, now)
  const writer = createStore(db)
  try {
    const id = request.items[0].id
    const { productId, topicId } = writer.stories.get(id)!
    const source = writer.sources.list().find(s => productForSource(s) === productId)!
    refreshStories(writer, { topicId, now, itemIds: [],
      sourceStats: [{ sourceId: source.id, name: source.name, ok: false, note: 'HTTP 503 后续补查' }] })
    expect(writer.checks.events(id).at(-1)?.check).toMatchObject({ at: now, complete: false })
    const old = request.items[3].id
    writer.stories.markUpdateRead(writer.stories.pendingPage(old, 0)[0]!)
    expect(writer.stories.pendingPage(old, 0)).toEqual([])
  } finally { writer.close() }
  expect(drawWeek(store, request, now)).toEqual(before)
  expect(() => freezeWeek(home, request.day)).toThrow()
  expect(readFileSync(file)).toEqual(original)
  linkSync(db, join(home, 'no-access.db'))
  expect(scoreAudits(home).抽查周数.待核实).toBe(1)
})

it('只读旧版档案时未知单列，不迁移或抽样。空候选不生成核实记录', () => {
  const { home, request, now } = fixture()
  const file = join(home, 'legacy.db')
  const db = new Database(file)
  try {
    for (const name of ['report_version', 'story_fact_index', 'story_update_index']) {
      db.function(name, { varargs: true }, () => { throw new Error('空白旧库无历史') })
    }
    for (const step of MIGRATIONS.filter(m => m.version <= 37)) db.exec(step.up)
    db.pragma('user_version = 37')
    db.prepare(`INSERT INTO stories
      (id,title,query,aliases_json,topic_id,product_id,watch_json,status,created_at,updated_at)
      VALUES (?, 'Claude Code', 'Claude Code', '[]', 'ai', 'claude-code', '{"mode":"progress"}','active',1,1)`)
      .run(request.items[0].id)
  } finally { db.close() }
  const before = readFileSync(file)
  const legacy = createStore(file, { readOnly: true })
  try {
    const result = drawWeek(legacy, { ...request, items: request.items.slice(0, 1) }, now)
    expect(result).toMatchObject({ selected: null, unknown: ['01'] })
  } finally { legacy.close() }
  expect(readFileSync(file)).toEqual(before)
  const plan = read(join(home, 'plan.json'))
  write(join(home, 'plan.json'), { ...plan, items: plan.items.slice(4) })
  expect(freezeWeek(home, days[0]!)).toMatchObject({ 候选: 0, 状态: '本周不可比较' })
  expect(existsSync(join(home, days[0]!, 'review.json'))).toBe(false)
  expect(scoreAudits(home)).toMatchObject({ 抽查周数: { 无候选: 1, 未抽样: 3 }, 第90天: { 无提醒: '待验证' } })
})

it('范围缺一项，已知候选也不能抽，禁止伪造核实结论', () => {
  const { home } = fixture()
  const plan = read(join(home, 'plan.json'))
  plan.items.push({ code: '08', id: 'unknown' })
  write(join(home, 'plan.json'), plan)
  expect(freezeWeek(home, days[0]!)).toEqual({ 候选: 4, 历史不明: 1, 状态: '本周不可比较' })
  expect(existsSync(join(home, days[0]!, 'review.json'))).toBe(false)
  expect(scoreAudits(home)).toMatchObject({ 抽查周数: { 历史不明: 1, 已补录: 0 }, 第90天: { 无提醒: '待验证' } })
})

it('拒绝共享文件的硬链接，禁止未指定输入或实际样本指定合成时钟', () => {
  const { home } = fixture()
  const plan = read(join(home, 'plan.json'))
  write(join(home, 'plan.json'), { ...plan, sample: '真人实机' })
  expect(() => freezeWeek(home, days[0]!)).toThrow()
  write(join(home, 'plan.json'), plan)
  linkSync(join(home, 'isolated.db'), join(home, 'linked.db'))
  expect(() => freezeWeek(home, days[0]!)).toThrow(/独立文件/)
  const invalid = spawnSync(process.execPath, ['scripts/trial/audit.cjs', 'draw'], { encoding: 'utf8' })
  expect(invalid.status).toBe(1)
})

function review(home: string, index: number, fields: object) {
  const file = join(home, days[index]!, 'review.json')
  write(file, { ...read(file), ...fields })
}

it('冻结不重抽，未核实不作答，两周加两周仍报告漏报增加，缺少首尾周也待验证', () => {
  const { home } = fixture()
  for (const day of days) freezeWeek(home, day)
  const first = join(home, days[0]!, 'draw.json')
  const original = readFileSync(first)
  expect(() => freezeWeek(home, days[0]!)).toThrow()
  expect(readFileSync(first)).toEqual(original)
  expect(read(join(home, days[0]!, 'review.json'))).toMatchObject({
    result: null, independent: null, manual: null, population: 4, sample: '合成'
  })
  expect(scoreAudits(home)).toMatchObject({
    抽查周数: { 计划: 4, 待核实: 4 }, 第90天: { 无提醒: '待验证', 前期: { 样本: 0 } }
  })
  for (let i = 1; i < 4; i++) review(home, i, { result: i === 3 ? '漏报' : '无进展', independent: true, manual: i !== 3 })
  expect(scoreAudits(home).第90天?.无提醒).toBe('待验证')
  const answer = { result: '无进展', independent: true, manual: true }
  review(home, 0, answer)
  const summary = scoreAudits(home)
  expect(summary).toMatchObject({
    用户价值: '用户价值待验证', 第15天: { 真实任务: { 分子: 4 }, 合并阅读: { 分子: 4 }, 个人条件: { 分子: 3 } },
    第90天: { 效率: '过线', 复用: '过线', 无提醒: '漏报增加',
      前期: { 样本: 2, 抽样范围项次: 10, 手查: 2, 漏报: 0 }, 后期: { 样本: 2, 抽样范围项次: 12, 手查: 1, 漏报: 1 } }
  })
  expect(JSON.stringify(summary)).not.toMatch(/trial1|poolA|复核密钥|2027-|https:|合成私密|st-/)
  for (const patch of [{ result: '源缺失' }, { independent: false }, { manual: null }]) {
    review(home, 0, { ...answer, ...patch })
    expect(scoreAudits(home).第90天?.无提醒).toBe('待验证')
  }
  review(home, 0, answer)
  expect(scoreAudits(home)).toEqual(summary)
  const plan = read(join(home, 'plan.json'))
  write(join(home, 'plan.json'), { ...plan, scope: 'other' })
  expect(scoreAudits(home)).toMatchObject({ 抽查周数: { 计划变化: 4 }, 第90天: { 无提醒: '待验证' } })
  write(join(home, 'plan.json'), plan)
  expect(readFileSync(first)).toEqual(original)
  rmSync(join(home, days[0]!, 'review.json'))
  expect(scoreAudits(home)).toMatchObject({ 抽查周数: { 待核实: 1 }, 第90天: { 无提醒: '待验证' } })
  rmSync(join(home, days[3]!), { recursive: true })
  expect(scoreAudits(home)).toMatchObject({ 抽查周数: { 未抽样: 1 }, 第90天: { 无提醒: '待验证' } })
})

it('不接受改写抽样、跨周复制、重复周、改变范围与混合样本，命令行不回显文件内容或路径', () => {
  const { home } = fixture()
  freezeWeek(home, days[0]!)
  for (const [file, alterations] of [
    ['plan.json', [{ sample: '真人实机' }, { weeks: Array(2).fill({ day: days[0], period: '前期' }) }]],
    ['study.json', [{ sample: '真人模拟' }, { asOf: '2027-01-10' }, { start: '2027-01-05' }]],
    [days[0] + '/review.json', [{ day: days[1] }, { scope: 'poolB' }, { population: 42 }, { sample: '真人实机' }, { proof: 'other' }]],
    [days[0] + '/draw.json', [{ selected: '02' }, { population: 42 }]]
  ] as const) {
    const name = join(home, file)
    const prior = read(name)
    for (const patch of alterations) {
      write(name, { ...prior, ...patch })
      expect(() => scoreAudits(home)).toThrow()
    }
    write(name, prior)
  }
  const run = (...args: string[]) => spawnSync(process.execPath, args, { encoding: 'utf8' })
  const result = run('scripts/trial/score.cjs', '--audit', home)
  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual(scoreAudits(home))
  review(home, 0, { secret: '复核密钥' })
  for (const args of [['scripts/trial/score.cjs', '--audit', home], ['scripts/trial/audit.cjs', 'draw', home, '复核密钥']]) {
    const failure = run(...args)
    expect(failure.status).toBe(1)
    expect(failure.stdout + failure.stderr).not.toMatch(/复核密钥|2027-|tmp|meerkat-audit-|poolA|st-/)
  }
})
