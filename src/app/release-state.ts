import type { ProductId, ReleaseObservation } from '../core/domain/product'
import { evaluateReleases } from '../core/domain/product-release'
import type { ReleaseStatus, Store } from '../core/ports/store'

type Reference = { url: string; releaseId?: string }

/** The official ID survives renaming, the URL survives a recreated release. */
export function sameRelease(record: ReleaseObservation, reference: Reference) {
  return record.releaseId === reference.releaseId || record.url === reference.url
}

/** A shared product scan can postdate the last check of this specific topic. */
export function unverifiedScan(scan: ReleaseStatus | undefined, verifiedAt: number) {
  return !!scan && (!!scan.warning || !!scan.historyWarning || scan.batchId > verifiedAt)
}

/** Resolve historical references against one snapshot per product per query.
 * Never treat a truncated history as proof that an earlier release is still current. */
export function releaseLookup(store: Store) {
  const limit = 2048
  const products = new Map<ProductId, ReturnType<typeof evaluateReleases>['current']>()
  return (product: ProductId, reference: Reference) => {
    let current = products.get(product)
    if (!current) {
      const history = store.stories.releaseHistory(product, limit + 1)
      current = history.length > limit ? [] : evaluateReleases(history, [], 0).current
      products.set(product, current)
    }
    return current.find(entry => sameRelease(entry.row, reference))
  }
}
