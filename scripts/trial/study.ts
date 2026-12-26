import { z } from 'zod'
import { code, count, date, day, graded, monday, observation, observed, paired, sampleKind, seconds, skipped, summarize } from './score'

const modes = ['A', 'B', 'C'] as const
// In each row the task string is indexed by A, B and C, regardless of presentation order.
const rotations = [
  ['ABC', '甲乙丙'], ['BCA', '乙丙甲'], ['CAB', '丙甲乙'],
  ['ACB', '甲乙丙'], ['CBA', '丙甲乙'], ['BAC', '乙丙甲']
] as const

const attempt = z.union([skipped, graded.extend({ serious: z.enum(['无', '测试当正式', '缺证据当满足', '两者', '未核实']) })])
const comparison = z.strictObject({ A: attempt, B: attempt, C: attempt })
const participant = observed.extend({
  sample: sampleKind,
  contact: date.nullable(), installed: date.nullable(), setupSeconds: seconds.nullable(),
  loss: z.enum(['未安装', '未设置', '检查失败', '覆盖不明', '无法回查', '退出', '未记录']).nullable()
})
const pilot = participant.extend({
  ...comparison.shape, order: z.string(),
  recent: z.union([date, z.enum(['未展示', '未记录', '退出'])]),
  change: z.union([
    z.enum(['没有改变', '仅填写', '仅省时', '仅喜欢', '未记录', '退出']),
    z.strictObject({
      step: z.enum(['找到限制', '补查原文', '修正判断', '定位版本', '发现缺口', '改变处置', '减少查找']),
      proof: code.nullable()
    })
  ])
})
export const audit = z.strictObject({
  sample: sampleKind, day: date, scope: code, population: z.int().positive(), proof: code,
  period: z.enum(['前期', '后期']), result: z.enum(['无进展', '漏报', '源缺失']),
  independent: z.boolean(), manual: z.boolean().nullable()
})
const calendar = z.strictObject({ sample: sampleKind, start: date, asOf: date })
const study = calendar.extend({
  pilot: z.array(pilot).max(10),
  followup: z.array(participant.extend({ comparison: comparison.optional() })),
  audits: z.array(audit)
})
type Study = z.infer<typeof study>
type Pilot = Study['pilot'][number]
type Comparison = z.infer<typeof comparison>
type Participant = z.infer<typeof participant>
type Audit = Study['audits'][number]

function assignment(slot: number) {
  const [order, tasks] = rotations[slot % rotations.length]!
  return {
    id: String(slot + 1).padStart(2, '0'), role: slot < 6 ? '核心' : slot < 8 ? '产品' : '读者',
    order, A: { task: tasks[0], missing: '未记录' }, B: { task: tasks[1], missing: '未记录' }, C: { task: tasks[2], missing: '未记录' }
  }
}

/** Allocate the ten planned positions. No contact or outcome is implied by an assignment. */
export function blankStudy(sample: string, start: string, asOf: string) {
  const header = calendar.safeParse({ sample, start, asOf })
  if (!header.success || asOf <= start) throw new Error('请检查样本和起止日期')
  const pilot = Array.from({ length: 10 }, (_, i) => ({
    ...assignment(i), sample, contact: null, installed: null, first: null, exit: null, setupSeconds: null,
    loss: '未记录', opportunity: '未知', actions: [], recent: '未记录', change: '未记录'
  }))
  return { ...header.data, pilot, followup: [], audits: [] }
}

function requireRecord(valid: boolean, field: string) {
  if (!valid) throw new Error('请检查' + field)
}

