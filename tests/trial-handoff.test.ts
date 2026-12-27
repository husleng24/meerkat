import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import Database from 'better-sqlite3'
import { MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { createStore } from '../src/adapters/store-sqlite/store'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { guide } from '../scripts/trial/guide'
import { freezeWeek, scoreAudits } from '../scripts/trial/audit'
import { prepareAuditExample } from '../scripts/trial/audit-example'

const first = '2027-01-04', second = '2027-01-11'
const setup = ['全部', '合成', 'poolA', 'Asia/Shanghai', 'trial1', first, '2', '2', '2027-02-01T00:00:00Z']
const bytes = (name: string) => readFileSync(name, 'utf8')
const read = (name: string) => JSON.parse(bytes(name))
const write = (name: string, data: unknown) => writeFileSync(name, JSON.stringify(data))

function fixture(plan = true) {
  const parent = mkdtempSync(join(tmpdir(), 'meerkat-handoff-'))
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }))
  const home = join(parent, '合成')
  prepareAuditExample(home, plan ? 'preset' : 'guide')
  return home
}

function cli(home: string, input: string[]) {
  return spawnSync(process.execPath, ['scripts/trial/audit.cjs', 'guide', home],
    { input: input.join('\n') + '\n', encoding: 'utf8' })
}

it('旧计划首周后修改种子或删掉已抽周，禁止换样', () => {
  const home = fixture(), file = join(home, 'plan.json')
  freezeWeek(home, first)
  const plan = read(file)
  for (const patch of [{ seed: 'trial2' }, { weeks: plan.weeks.slice(1) }]) {
    write(file, { ...plan, ...patch })
    expect(() => freezeWeek(home, second)).toThrow()
    expect(existsSync(join(home, second))).toBe(false)
  }
})

it('引导在首周抽样前已固定种子，预览取消不产生附属文件', () => {
  const home = fixture(false), file = join(home, 'plan.json')
  const list = readdirSync(home)
  const preview = cli(home, [...setup, '取消'])
  expect(preview.status).toBe(0)
  expect(preview.stdout.match(/Codex CLI/g)).toHaveLength(4)
  expect(preview.stdout).not.toMatch(/抽中|候选|st-/)
  expect(readdirSync(home)).toEqual(list)
  expect(cli(home, [...setup, '确认']).status).toBe(0)
  write(file, { ...read(file), seed: 'trial2' })
  expect(() => freezeWeek(home, first)).toThrow()
  expect(existsSync(join(home, first))).toBe(false)
})

async function run(home: string, answers: string[], beforeConfirm?: () => void | Promise<void>) {
  const lines: string[] = []
  let index = 0
  await guide(home, async prompt => {
    if (prompt.includes('输入「确认」')) await beforeConfirm?.()
    return answers[index++]
  }, line => lines.push(line))
  return lines.join('\n')
}

it('同名主题、暂停、归档与重建分别列出，按原序编号，禁止旧预览确认', async () => {
  const home = fixture(false)
  const db = join(home, 'isolated.db')
  const store = createStore(db)
  const target = { topicId: 'study01', productId: 'codex-cli' } as const
  const oldId = store.stories.list().find(row => row.topicId === target.topicId)!.id
  try {
    store.topics.upsert({ ...store.topics.get('study03')!, name: '合成私密01' })
    const time = Date.parse('2027-01-15T00:00Z')
    store.stories.update(oldId, { status: 'archived', updatedAt: time })
    const { token } = previewProduct(store, target, time + 1)
    expect(startProduct(store, { ...target, token }, time + 1).ok).toBe(true)
  } finally { store.close() }
  const preview = await run(home, ['取消'])
  expect(preview).toMatch(/1  Codex CLI · 合成私密01 · 已归档/)
  expect(preview).toMatch(/2  Codex CLI · 合成私密01 · 跟踪中/)
  expect(preview).toMatch(/4  Codex CLI · 合成私密01 · 跟踪中/)
  expect(preview).toContain('已暂停')
  expect(preview).not.toContain(oldId)
  const input = ['4 1 2', ...setup.slice(1), '确认']
  await expect(run(home, input, () => {
    const writer = createStore(db)
    try { writer.topics.upsert({ ...writer.topics.get('study03')!, name: '已变更' }) } finally { writer.close() }
  })).rejects.toThrow()
  const plan = join(home, 'plan.json')
  expect(existsSync(plan)).toBe(false)
  await run(home, input)
  expect(read(plan).items).toEqual([{ code: '01', id: oldId }, { code: '02', id: expect.any(String) },
    { code: '03', id: expect.any(String) }])
})

