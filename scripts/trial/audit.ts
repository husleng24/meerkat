import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { z } from 'zod'
import { checkHistory } from '../../src/app/check-history'
import { createStore } from '../../src/adapters/store-sqlite/store'
import { LATEST_VERSION } from '../../src/adapters/store-sqlite/schema'
import type { CheckHistory } from '../../src/core/domain/check-history'
import type { Store } from '../../src/core/ports/store'
import { code, date, day as calendarDay, sampleKind } from './score'
import { audit, scoreStudy } from './study'

const week = z.strictObject({
  day: date.refine(d => new Date(d).getUTCDay() === 1),
  period: audit.shape.period
})
const scope = z.strictObject({
  sample: sampleKind, scope: code, seed: code, zone: z.string().min(1).max(80),
  items: z.array(z.strictObject({ code, id: z.string().min(1).max(80) })).min(1).max(500)
    .refine(rows => new Set(rows.map(r => r.id)).size === rows.length && new Set(rows.map(r => r.code)).size === rows.length)
    .transform(rows => rows.sort((a, b) => a.code < b.code ? -1 : 1))
})
const planSchema = scope.extend({
  replayAt: z.iso.datetime().optional(),
  weeks: z.array(week).min(1).max(104).refine(rows => new Set(rows.map(row => row.day)).size === rows.length)
}).refine(p => !p.replayAt || p.sample === '合成')
const request = scope.extend(week.shape)
const review = audit.extend({ result: audit.shape.result.nullable(), independent: z.boolean().nullable() })

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest()
}

// Exclude the incomplete final bucket rather than biasing the first codes with a modulo.
function pick({ scope, zone, day, seed }: z.infer<typeof request>, pool: string[]) {
  const limit = 2 ** 32 - 2 ** 32 % pool.length
  for (let attempt = 0; attempt < 32; attempt++) {
    const n = digest([scope, zone, day, seed, pool, attempt]).readUInt32BE()
    if (n < limit) return pool[n % pool.length]!
  }
  throw new Error('无法完成抽样')
}

function evidence({ source, product, zone, start, next, initial, days, changes, checks }: CheckHistory) {
  return {
    source, product, zone, start, next, initial, days, changes,
    checks: checks.map(({ batchId, at, since, verifiedAt, complete, gap, reason, releases, omitted }) => ({
      batchId, at, since, verifiedAt, complete, gap, reason, omitted,
      releases: releases.map(({ tag, stage, publishedAt, url }) => ({ tag, stage, publishedAt, url }))
    })),
    instructions: '另查当周官方记录，核对缺页、未检查时段和是否有漏报。参与者是否手查需另问。'
  }
}

/** Read one closed local week. Unknown membership prevents drawing from an incomplete pool. */
export function drawWeek(store: Store, input: unknown, now = Date.now()) {
  const plan = request.parse(input)
  const { zone, day } = plan
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(now)
  if (calendarDay(today) - calendarDay(day) < 7) throw new Error('只能复核已结束的自然周')
  const version = store.schemaVersion()
  if (version > LATEST_VERSION) throw new Error('无法核对新版档案')
  const candidates: string[] = [], unknown: string[] = [], reminded: string[] = [], inactive: string[] = []
  const rows = plan.items.map(({ code, id }) => {
    const data = version < 38 ? null : checkHistory(store, { id, zone, day }, now)
    if (!data?.known) {
      unknown.push(code)
      return { code, known: false }
    }
    if (!data.closed || data.start !== day) throw new Error('该周无法核对')
    if (data.reminders) reminded.push(code)
    else if (!data.active) inactive.push(code)
    else candidates.push(code)
    return {
      code, known: true, initial: data.initial, checks: data.checks.length, gaps: data.checks.filter(c => !c.complete).length,
      reminders: data.reminders, progress: data.checks.reduce((sum, c) => sum + c.progress, 0),
      corrections: data.checks.reduce((sum, c) => sum + c.corrections, 0),
      deliveryFailed: data.checks.filter(c => c.delivery === 'failed').length
    }
  })
  const selected = candidates.length && !unknown.length ? pick(plan, candidates) : null
  const selectedItem = plan.items.find(item => item.code === selected)
  const material = selectedItem && evidence(checkHistory(store, { id: selectedItem.id, zone, day }, now)!)
  return {
    sample: plan.sample, scope: plan.scope, seed: plan.seed, zone, day, period: plan.period,
    rows, candidates, unknown, reminded, inactive, population: candidates.length, selected, material
  }
}

