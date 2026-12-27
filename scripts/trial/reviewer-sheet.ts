import { z } from 'zod'
import { officialSource, productIds, PRODUCTS } from '../../src/core/domain/product'
import { date, day } from './score'

const status = z.enum(['active', 'paused', 'archived'])
const lifecycle = { active: '跟踪中', paused: '已暂停', archived: '已归档' }
const time = z.int().min(0).max(Date.parse('9999-12-31T23:59:59.999Z'))
const release = z.strictObject({
  tag: z.string().max(160), url: z.string().max(256), publishedAt: time.optional(),
  stage: z.enum(['预发布', '正式版', '正式版 · 发布时间待核', '已更正', '已撤回'])
}).refine(row => row.stage === '正式版' ? row.publishedAt !== undefined :
  row.stage !== '正式版 · 发布时间待核' || row.publishedAt === undefined)
const check = z.strictObject({
  batchId: time, at: time, since: time, verifiedAt: time.optional(),
  complete: z.boolean(), gap: z.string().min(1).max(160).optional(),
  reason: z.enum([
    '本次未能完整核实', '本次未发现发布记录', '本次仅见预发布', '本次仅见开启前的发布', '未发现需要新提醒的进展',
    '发现新正式版', '发现更正或撤回', '发现新正式版、发现更正或撤回', '发现更正或撤回、发现新正式版'
  ]),
  releases: z.array(release).max(16), omitted: z.int().nonnegative()
}).refine(row => {
  const incomplete = row.reason === '本次未能完整核实'
  if (row.complete) return !row.gap && !incomplete && row.verifiedAt === row.batchId
  return !!row.gap && (incomplete || row.reason.startsWith('发现')) &&
    (row.verifiedAt === undefined || row.verifiedAt === row.since)
})
const materialSchema = z.strictObject({
  product: z.enum(productIds), source: z.string(), zone: z.string().max(80).regex(/^[a-zA-Z0-9_+:/-]+$/),
  start: date, next: date, initial: status.optional(),
  changes: z.array(z.strictObject({ at: time, status })).max(128),
  days: z.array(z.strictObject({
    day: date, status: z.enum(['checked', 'unchecked', 'inactive']), count: z.int().min(0).max(128)
  })).length(7),
  checks: z.array(check).max(128),
  instructions: z.literal('另查当周官方记录，核对缺页、未检查时段和是否有漏报。参与者是否手查需另问。')
})

// Only fixed messages from product-check and a numeric HTTP status may cross this boundary.
function knownGap(gap: string, product: string) {
  const prefix = product + ' 官方发布源'
  if (gap.startsWith(prefix)) {
    const detail = gap.slice(prefix.length)
    return detail === '未启用或已移出主题，请恢复主题中的官方源' || detail === '未参与检查，请核对主题来源' ||
      /^采集失败(?:（HTTP [45]\d\d）)?，请重新检查主题$/.test(detail)
  }
  return gap === '缺少本轮的官方发布记录，等待下次检查' || gap.split('。').every(part =>
    part === '最新正式发布时间待核，暂缓新版提醒' || /^(?:发布列表检查|历史回查)不完整(?:（HTTP [45]\d\d）)?$/.test(part))
}

function invalid(): never {
  throw new Error('无法核实本周核对材料')
}

export function reviewCode(proof: string): string {
  if (typeof proof !== 'string' || !/^[0-9a-f]{32}$/.test(proof)) invalid()
  return proof.slice(0, 12)
}

/** Format only the selected evidence. The caller verifies the full frozen draw before passing it here. */
export function reviewerSheet(material: unknown, proof: string): string {
  const parsed = materialSchema.safeParse(material)
  if (!parsed.success) invalid()
  const { product, zone, start, next, source, initial, changes, checks, days } = parsed.data
  const { name, repo } = PRODUCTS[product]
  if (source !== 'https://github.com/' + repo + '/releases' ||
      new Date(start).getUTCDay() !== 1 || day(next) - day(start) !== 7) invalid()
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'shortOffset'
    })
  } catch { invalid() }
  const when = (ms: number) => format.format(ms)
  const events = [...changes, ...checks.toReversed()].sort((a, b) => a.at - b.at)
    .map(event => ({ event, date: when(event.at).slice(0, 10) }))
  if (events.some(e => e.date < start || e.date >= next)) invalid()
  const lines = [
    name + ' · 无提醒周核对', '核对代号 ' + reviewCode(proof),
    '当地时间 ' + zone + '  ' + start + ' 00:00 至 ' + next + ' 00:00（不含终点）',
    '官方发布页 ' + source, '', '周初状态 ' + (initial ? lifecycle[initial] : '尚未开启跟踪')
  ]
  for (const [i, row] of days.entries()) {
    const entries = events.filter(e => e.date === row.day)
    const count = entries.filter(e => 'batchId' in e.event).length
    if (day(row.day) !== day(start) + i || row.count !== count || (row.status === 'checked') !== !!count) invalid()
    const detail = row.status === 'inactive' ? '未跟踪' : row.status === 'unchecked' ? '未检查' : '检查 ' + row.count + ' 次'
    lines.push('', row.day + '  ' + detail)
    for (const { event: c } of entries) {
      if ('status' in c) {
        lines.push('  ' + when(c.at) + '  ' + lifecycle[c.status])
        continue
      }
      if (c.gap && !knownGap(c.gap, name)) invalid()
      lines.push('  观察于 ' + when(c.at) + '  ' + (c.complete ? '检查完整' : '检查有缺口') + ' · ' + c.reason,
        '  核对范围 ' + when(c.since) + ' 至批次开始 ' + when(c.batchId),
        c.verifiedAt === undefined ? '  尚无完整检查' : '  最近完整检查 ' + when(c.verifiedAt))
      if (c.gap) lines.push('  缺口 ' + c.gap)
      for (const ref of c.releases) {
        if (!officialSource(product, ref)) invalid()
        lines.push('    ' + ref.tag + ' · ' + ref.stage + (ref.publishedAt === undefined ? '' : ' · 发布于 ' + when(ref.publishedAt)),
          '    ' + ref.url)
      }
      if (c.omitted) lines.push('  未展示 ' + c.omitted + ' 条记录（原记录缺失或超出保留上限）')
    }
  }
  lines.push('', '待查问题', '请另查当周官方发布记录，核对缺页及未检查时段。未检查不代表没有发布。',
    '本周跟踪期间有哪些正式发布、更正或撤回？', '是否有漏报？哪些记录或时段仍无法核实？', '')
  return lines.join('\n')
}
