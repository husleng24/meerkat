import type { DB } from './db'
import type { CheckEvent, CheckStore, CheckDelivery, CheckSnapshot } from '../../core/domain/check-history'
import type { ReleaseObservation } from '../../core/domain/product'

interface Row {
  seq: number
  tail: number
  at: number
  status: CheckEvent['status']
  snapshot: string | null
  delivery: CheckDelivery | null
  pending: number
}

export function checkStore(db: DB): CheckStore {
  return {
    observed(product, batchId) {
      const ids = db.prepare('SELECT observed_ids FROM release_scans WHERE product_id=? AND batch_id=?')
        .pluck().get(product, batchId)
      return typeof ids === 'string' ? JSON.parse(ids) : []
    },

    record(storyId, snapshot) {
      // Resolve IDs in the same transaction as the check, before a later edit can replace the notes.
      const lookup = db.prepare(`
        SELECT id FROM release_observations
        WHERE product_id=(SELECT product_id FROM stories WHERE id=?) AND release_id=?
        ORDER BY id DESC LIMIT 1
      `).pluck()
      const references = snapshot.references.map(ref => {
        const key = lookup.get(storyId, ref.key)
        if (typeof key !== 'number') throw Error('无法定位本次发布记录')
        return { ...ref, key }
      })
      db.prepare(`
        INSERT INTO product_check_events(story_id,seq,at,status,batch_id,snapshot)
        SELECT id,product_event_seq+1,?,'active',?,? FROM stories WHERE id=?
      `).run(snapshot.at, snapshot.batchId, JSON.stringify({ ...snapshot, references }), storyId)
    },

    reportDelivery(storyId, batchId, result) {
      return db.prepare(`UPDATE product_check_events SET delivery=@result
        WHERE story_id=@storyId AND batch_id=@batchId AND snapshot->>'reminded'=1
          AND (delivery IS NULL OR (delivery='system' AND @result='failed'))`)
        .run({ storyId, batchId, result }).changes === 1
    },

    events(storyId) {
      const rows = db.prepare(`
        SELECT e.seq,e.at,e.status,e.snapshot,e.delivery,s.product_event_seq AS tail,
          (SELECT COUNT(*) FROM story_updates u WHERE u.story_id=e.story_id AND u.batch_id=e.batch_id AND u.pending=1) AS pending
        FROM product_check_events e JOIN stories s ON s.id=e.story_id WHERE e.story_id=? ORDER BY e.seq DESC LIMIT 128
      `).all(storyId) as Row[]
      return rows.reverse().map(({ seq, at, status, snapshot, pending, delivery, tail }, i) => {
        const check: CheckSnapshot<number> | undefined = snapshot ? JSON.parse(snapshot) : undefined
        return { seq, at, status, missingAfter: i === rows.length - 1 && tail > seq,
          check: check && { ...check, pending, delivery: delivery ?? undefined } }
      })
    },

    observations(product, keys) {
      const records = new Map<number, ReleaseObservation>()
      if (!keys.length) return records
      const rows = db.prepare(`
        SELECT id,record_json,observed_at,last_observed_at FROM release_observations
        WHERE product_id=? AND id IN (SELECT value FROM json_each(?))
      `).all(product, JSON.stringify(keys)) as Array<{ id: number; record_json: string; observed_at: number; last_observed_at: number }>
      for (const row of rows) records.set(row.id, {
        ...JSON.parse(row.record_json), observedAt: row.observed_at, lastObservedAt: row.last_observed_at
      })
      return records
    }
  }
}