export function localDirectory(directory: string) {
  const home = realpathSync(directory)
  const root = realpathSync(join(__dirname, '../..'))
  if (home === root || home.startsWith(root + sep)) throw new Error('请使用仓库外的隔离目录')
  return home
}

function regular(file: string) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('请使用独立文件副本')
  return file
}
const load = (file: string) => JSON.parse(readFileSync(regular(file), 'utf8')) as unknown
export function save(file: string, data: unknown) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}
const fingerprint = (value: unknown) => digest(value).toString('hex').slice(0, 32)

/** Reserve each week's directory exactly once. Reads of the study never reopen the SQLite copy. */
export function freezeWeek(directory: string, day: string) {
  const home = localDirectory(directory)
  const plan = planSchema.parse(load(join(home, 'plan.json')))
  const { weeks, replayAt, ...range } = plan
  const target = weeks.find(w => w.day === day)
  if (!target) throw new Error('请核对计划周次')
  const folder = join(home, day)
  if (existsSync(folder)) throw new Error('该周已有记录')
  const db = regular(join(home, 'isolated.db'))
  for (const sidecar of ['-wal', '-shm', '-journal']) {
    if (lstatSync(db + sidecar, { throwIfNoEntry: false })) regular(db + sidecar)
  }
  const store = createStore(db, { readOnly: true })
  try {
    const now = replayAt ? Date.parse(replayAt) : Date.now()
    const draw = drawWeek(store, { ...range, ...target }, now)
    const frozen = { ...draw, plan: fingerprint(plan) }
    const proof = fingerprint(frozen)
    mkdirSync(folder, { mode: 0o700 })
    save(join(folder, 'draw.json'), { ...frozen, proof })
    if (draw.selected) save(join(folder, 'review.json'), {
      sample: draw.sample, scope: draw.scope, population: draw.population, proof, ...target,
      result: null, independent: null, manual: null
    })
    return { 候选: draw.population, 历史不明: draw.unknown.length, 状态: draw.selected ? '待核实' : '本周不可比较' }
  } finally { store.close() }
}

/** Missing or unreviewed weeks stay in the plan, never as a fabricated "no progress" row. */
export function scoreAudits(directory: string) {
  const home = localDirectory(directory)
  const plan = planSchema.parse(load(join(home, 'plan.json')))
  const source = z.looseObject({
    sample: z.literal(plan.sample), start: date, asOf: date, audits: z.tuple([])
  }).parse(load(join(home, 'study.json')))
  const totals = { 计划: plan.weeks.length, 未抽样: 0, 计划变化: 0, 历史不明: 0, 无候选: 0, 待核实: 0, 已补录: 0 }
  const planKey = fingerprint(plan)
  const audits = []
  for (const target of plan.weeks) {
    const folder = join(home, target.day)
    if (target.day < source.start) throw new Error('请检查抽查起点')
    if (!existsSync(folder)) { totals.未抽样++; continue }
    if (calendarDay(target.day) + 7 > calendarDay(source.asOf)) throw new Error('请检查抽查截止日')
    if (!lstatSync(folder).isDirectory()) throw new Error('请核对抽样目录')
    const { proof, ...frozen } = z.record(z.string(), z.unknown()).parse(load(join(folder, 'draw.json')))
    if (frozen.sample !== plan.sample || target.day !== frozen.day || proof !== fingerprint(frozen)) {
      throw new Error('抽样类型或冻结材料已变化')
    }
    if (frozen.plan !== planKey) { totals.计划变化++; continue }
    if (!frozen.selected) {
      if (z.array(code).parse(frozen.unknown).length) totals.历史不明++
      else totals.无候选++
      continue
    }
    const response = join(folder, 'review.json')
    if (!existsSync(response)) { totals.待核实++; continue }
    const entry = review.parse(load(response))
    if (entry.sample !== plan.sample || entry.scope !== plan.scope || entry.period !== target.period ||
        entry.day !== target.day || entry.population !== frozen.population || entry.proof !== proof) throw new Error('核实记录不匹配')
    if (entry.result === null || entry.independent === null) { totals.待核实++; continue }
    totals.已补录++
    audits.push(audit.parse(entry))
  }
  return { ...scoreStudy({ ...source, audits }, plan.weeks.length), 抽查周数: totals }
}
