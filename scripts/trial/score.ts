import { z } from 'zod'

const code = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)
const date = z.iso.date()
const seconds = z.number().nonnegative()
const check = z.boolean()
const task = z.enum(['甲', '乙', '丙'])
const attempt = z.union([
  z.strictObject({ task, seconds: z.tuple([seconds, seconds, seconds]), correct: z.tuple([check, check, check, check]) }),
  z.strictObject({ task, missing: z.enum(['无法作答', '资料不足', '工具故障', '退出', '未记录', '已有了解']) })
])
const person = z.strictObject({
  id: code, role: z.enum(['核心', '产品', '读者']),
  A: attempt, B: attempt, C: attempt,
  first: date.nullable(), exit: date.nullable(),
  opportunity: z.enum(['有事件', '无事件', '未知']),
  actions: z.array(z.strictObject({
    day: date, evidence: code,
    kind: z.enum(['安排重测', '继续等', '无需处理', '打开', '已看', '配置', '摘要', '指定演练'])
  }))
}).refine(p => new Set([p.A.task, p.B.task, p.C.task]).size === 3)
const schema = z.strictObject({
  sample: z.enum(['合成', '真人实机', '真人模拟']), asOf: date, people: z.array(person)
}).refine(data => new Set(data.people.map(p => p.id)).size === data.people.length)
type Person = z.infer<typeof person>
type Mode = 'A' | 'B' | 'C'

function result(row: Person[Mode]) {
  if ('missing' in row) return { missing: row.missing }
  const [work, configure, repair] = row.seconds
  const total = work + configure + repair
  const correct = row.correct.every(Boolean)
  return { total, configure, repair, correct, success: correct && total > 0 && total <= 300 }
}

function count(values: string[]) {
  const counts: Record<string, number> = {}
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1
  return counts
}

function summarize(people: Person[], method: Mode) {
  const rows = people.map(p => result(p[method]))
  const failures = rows.filter(row => !row.success).map(row =>
    row.missing ?? (!row.total ? '零耗时' : row.correct ? '超时' : row.total > 300 ? '超时且未全对' : '未全对'))
  return {
    分母: rows.length, 有评分: rows.filter(r => !r.missing).length, 四项全对: rows.filter(r => r.correct).length,
    已记录总秒数: rows.reduce((sum, r) => sum + (r.total ?? 0), 0),
    其中配置秒数: rows.reduce((sum, r) => sum + (r.configure ?? 0), 0),
    其中纠错秒数: rows.reduce((sum, r) => sum + (r.repair ?? 0), 0),
    五分钟内全对: rows.length - failures.length, 未成功原因: count(failures)
  }
}

function paired(people: Person[], before: Mode, after: Mode) {
  const savings: number[] = []
  const missing: string[] = []
  let fasterCorrect = 0, priorCorrect = 0, nextCorrect = 0
  for (const p of people) {
    const a = result(p[before])
    const b = result(p[after])
    if (!a.total || !b.total) {
      missing.push([!a.total && before + (a.missing ?? '零耗时'), !b.total && after + (b.missing ?? '零耗时')].filter(Boolean).join('、'))
      continue
    }
    savings.push((a.total - b.total) / a.total)
    if (a.correct) priorCorrect++
    if (b.correct) nextCorrect++
    if (b.correct && b.total < a.total) fasterCorrect++
  }
  savings.sort((a, b) => a - b)
  const n = savings.length
  const median = n ? (savings[Math.floor((n - 1) / 2)]! + savings[Math.floor(n / 2)]!) / 2 : null
  return {
    有效配对: n, 缺失: missing.length, 缺失原因: count(missing),
    前者全对: priorCorrect, 后者全对: nextCorrect, 更快且全对: fasterCorrect,
    降幅中位数: median === null ? null : Number(median.toPrecision(12))
  }
}

// Inputs are local calendar dates. UTC here is just an index for whole days, independent of DST.
const day = (s: string) => Date.parse(s) / 86_400_000
const monday = (s: string) => Math.floor((day(s) + 3) / 7)

function observation(people: Person[], asOf: string) {
  const totals = { 未首查: 0, 未满四周: 0, 满四周: 0, 其中退出: 0, 有事件: 0, 无事件: 0, 未知: 0, 两周复用: 0 }
  for (const { first, exit, actions, opportunity } of people) {
    if ((exit && exit > asOf) || (first && (first > asOf || (exit && first > exit)))) throw new Error('观察日期不一致')
    if (!first) {
      if (actions.length) throw new Error('缺少首查日期')
      totals.未首查++
      continue
    }
    const until = day(first) + 28
    const seen = new Set<string>()
    const weeks = new Set<number>()
    for (const action of actions.toSorted((a, b) => a.day.localeCompare(b.day))) {
      if (action.day < first || action.day > asOf || (exit && action.day > exit)) throw new Error('处置日期不一致')
      if (day(action.day) >= until || !['安排重测', '继续等', '无需处理'].includes(action.kind)) continue
      if (opportunity !== '有事件') throw new Error('明确处置需要相关事件')
      if (seen.has(action.evidence)) continue
      weeks.add(monday(action.day))
      seen.add(action.evidence)
    }
    if (day(asOf) < until) {
      totals.未满四周++
      continue
    }
    totals.满四周++
    if (exit && day(exit) < until) totals.其中退出++
    totals[opportunity]++
    if (weeks.size >= 2) totals.两周复用++
  }
  return totals
}

/** Return anonymous summaries only. Never include identifiers, free text or dates. */
export function score(data: unknown) {
  const { sample, asOf, people } = schema.parse(data)
  const roles = [...new Set(people.map(p => p.role))]
  return {
    样本: sample,
    分组: roles.map(role => {
      const group = people.filter(p => p.role === role)
      return {
        角色: role, A: summarize(group, 'A'), B: summarize(group, 'B'), C: summarize(group, 'C'),
        B相对A: paired(group, 'A', 'B'), C相对B: paired(group, 'B', 'C'), 复用: observation(group, asOf)
      }
    })
  }
}
