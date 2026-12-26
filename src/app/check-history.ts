import { officialSource, PRODUCTS, type ProductId } from '../core/domain/product'
import type { CheckEntry, CheckEvent, CheckHistory, WeekRequest } from '../core/domain/check-history'
import { evaluateReleases } from '../core/domain/product-release'
import type { Store } from '../core/ports/store'
import { releaseStamp } from './release-evidence'
import { sameRelease } from './decision-evidence'

// Work in local calendar labels. A real week can contain 167 or 169 hours.
function calendar(zone: string, day: string) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(day)) return
  const index = new Date(day)
  if (!Number.isFinite(index.getTime()) || index.toISOString().slice(0, 10) !== day) return
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const monday = index.getTime() - (index.getUTCDay() + 6) % 7 * 86400000
  const date = (i: number) => new Date(monday + i * 86400000).toISOString().slice(0, 10)
  return { local: (ms: number) => format.format(ms), date }
}

type EventCheck = NonNullable<CheckEvent['check']>

function presentChecks(store: Store, product: ProductId, rows: EventCheck[]) {
  const keys = new Set(rows.flatMap(c => c.references.map(r => r.key)))
  const records = store.checks.observations(product, [...keys])
  const stamps = new Map(Array.from(records, ([key, row]) => [key, releaseStamp(row)]))
  // Missing current data must not overwrite a preserved observation or imply validity.
  const history = keys.size ? store.stories.releaseHistory(product, 2049) : []
  const current = history.length > 2048 ? [] : evaluateReleases(history, [], 0).current
  return ({ references, ...row }: EventCheck): CheckEntry => {
    const releases = references.flatMap(ref => {
      const original = records.get(ref.key)
      if (!original || ref.stamp !== stamps.get(ref.key) || ref.tag !== original.tag || !officialSource(product, original)) return []
      const text = original.summary.trim()
      const latest = current.find(entry => sameRelease(entry.row, original))
      let change: string | undefined
      if (!latest) change = '暂时无法核对当前版本，请回查官方出处'
      else if (latest.revision && ref.stage !== '已撤回' && (latest.revision.withdrawn || ref.stage !== '已更正')) {
        change = latest.revision.withdrawn ? '已撤回，原记录失效' : '已更正，原记录失效'
      } else if (latest.row.observedAt !== original.observedAt || latest.row.summary !== original.summary ||
        latest.row.phase !== original.phase || latest.row.tag !== original.tag || latest.row.title !== original.title ||
        latest.row.releaseId !== original.releaseId) {
        change = '记录已变化，请核对当前原文'
      }
      return [{ tag: ref.tag, url: original.url, stage: ref.stage, publishedAt: ref.publishedAt,
        quote: text.slice(0, 180).replace(/[\uD800-\uDBFF]$/, ''), clipped: text.length > 180, change }]
    })
    return { ...row, releases, omitted: row.omitted + references.length - releases.length }
  }
}

/** Classify a watch by observations and lifecycle during the requested local week.
 * Current read state, later edits and notification channel do not change the sample. */
export function checkHistory(store: Store, request: WeekRequest, now = Date.now()): CheckHistory | null {
  const { id, zone, day } = request
  let week
  try { week = calendar(zone, day) } catch { return null }
  if (!week || !Number.isFinite(now)) return null
  const story = store.stories.get(id)
  if (!story?.productId) return null
  const product = story.productId
  const { local, date } = week
  const start = date(0), next = date(7), today = local(now)
  const inWeek = (ms: number) => { const d = local(ms); return d >= start && d < next }
  const events = store.checks.events(id).filter(e => e.at <= now)
  const first = events[0]
  const attempts = events.flatMap(e => e.check ? [e.check] : []).reverse()
  const selected = attempts.filter(c => inWeek(c.at))
  const last = attempts[0]
  const present = presentChecks(store, product, last ? [last, ...selected] : selected)
  const checks = selected.map(present)
  const dates = checks.map(c => local(c.at))
  const initial = events.findLast(e => local(e.at - 1) < start)?.status
  // A legacy baseline records the state at upgrade, not a user action.
  const changes = events.filter(e => !e.check && (e.seq > 1 || e.at === story.createdAt) && inWeek(e.at))
    .map(({ at, status }) => ({ at, status }))
  const tracked: Array<[string, string]> = []
  const gaps: Array<[string, string]> = []
  // A legacy, truncated or damaged journal is silent only outside its known range.
  const created = local(story.createdAt)
  if (!first) gaps.push([created, today])
  else if (first.seq > 1) gaps.push([created, local(first.at)])
  else if (first.at > story.createdAt) gaps.push([created, local(first.at - 1)])
  for (const [i, e] of events.entries()) {
    const after = events[i + 1]
    const until = after?.at ?? now + 1
    if (after && after.seq !== e.seq + 1) gaps.push([local(e.at), local(after.at)])
    if (e.status === 'active' && until > e.at) tracked.push([local(e.at), local(until - 1)])
  }
  const saved = events.at(-1)
  if (saved?.missingAfter) gaps.push([local(saved.at), today])
  const days: CheckHistory['days'] = []
  let known = true, active = false
  for (let i = 0; i < 7; i++) {
    const d = date(i)
    const count = dates.filter(label => label === d).length
    const hasGap = gaps.some(([from, to]) => from <= d && d <= to)
    const watching = tracked.some(([from, to]) => from <= d && d <= to)
    if (d <= today && hasGap) known = false
    if (watching || count) active = true
    days.push({ day: d, count, status: d > today ? 'future' : hasGap ? 'unknown' :
      count ? 'checked' : watching ? 'unchecked' : 'inactive' })
  }
  const warning = story.coverageWarning?.includes('未能保存') ? '最近一次跟踪未能保存，请重新检查主题。' :
    saved?.missingAfter ? '最近一次检查的记录不全，请重新检查主题。' : undefined
  const topic = store.topics.get(story.topicId)
  return {
    id, zone, product, scheduled: !!topic?.enabled, topic: topic?.name ?? '原主题已不可用',
    source: 'https://github.com/' + PRODUCTS[product].repo + '/releases',
    start, end: date(6), previous: date(-7), next, closed: today >= next, active, initial, known,
    reminders: checks.filter(c => c.reminded).length, checks, changes, days,
    latest: last && present(last), warning
  }
}
