import type { DB } from './db'
import type { ProductAction, RecheckStore } from '../../core/domain/recheck'

export function recheckStore(db: DB): RecheckStore {
  return {
    revision(id) {
      const revision = db.prepare(`
        SELECT COALESCE((SELECT rowid FROM product_preferences WHERE story_id=?),0)
          || '/' || COALESCE((SELECT MAX(rowid) FROM product_actions WHERE story_id=?),0)
      `).pluck().get(id, id)
      return String(revision)
    },
    preference(id) {
      const row = db.prepare('SELECT preferences FROM product_preferences WHERE story_id=?').pluck().get(id)
      return typeof row === 'string' ? JSON.parse(row) : undefined
    },
    configure(id, preference) {
      // A replacement allocates a fresh rowid even when a preference is changed back.
      db.prepare('INSERT OR REPLACE INTO product_preferences(story_id,preferences) VALUES (?,?)')
        .run(id, JSON.stringify(preference))
    },
    record(action) {
      db.prepare('INSERT INTO product_actions(story_id,at,snapshot) VALUES (?,?,?)')
        .run(action.storyId, action.at, JSON.stringify(action))
    },
    latest(id) {
      const row = db.prepare('SELECT snapshot FROM product_actions WHERE story_id=? ORDER BY rowid DESC LIMIT 1').pluck().get(id)
      return typeof row === 'string' ? JSON.parse(row) : undefined
    },
    citations(id) {
      return db.prepare(`
        SELECT s.value->>'url' AS url, MIN(a.at) AS at
        FROM product_actions a, json_each(a.snapshot,'$.sources') s
        WHERE a.story_id = ? AND json_type(s.value,'$.url') = 'text'
        GROUP BY s.value->>'url'
      `).all(id) as Array<{ url: string; at: number }>
    },
    between(start, until) {
      const rows = db.prepare('SELECT snapshot FROM product_actions WHERE at>=? AND at<? ORDER BY at DESC,rowid DESC')
        .pluck().all(start, until) as string[]
      return rows.map(row => JSON.parse(row) as ProductAction)
    }
  }
}