function validate({ start, asOf, sample, pilot, followup, audits }: Study) {
  requireRecord(start < asOf, '起止日期')
  const people = [...pilot, ...followup]
  requireRecord(new Set(people.map(p => p.id)).size === people.length, '是否存在重复编号')
  requireRecord([...people, ...audits].every(row => row.sample === sample), '是否混合样本')
  requireRecord(!pilot.length || pilot.length === 10, '首轮十个分配位')
  for (const p of pilot) {
    const slot = Number(p.id) - 1
    requireRecord(Number.isInteger(slot) && slot >= 0 && slot < 10, '首轮分配位')
    const plan = assignment(slot)
    requireRecord(p.id === plan.id && p.role === plan.role && p.order === plan.order &&
      modes.every(m => p[m].task === plan[m].task), '首轮角色、题目与作答次序')
    requireRecord(!p.contact || day(p.contact) < day(start) + 14, '首轮接触日期')
    if (!p.contact) requireRecord(modes.every(m => 'missing' in p[m]) &&
      p.change === '未记录' && p.recent === '未记录', '未接触人员的作答')
    if (date.safeParse(p.recent).success) requireRecord(p.recent <= p.contact!, '近期任务日期')
    if (typeof p.change === 'object') {
      requireRecord(!('missing' in p.B) && !('missing' in p.C), '改变步骤的两次作答')
    }
  }
  for (const p of followup) {
    requireRecord(!!p.contact, '后续接触日期')
    if (p.comparison) requireRecord(new Set(modes.map(m => p.comparison![m].task)).size === 3, '后续对照题目')
  }
  for (const p of people) {
    const times = [start, p.contact, p.installed, p.first, p.exit].filter((s): s is string => !!s)
    requireRecord(times.every((d, i) => d < asOf && (!i || d >= times[i - 1]!)), '接触、安装、首查与退出日期')
    requireRecord(!!p.contact || (!p.installed && !p.exit), '接触日期')
    requireRecord(!!p.installed || (!p.first && p.setupSeconds === null), '安装与配置记录')
    requireRecord(!!p.installed || ['未安装', '退出', '未记录'].includes(p.loss ?? ''), '尚未安装时的流失原因')
    requireRecord(!!p.first === (p.loss === null) && !(p.installed && p.loss === '未安装'), '首查与流失原因')
    requireRecord(!!p.first || (p.opportunity === '未知' && !p.actions.length), '首查前的事件与处置')
    requireRecord(p.actions.every(a => a.day < asOf), '处置截止日期')
  }
  requireRecord(audits.every(a => a.day >= start && a.day < asOf), '抽查日期')
  requireRecord(new Set(audits.map(a => monday(a.day))).size === audits.length, '每周独立抽查记录')
}

function earlyDecision(people: Pilot[]) {
  const recent = people.map(p => date.safeParse(p.recent).success
    ? (day(p.contact!) - day(p.recent) < 28 ? '已展示' : '超出四周') : p.recent)
  const changes = people.map(p => typeof p.change === 'string' ? p.change : p.change.proof ? '已核实' : '未核实')
  const { summary: pairs, other } = paired(people, 'A', 'B')
  function metric(values: string[], positive: string) {
    return {
      分子: values.filter(x => x === positive).length, 分母: people.length,
      缺失: values.filter(x => ['未记录', '未核实', '退出'].includes(x)).length,
      原因: count(values.filter(x => x !== positive))
    }
  }
  const task = metric(recent, '已展示')
  const merged = { 分子: pairs.更快且全对, 分母: people.length, 缺失: pairs.缺失, 原因: { ...pairs.缺失原因, ...other } }
  const condition = metric(changes, '已核实')
  return {
    真实任务: task, 合并阅读: merged, 个人条件: condition,
    已核实步骤: count(people.flatMap(p => typeof p.change === 'object' && p.change.proof ? [p.change.step] : [])),
    首个未过线项: task.缺失 === 6 ? '待验证' : task.分子 < 4 ? '人群' :
      merged.缺失 === 6 ? '待验证' : merged.分子 < 4 ? '合并阅读' :
      condition.缺失 === 6 ? '待验证' : condition.分子 < 3 ? '个人条件' : '三项均过线'
  }
}

function noAlertChecks(rows: Audit[], opportunities: number, expectedWeeks = rows.length) {
  function period(data: Audit[]) {
    return {
      样本: data.length, 抽样范围项次: data.reduce((n, a) => n + a.population, 0),
      独立核实: data.filter(a => a.independent).length,
      手查: data.filter(a => a.manual).length, 手查缺失: data.filter(a => a.manual === null).length,
      无进展: data.filter(a => a.result === '无进展').length,
      漏报: data.filter(a => a.result === '漏报').length, 源缺失: data.filter(a => a.result === '源缺失').length
    }
  }
  const sorted = rows.toSorted((a, b) => a.day.localeCompare(b.day))
  const a = period(sorted.filter(row => row.period === '前期'))
  const b = period(sorted.filter(row => row.period === '后期'))
  const comparable = rows.length === expectedWeeks && a.样本 && b.样本 && opportunities >= 8 && sorted.every((row, i) =>
    row.independent && row.manual !== null && row.result !== '源缺失' && row.scope === sorted[0]!.scope &&
    (i < a.样本 ? row.period === '前期' : row.period === '后期') &&
    (i === 0 || monday(row.day) === monday(sorted[i - 1]!.day) + 1))
  return {
    前期: a, 后期: b, 无提醒: !comparable ? '待验证' :
      b.漏报 * a.样本 > a.漏报 * b.样本 ? '漏报增加' :
      b.手查 * a.样本 < a.手查 * b.样本 ? '手查减少且漏报未增加' : '手查未减少'
  }
}

