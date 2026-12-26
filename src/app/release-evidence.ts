import { createHash } from 'node:crypto'
import { officialSource, type ProductId, type ReleaseObservation } from '../core/domain/product'
import type { evaluateReleases } from '../core/domain/product-release'

type Release = ReturnType<typeof evaluateReleases>['current'][number]

/** Pin the original text even if the change is outside the excerpt or SQLite reuses a deleted row ID.
 * Extending an unchanged observation's last-seen interval does not invalidate a choice. */
export function releaseStamp(row: ReleaseObservation, selection?: { id: string; publishedAt?: number; anchor: number }) {
  const { releaseId, tag, title, phase, url, summary, observedAt } = row
  const time = selection ? selection.publishedAt : row.publishedAt
  return createHash('sha256').update(JSON.stringify([
    selection?.id, releaseId, tag, title, phase, url, time, observedAt, selection?.anchor
  ])).update(summary).digest('hex')
}

export function releaseStage({ row, revision, publishedAt }: Release) {
  if (revision) return revision.withdrawn ? '已撤回' : '已更正'
  if (row.phase === 'prerelease') return '预发布'
  return publishedAt === undefined ? '正式版 · 发布时间待核' : '正式版'
}

export function trustedRelease(product: ProductId, { row, revision }: Release) {
  return row.tag.length <= 160 && /^\d{1,20}$/.test(row.releaseId) && officialSource(product, row) &&
    (!revision || (revision.evidence.tag.length <= 160 && officialSource(product, revision.evidence)))
}
