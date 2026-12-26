import type { ReleaseObservation } from '../core/domain/product'
import type { evaluateReleases } from '../core/domain/product-release'
import type { BasisChange, ProductAction } from '../core/domain/recheck'

type Releases = Pick<ReturnType<typeof evaluateReleases>, 'active' | 'revisions'>

export function excerpt(row: ReleaseObservation) {
  const { tag, url, publishedAt, observedAt, releaseId } = row
  const text = row.summary.trim()
  return { tag, url, publishedAt, observedAt, releaseId, quote: text.slice(0, 500), truncated: text.length > 500 }
}

// The official ID survives renaming, the URL survives a recreated release.
export function sameRelease(record: ReleaseObservation, reference: { url: string; releaseId?: string }) {
  return record.releaseId === reference.releaseId || record.url === reference.url
}

/** Compare the saved snapshot with present observations. Never reconstruct an old quote from new text. */
export function changesSince(action: ProductAction, { active, revisions }: Releases): BasisChange[] {
  return action.sources.flatMap<BasisChange>(({ tag, url }) => {
    const saved = action.basis?.url === url ? action.basis : undefined
    const reference = saved ?? { url }
    const revision = revisions.find(r => sameRelease(r.target, reference))
    if (revision) {
      const { evidence, statement, withdrawn } = revision
      if (evidence.observedAt <= action.at && action.assessment.evidence?.quote === statement) return []
      const raw = evidence.summary.trim()
      const quote = raw.replace(/[.。]$/, '') === statement ? raw : statement
      return [{ tag: revision.target.tag, url: evidence.url, observedAt: evidence.observedAt,
        kind: withdrawn ? 'withdrawn' : 'corrected', quote }]
    }
    const row = active.find(r => sameRelease(r, reference))
    if (!row) return [{ tag, url, kind: 'unavailable', quote: '' }]
    const quote = saved?.quote ?? (action.assessment.evidence?.url === url ? action.assessment.evidence.quote : undefined)
    if (row.observedAt > (saved?.observedAt ?? action.at) ||
        (quote && !row.summary.includes(quote) && !row.title.includes(quote))) {
      const latest = excerpt(row)
      return [{ tag: row.tag, url: row.url, observedAt: row.observedAt, kind: 'edited', quote: latest.quote,
        ...(latest.truncated ? { truncated: true } : {}) }]
    }
    return []
  })
}