it('无路径、仓库、链接、缺失、未写完的副本与超前版本均拒绝，不在输入目录迁移', async () => {
  const home = fixture(false)
  expect(cli('', ['确认']).status).toBe(1)
  const db = join(home, 'isolated.db'), backup = join(home, '原件')
  symlinkSync(home, home + '-link', 'dir')
  for (const path of [process.cwd(), join(process.cwd(), 'docs'), home + '-link']) {
    await expect(run(path, ['取消'])).rejects.toThrow()
  }
  renameSync(db, backup)
  await expect(run(home, ['取消'])).rejects.toThrow()
  for (const link of [linkSync, symlinkSync]) {
    link(backup, db)
    await expect(run(home, ['取消'])).rejects.toThrow()
    rmSync(db)
  }
  renameSync(backup, db)
  for (const suffix of ['-wal', '-shm', '-journal']) {
    symlinkSync(backup, db + suffix)
    await expect(run(home, ['取消'])).rejects.toThrow()
    rmSync(db + suffix)
  }
  writeFileSync(db + '-wal', '未写完')
  await expect(run(home, ['取消'])).rejects.toThrow()
  rmSync(db + '-wal')
  const future = new Database(db)
  try { future.pragma('user_version = 999') } finally { future.close() }
  const before = readFileSync(db)
  await expect(run(home, ['取消'])).rejects.toThrow(/版本/)
  expect(readFileSync(db)).toEqual(before)
  expect(readdirSync(home).sort()).toEqual(['isolated.db', 'study.json'])
})

it('v37 产品可选但历史不明，原件不迁移且不能生成核对单', async () => {
  const home = fixture(false), file = join(home, 'isolated.db')
  rmSync(file)
  const legacy = new Database(file)
  try {
    for (const name of ['report_version', 'story_fact_index', 'story_update_index']) {
      legacy.function(name, { varargs: true }, () => { throw new Error('空白旧库无历史') })
    }
    for (const step of MIGRATIONS.filter(m => m.version <= 37)) legacy.exec(step.up)
    legacy.pragma('user_version = 37')
    legacy.exec(`INSERT INTO stories (id,title,query,aliases_json,topic_id,product_id,watch_json,status,created_at,updated_at)
      VALUES ('旧项','Claude Code','Claude Code','[]','ai','claude-code','{"mode":"progress"}','active',1,1)`)
  } finally { legacy.close() }
  const original = readFileSync(file)
  expect(await run(home, [...setup, '确认'])).toContain('历史不明')
  expect(await run(home, ['1', first, '确认'])).toContain('"历史不明":1')
  await expect(run(home, ['2', first, '确认'])).rejects.toThrow()
  expect(readdirSync(join(home, first))).toEqual(['draw.json'])
  expect(readFileSync(file)).toEqual(original)
})

it('非法范围、分期、时区、混合样本均不保存，未结束的周不能提前抽取', async () => {
  const home = fixture(false)
  for (const [i, value] of [[0, '1 1'], [0, '1 8'], [1, '真人实机'], [3, 'unknown'], [5, '2027-01-05'], [6, '0'], [7, '103']] as const) {
    await expect(run(home, [...setup.with(i, value), '确认'])).rejects.toThrow()
    expect(readdirSync(home).sort()).toEqual(['isolated.db', 'study.json'])
  }
  await run(home, [...setup.with(8, '2027-01-10T15:59:59Z'), '确认'])
  await expect(run(home, ['1', first, '确认'])).rejects.toThrow(/结束/)
  expect(existsSync(join(home, first))).toBe(false)
})

