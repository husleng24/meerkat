import { createHash } from 'node:crypto'
import type { Brief } from '../core/domain/types'

/** A timestamp alone cannot distinguish concurrent rewrites of one edition. */
export function briefRevision({ topicId, date, createdAt, markdown, irJson, model }: Brief): string {
  return createHash('sha256').update(JSON.stringify([topicId, date, createdAt, markdown, irJson, model])).digest('hex')
}
