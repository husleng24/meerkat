import { createHash } from 'node:crypto'
import { officialSource, PRODUCTS, type ReleaseObservation } from '../core/domain/product'
import type { EvidencePage, EvidencePreview, EvidenceRef, EvidenceSearch, EvidenceSelection } from '../core/domain/product'
import type { Store } from '../core/ports/store'
import { sameRelease } from './decision-evidence'
import { productEvidence } from './product-watch'

type Context = NonNullable<ReturnType<typeof productEvidence>>
type Entry = Context['releases']['current'][number]
const pageSize = 10
const excerptLength = 900

// Select a single contiguous window, retaining context on both sides of a late match.
// A clipped window is never presented as a complete statement.
function passage(text: string, anchor: number) {
  if (!text) return '仅有发布记录，没有功能正文。'
  const overview = text.startsWith('【概述】')
  let start = 0, end = text.length
  if (text.length > excerptLength) {
    // Release notes often contain many short bullets. Keep the hit near the top,
    // while retaining the preceding lines that can limit its scope.
    const before = text.slice(Math.max(0, anchor - 360), anchor).split('\n').slice(-4).join('\n')
    const after = text.slice(anchor, anchor + excerptLength - before.length).split('\n', 5).join('\n')
    start = anchor - before.length
    end = anchor + after.length
  }
  const quote = text.slice(start, end).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
  const label = overview ? '材料概述' : '官方原文'
  const notice = start || end < text.length ? '节选 · 上下文不完整，请回查原文核对限制' : ''
  return label + notice + '\n' + (start ? '…' : '') + quote + (end < text.length ? '…' : '')
}

function sourceText(row: ReleaseObservation) {
  return row.summary.replace(/\r\n?/g, '\n').trim()
}

// Pin the complete release, even when an edit falls outside the visible excerpt.
// An unchanged observation extending the last-seen interval does not invalidate a choice.
function reference(id: string, { row, publishedAt }: Entry, anchor: number): EvidenceRef {
  const { releaseId, tag, title, phase, url, summary, observedAt } = row
  const stamp = createHash('sha256').update(JSON.stringify([
    id, releaseId, tag, title, phase, url, publishedAt, observedAt, anchor
  ])).update(summary).digest('hex')
  return { releaseId, anchor, stamp }
}

function stage({ row, revision, publishedAt }: Entry) {
  if (revision) return revision.withdrawn ? '已撤回' : '已更正'
  if (row.phase === 'prerelease') return '预发布'
  return publishedAt === undefined ? '正式版 · 发布时间待核' : '正式版'
}

function trusted(ctx: Context, { row, revision }: Entry) {
  return row.tag.length <= 160 && /^\d{1,20}$/.test(row.releaseId) && officialSource(ctx.product, row) &&
    (!revision || (revision.evidence.tag.length <= 160 && officialSource(ctx.product, revision.evidence)))
}

function matchIn(text: string, pattern: RegExp, start = 0) {
  const match = pattern.exec(text.slice(start))
  return match?.[0] ? { index: start + match.index, length: match[0].length } : undefined
}

function result(ctx: Context, entry: Entry, pattern: RegExp) {
  const { row, revision, publishedAt } = entry
  const source = revision?.evidence ?? row
  const current = revision?.statement ?? sourceText(row)
  const anchor = pattern.test(row.tag) ? 0 : current.search(pattern)
  if (anchor < 0 && !revision) return
  // Retractions can omit the original feature name. Keep that term discoverable
  // without making the historical text eligible for copying.
  const previous = revision && ctx.records.findLast(r => r.observedAt < source.observedAt &&
    sameRelease(r, row) && officialSource(ctx.product, r))
  const prior = previous && sourceText(previous)
  const oldAnchor = prior ? prior.search(pattern) : -1
  if (anchor < 0 && oldAnchor < 0) return
  const oldText = prior && passage(prior, Math.max(oldAnchor, 0))
  const note = revision && current.length <= excerptLength ? current : passage(current, Math.max(0, anchor))
  return {
    tag: row.tag, url: source.url, stage: stage(entry), observedAt: source.observedAt,
    publishedAt: revision ? undefined : publishedAt,
    note, match: matchIn(note, pattern, revision ? 0 : note.indexOf('\n') + 1),
    previous: oldText, previousMatch: oldText && anchor < 0 ? matchIn(oldText, pattern, oldText.indexOf('\n') + 1) : undefined,
    ref: revision ? undefined : reference(ctx.story.id, entry, current.length <= excerptLength ? 0 : anchor)
  }
}

/** Search public records only. A query is local and is never embedded in shared text. */
export function searchEvidence(store: Store, { id, query, offset }: EvidenceSearch): EvidencePage | null {
  const ctx = productEvidence(store, id)
  if (!ctx) return null
  const term = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(term, 'iu')
  const entries = ctx.releases.current.sort((a, b) =>
    (b.publishedAt ?? b.row.observedAt) - (a.publishedAt ?? a.row.observedAt))
  const rows: EvidencePage['rows'] = []
  let found = 0
  for (const entry of entries) {
    if (!trusted(ctx, entry)) continue
    const hit = result(ctx, entry, pattern)
    if (!hit) continue
    found++
    if (found <= offset) continue
    if (rows.length === pageSize) break
    rows.push(hit)
  }
  return { rows, gap: ctx.gap, verifiedAt: ctx.story.check?.verifiedAt, hasMore: found > offset + rows.length }
}

/** Resolve all selections together. Never fall back to another release or to the whole batch. */
export function previewEvidence(store: Store, { id, items }: EvidenceSelection): EvidencePreview {
  if (items.length < 1 || items.length > 2 || new Set(items.map(r => r.releaseId)).size !== items.length) {
    return { ok: false, error: '请选择一至两条不同的公开依据。' }
  }
  const ctx = productEvidence(store, id)
  if (!ctx) return { ok: false, error: '找不到当前跟踪，请重新打开。' }
  const parts = [PRODUCTS[ctx.product].name + ' · 选中的公开依据']
  for (const item of items) {
    const entry = ctx.releases.current.find(e => e.row.releaseId === item.releaseId)
    if (!entry || entry.revision || !trusted(ctx, entry) ||
        reference(id, entry, item.anchor).stamp !== item.stamp) {
      return { ok: false, error: '所选原文已变化，请移除失效项并重新核对。' }
    }
    const { row } = entry
    parts.push(row.tag + ' · ' + stage(entry) + '\n' + row.url + '\n' + passage(sourceText(row), item.anchor))
  }
  parts.push('适用范围仍需核对，请按具体部署环境验证。')
  if (ctx.gap) parts.push('检查存在缺口，以上为历史记录。')
  return { ok: true, text: parts.join('\n\n') }
}
