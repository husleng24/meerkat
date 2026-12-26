import type { DB } from './db'
import type { Delivery, DeliveryStore, DeliverySummary } from '../../core/domain/delivery'

const fields = 'id, topicId, topicName, date, revision, channel, createdAt, updatedAt, attempt, state, reason'

export function deliveryStore(db: DB): DeliveryStore {
  return {
    enqueue(record) {
      db.prepare(`INSERT INTO deliveries
        (${fields}, destinationHash, subject, text)
        VALUES (@id,@topicId,@topicName,@date,@revision,@channel,@createdAt,@updatedAt,@attempt,@state,@reason,
        @destinationHash,@subject,@text) ON CONFLICT(id) DO NOTHING`).run(record)
      db.prepare(`DELETE FROM deliveries WHERE id IN (
        SELECT id FROM deliveries WHERE topicId=? AND channel=? ORDER BY rowid DESC LIMIT -1 OFFSET 90
      )`).run(record.topicId, record.channel)
    },
    get(id) {
      return db.prepare('SELECT * FROM deliveries WHERE id=?').get(id) as Delivery | undefined
    },
    list() {
      return db.prepare(`SELECT ${fields} FROM deliveries ORDER BY rowid DESC`).all() as DeliverySummary[]
    },
    transition(record, next, reason, now) {
      return db.prepare(`UPDATE deliveries SET state=?, reason=?, updatedAt=?, attempt=attempt+?
        WHERE id=? AND state=? AND attempt=?`)
        .run(next, reason, now, next === 'sending' ? 1 : 0, record.id, record.state, record.attempt).changes === 1
    },
    recoverInterrupted(now) {
      db.prepare(`UPDATE deliveries SET state='unknown', reason='发送中断，没有收到回执', updatedAt=? WHERE state='sending'`).run(now)
    }
  }
}