it('只有独立库时可建真人空表，十个位置的首查和复用都留空，不接受回放时钟', async () => {
  const home = fixture(false)
  const study = join(home, 'study.json'), plan = join(home, 'plan.json')
  rmSync(study)
  const real = [...setup.slice(0, 8).with(1, '真人模拟'), first, '2027-04-03', '确认']
  await run(home, real)
  expect(read(plan)).not.toHaveProperty('replayAt')
  const people = read(study).pilot
  expect(people).toHaveLength(10)
  for (const person of people) expect(person).toMatchObject({ contact: null, first: null, actions: [], opportunity: '未知' })
  expect(scoreAudits(home)).toMatchObject({ 第15天: null, 第90天: null })
  write(plan, { ...read(plan), replayAt: setup.at(-1) })
  await expect(run(home, ['1', first, '确认'])).rejects.toThrow()
})

it('选满百项时不混淆原序号与按字符排序的范围代号', async () => {
  const home = fixture(false)
  const store = createStore(join(home, 'isolated.db'))
  const firstStory = store.stories.list()[0]!
  try {
    for (let i = 8; i <= 100; i++) {
      const topicId = 'x' + String(i).padStart(3, '0')
      store.topics.upsert({ ...store.topics.get('ai')!, id: topicId, name: '第' + i + '项' })
      store.stories.create({ ...firstStory, topicId, id: 'copy' + i })
    }
  } finally { store.close() }
  const preview = await run(home, [...setup, '确认'])
  expect(preview).toMatch(/100 ← 100 .*第100项/)
  expect(read(join(home, 'plan.json')).items).toContainEqual({ code: '100', id: 'copy100' })
})

it('开始、截止日必须能覆盖计划，确认后缩短观察窗也不能冻结窗外周', async () => {
  const home = fixture(false), study = join(home, 'study.json')
  const initial = bytes(study)
  const short = { ...read(study), asOf: '2027-01-20', pilot: [], followup: [] }
  write(study, short)
  await expect(run(home, [...setup, '确认'])).rejects.toThrow()
  expect(existsSync(join(home, 'plan.json'))).toBe(false)
  writeFileSync(study, initial)
  await run(home, [...setup, '确认'])
  write(study, short)
  await expect(run(home, ['1', '2027-01-25', '确认'])).rejects.toThrow()
})

function startReview(home: string, day = first) {
  freezeWeek(home, day)
  const folder = join(home, day), file = join(folder, 'review.json')
  const code = read(file).proof.slice(0, 12)
  return { folder, file, code, answer: ['3', day, code, '1', '1', '1', '确认'] }
}

it('错周、错码、错样本、混合样本和损坏的核对表均不得覆盖，错误不含个人标记', async () => {
  const home = fixture()
  const { file, answer } = startReview(home)
  const other = startReview(home, second)
  const original = bytes(file)
  await expect(run(home, answer.with(2, other.code))).rejects.toThrow()
  await expect(run(home, answer.with(1, second))).rejects.toThrow()
  expect(bytes(file)).toBe(original)
  const study = join(home, 'study.json'), source = read(study)
  write(study, { ...source, pilot: [{ ...source.pilot[0], sample: '真人模拟' }, ...source.pilot.slice(1)] })
  await expect(run(home, answer)).rejects.toThrow()
  write(study, source)
  for (const patch of [{ sample: '真人实机' }, { day: second }, { proof: 'wrong' }, { scope: 'other' },
    { period: '后期' }, { population: 100 }, { result: '私密标记' }]) {
    write(file, { ...JSON.parse(original), ...patch })
    const damaged = bytes(file)
    await expect(run(home, answer)).rejects.toThrow()
    expect(bytes(file)).toBe(damaged)
  }
  const failure = cli(home, answer)
  expect(failure.status).toBe(1)
  expect(failure.stdout + failure.stderr).not.toMatch(/私密标记|合成私密|复核密钥|meerkat-handoff-|st-/)
})

