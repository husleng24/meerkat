import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { checkHistory } from '../../src/app/check-history'
import { exists, load, localDirectory, save, withIsolatedStore } from './audit-files'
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
  sample: sampleKind, scope: code, seed: code, zone: z.string().max(80).regex(/^[a-zA-Z0-9_+:/-]+$/).refine(zone => {
    try { new Intl.DateTimeFormat('sv-SE', { timeZone: zone }); return true } catch { return false }
  }),
  items: z.array(z.strictObject({ code, id: z.string().min(1).max(80) })).min(1).max(500)
    .refine(rows => new Set(rows.map(r => r.id)).size === rows.length && new Set(rows.map(r => r.code)).size === rows.length)
    .transform(rows => rows.sort((a, b) => a.code < b.code ? -1 : 1))
})
export const planSchema = scope.extend({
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

export const fingerprint = (value: unknown) => digest(value).toString('hex').slice(0, 32)

export type Plan = z.infer<typeof planSchema>
type Week = Plan['weeks'][number]

/** A guided plan has a receipt even before its first draw. Older plans are bound by their frozen weeks. */
function planRecord(home: string) {
  const plan = planSchema.parse(load(join(home, 'plan.json')))
  const receipt = join(home, 'plan.check')
  const changed = exists(receipt) && load(receipt) !== fingerprint(plan)
  if (readdirSync(home).some(name => date.safeParse(name).success && !plan.weeks.some(w => w.day === name))) {
    throw new Error('计划遗漏已有周次')
  }
  return { plan, changed }
}

export function readPlan(home: string) {
  const { plan, changed } = planRecord(home)
  if (changed) throw new Error('已确认的计划发生变化')
  return plan
}

function studyHeader(input: unknown, sample: Plan['sample']) {
  return z.looseObject({ sample: z.literal(sample), start: date, asOf: date, audits: z.tuple([]) }).parse(input)
}

export function validateStudy(input: unknown, plan: Plan) {
  const header = studyHeader(input, plan.sample)
  scoreStudy(input)
  if (plan.weeks.some(w => w.day < header.start || calendarDay(w.day) + 7 > calendarDay(header.asOf))) {
    throw new Error('请检查评分表的起止日期是否覆盖全部计划周')
  }
  return header
}

function frozenWeek(home: string, plan: Plan, target: Week) {
  const folder = join(home, target.day)
  if (!lstatSync(folder).isDirectory()) throw new Error('请核对抽样目录')
  const { proof, ...frozen } = z.record(z.string(), z.unknown()).parse(load(join(folder, 'draw.json')))
  if (frozen.sample !== plan.sample || target.day !== frozen.day || proof !== fingerprint(frozen)) {
    throw new Error('抽样类型或冻结材料已变化')
  }
  if (frozen.plan !== fingerprint(plan)) return null
  if (frozen.period !== target.period || frozen.scope !== plan.scope || frozen.seed !== plan.seed ||
      frozen.zone !== plan.zone) throw new Error('计划与抽样不符')
  return { folder, proof, frozen }
}

function unchanged(home: string, expected?: string) {
  const plan = readPlan(home)
  if (expected && expected !== fingerprint(plan)) throw new Error('计划与预览不符')
  const study = join(home, 'study.json')
  if (exists(join(home, 'plan.check'))) validateStudy(load(study), plan)
  else if (exists(study)) {
    const source = studyHeader(load(study), plan.sample)
    scoreStudy(source)
  }
  return plan
}

/** Publish both files together. A pre-existing week is never replaced. */
export function freezeWeek(directory: string, day: string, expected?: string) {
  const home = localDirectory(directory)
  const plan = unchanged(home, expected)
  const { weeks, replayAt, ...range } = plan
  const target = weeks.find(w => w.day === day)
  if (!target) throw new Error('请核对计划周次')
  const folder = join(home, day)
  if (exists(folder)) throw new Error('该周已有记录')
  for (const w of weeks) {
    if (exists(join(home, w.day)) && !frozenWeek(home, plan, w)) throw new Error('已冻结的计划发生变化')
  }
  const now = replayAt ? Date.parse(replayAt) : Date.now()
  const draw = withIsolatedStore(home, store => drawWeek(store, { ...range, ...target }, now))
  const frozen = { ...draw, plan: fingerprint(plan) }
  const proof = fingerprint(frozen)
  const temp = mkdtempSync(join(home, '.week-'))
  try {
    save(join(temp, 'draw.json'), { ...frozen, proof })
    if (draw.selected) save(join(temp, 'review.json'), {
      sample: draw.sample, scope: draw.scope, population: draw.population, proof, ...target,
      result: null, independent: null, manual: null
    })
    unchanged(home, frozen.plan)
    if (exists(folder)) throw new Error('该周已有记录')
    renameSync(temp, folder)
  } finally { rmSync(temp, { recursive: true, force: true }) }
  return { 候选: draw.population, 历史不明: draw.unknown.length, 状态: draw.selected ? '待核实' : '本周不可比较' }
}

function readReview(record: NonNullable<ReturnType<typeof frozenWeek>>) {
  const { folder, frozen, proof } = record
  const file = join(folder, 'review.json')
  if (!exists(file)) return null
  const entry = review.parse(load(file))
  if (entry.sample !== frozen.sample || entry.scope !== frozen.scope || entry.period !== frozen.period ||
      entry.day !== frozen.day || entry.population !== frozen.population || entry.proof !== proof) throw new Error('核实记录不匹配')
  return entry
}

/** Re-read the binding on every preview and save, without access to the original database. */
export function reviewWeek(directory: string, day: string, expected: string) {
  const home = localDirectory(directory)
  const plan = unchanged(home, expected)
  const target = plan.weeks.find(w => w.day === day)
  if (!target) throw new Error('请核对计划周次')
  const record = frozenWeek(home, plan, target)
  if (!record?.frozen.selected) throw new Error('本周无可核实的抽样')
  const entry = readReview(record)
  if (!entry) throw new Error('本周缺少核实记录')
  const material = z.looseObject({ start: z.literal(day), zone: z.literal(plan.zone) }).parse(record.frozen.material)
  return { folder: record.folder, entry, material }
}

/** Missing or unreviewed weeks stay in the plan, never as a fabricated "no progress" row. */
export function scoreAudits(directory: string) {
  const home = localDirectory(directory)
  const { plan, changed } = planRecord(home)
  const source = studyHeader(load(join(home, 'study.json')), plan.sample)
  const totals = { 计划: plan.weeks.length, 未抽样: 0, 计划变化: 0, 历史不明: 0, 无候选: 0, 待核实: 0, 已补录: 0 }
  const audits = []
  for (const target of plan.weeks) {
    if (target.day < source.start) throw new Error('请检查抽查起点')
    if (!exists(join(home, target.day))) { totals.未抽样++; continue }
    if (calendarDay(target.day) + 7 > calendarDay(source.asOf)) throw new Error('请检查抽查截止日')
    const record = frozenWeek(home, plan, target)
    if (!record || changed) { totals.计划变化++; continue }
    if (!record.frozen.selected) {
      if (z.array(code).parse(record.frozen.unknown).length) totals.历史不明++
      else totals.无候选++
      continue
    }
    const entry = readReview(record)
    if (!entry || entry.result === null || entry.independent === null) { totals.待核实++; continue }
    totals.已补录++
    audits.push(audit.parse(entry))
  }
  return { ...scoreStudy({ ...source, audits }, plan.weeks.length), 抽查周数: totals }
}