function groupReport(people: Participant[], assigned: Comparison[], asOf: string) {
  function results(mode: typeof modes[number]) {
    const labels = assigned.flatMap(p => 'serious' in p[mode] && p[mode].serious !== '无' ? [p[mode].serious] : [])
    const totals = summarize(assigned, mode)
    return {
      ...totals, 误读记录: count(labels),
      四项全对: totals.有评分 ? totals.四项全对 : null, 五分钟内全对: totals.有评分 ? totals.五分钟内全对 : null
    }
  }
  const installed = people.filter(p => p.installed)
  const comparison = paired(assigned, 'A', 'B')
  const summary = {
    角色: people[0]!.role, A: results('A'), B: results('B'), C: results('C'),
    B相对A: comparison.summary, C相对B: paired(assigned, 'B', 'C').summary,
    首查: {
      接触: people.filter(p => p.contact).length, 安装: installed.length, 首查: people.filter(p => p.first).length,
      安装后未首查: installed.filter(p => !p.first).length, 配置秒数: installed.reduce((n, p) => n + (p.setupSeconds ?? 0), 0),
      配置用时缺失: installed.filter(p => p.setupSeconds === null).length,
      未首查原因: count(people.flatMap(p => p.contact && p.loss ? [p.loss] : []))
    },
    复用: observation(people.filter(p => p.contact), asOf)
  }
  return { summary, savedEnough: comparison.atLeastThirtyPercent }
}

/** Only anonymous counts and decision checks cross the scoring boundary. */
export function scoreStudy(input: unknown, expectedWeeks?: number) {
  const result = study.safeParse(input)
  if (!result.success) throw new Error('请检查试用记录的字段和格式')
  const { start, asOf, sample, pilot, followup, audits } = result.data
  validate(result.data)
  const groups = (['核心', '产品', '读者'] as const).flatMap(role => {
    const initial = pilot.filter(p => p.role === role)
    const later = followup.filter(p => p.role === role)
    const assigned = [...initial, ...later.flatMap(p => p.comparison ? [p.comparison] : [])]
    return initial.length || later.length ? [groupReport([...initial, ...later], assigned, asOf)] : []
  })
  const core = groups.find(g => g.summary.角色 === '核心')
  const first = pilot.filter(p => p.role === '核心')
  const elapsed = day(asOf) - day(start)
  const early = elapsed >= 14 && first.length && pilot.every(p => p.contact) ? earlyDecision(first) : null
  let late = null
  if (elapsed >= 89 && core && core.summary.首查.接触) {
    const { B相对A: pairs, 复用: use } = core.summary
    late = {
      效率: core.savedEnough === null ? '待验证' :
        core.savedEnough && pairs.后者全对 >= pairs.前者全对 ? '过线' : '未过线',
      复用: use.满四周 < 20 || use.有事件 < 8 ? '待验证' : use.两周复用 >= 8 ? '过线' : '未过线',
      ...noAlertChecks(audits, use.有事件, expectedWeeks)
    }
  }
  const missing: string[] = []
  const real = sample === '真人实机'
  if (!real || !early || early.真实任务.缺失) missing.push('近四周任务展示')
  if (!real || !early || early.合并阅读.缺失) missing.push('六人的原工具和合并阅读成绩')
  if (!real || !early || early.个人条件.缺失) missing.push('个人条件改变的具体步骤及核实')
  if (!real || !late || late.效率 === '待验证') missing.push('实机配对计时和准确性')
  if (!real || !late || late.复用 === '待验证') missing.push('满四周的自然复用与事件机会')
  if (!real || !late || late.无提醒 === '待验证') missing.push('可比的无提醒独立抽查')
  return {
    样本: sample, 用户价值: missing.length ? '用户价值待验证' : '仅按实机记录逐项判断', 待收证据: missing,
    首轮分配: count(first.flatMap(p => modes.map(m => m + p[m].task))),
    分组: groups.map(g => g.summary), 第15天: early, 第90天: late
  }
}