it('从未知分开补录和改错，取消、中断、只读与重复提交不损坏原件', async () => {
  const home = fixture()
  const { folder, file, code, answer } = startReview(home)
  const draw = join(folder, 'draw.json'), frozen = bytes(draw)
  const initial = bytes(file)
  await run(home, ['3', first, code, '', '', '', '确认'])
  expect(bytes(file)).toBe(initial)
  const pending = await run(home, ['3', first, code, '3', '2', '0', '确认'])
  expect(pending).toContain('未知 → 源缺失')
  expect(read(file)).toMatchObject({ result: '源缺失', independent: false, manual: null })
  const prior = bytes(file)
  const diff = await run(home, answer.with(-1, '取消'))
  expect(diff).toContain('源缺失 → 无进展')
  expect(diff).toContain('否 → 是')
  await expect(run(home, answer.slice(0, -1))).rejects.toThrow(/中断/)
  await expect(run(home, answer.with(5, '3'))).rejects.toThrow()
  expect(bytes(file)).toBe(prior)
  chmodSync(folder, 0o500)
  try {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      writeFileSync(join(folder, '.saving'), '')
    }
    await expect(run(home, answer)).rejects.toThrow()
  } finally {
    chmodSync(folder, 0o700)
    rmSync(join(folder, '.saving'), { force: true })
  }
  expect(bytes(file)).toBe(prior)
  await run(home, answer)
  const saved = statSync(file)
  await run(home, answer)
  expect(statSync(file).ino).toBe(saved.ino)
  expect(scoreAudits(home).抽查周数.已补录).toBe(1)
  await expect(run(home, answer.with(3, '3'), async () => {
    await run(home, ['3', first, code, '2', '', '2', '确认'])
  })).rejects.toThrow(/变化/)
  expect(read(file)).toMatchObject({ result: '漏报', independent: true, manual: false })
  expect(bytes(draw)).toBe(frozen)
  expect(readdirSync(folder).sort()).toEqual(['draw.json', 'review.json'])
})

it('只保存当前预览，材料和核对表拒绝链接或同名替换', async () => {
  const home = fixture()
  const { folder, file, answer } = startReview(home)
  const sheet = join(folder, '核对单.txt')
  const preview = ['2', first, '确认']
  const text = await run(home, preview.with(-1, '取消'))
  expect(existsSync(sheet)).toBe(false)
  await run(home, preview)
  expect(text).toContain(bytes(sheet))
  const inode = statSync(sheet).ino
  await run(home, preview)
  expect(statSync(sheet).ino).toBe(inode)
  writeFileSync(sheet, '保留')
  await expect(run(home, preview)).rejects.toThrow()
  expect(bytes(sheet)).toBe('保留')
  for (const name of [file, sheet, join(folder, 'draw.json'), join(home, 'study.json'), join(home, 'plan.json'), folder]) {
    const original = name + '-old'
    renameSync(name, original)
    symlinkSync(original, name, name === folder ? 'dir' : 'file')
    await expect(run(home, name === sheet ? preview : answer)).rejects.toThrow()
    rmSync(name)
    renameSync(original, name)
  }
})

it('引导固定后缺表不可继续，口径变更只能待验证，旧表和材料不被替换', async () => {
  const home = fixture(false), study = join(home, 'study.json'), plan = join(home, 'plan.json')
  await run(home, [...setup, '确认'])
  const { file, answer } = startReview(home)
  await run(home, answer)
  const original = bytes(file)
  renameSync(study, study + '.old')
  await expect(run(home, ['1', second, '确认'])).rejects.toThrow()
  await expect(run(home, answer.with(3, '2'))).rejects.toThrow()
  renameSync(study + '.old', study)
  write(plan, { ...read(plan), scope: 'changed' })
  expect(scoreAudits(home)).toMatchObject({ 第90天: { 无提醒: '待验证' }, 抽查周数: { 计划变化: 1, 未抽样: 3 } })
  expect(await run(home, ['4'])).toContain('无提醒抽查  待验证')
  await expect(run(home, answer)).rejects.toThrow()
  expect(bytes(file)).toBe(original)
  expect(existsSync(join(home, second))).toBe(false)
})
