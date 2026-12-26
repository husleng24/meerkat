import { createHash } from 'node:crypto'
import type { Store } from '../core/ports/store'
import type { Topic } from '../core/domain/types'
import type { ChannelResult, Delivery, DeliveryChannel } from '../core/domain/delivery'
import type { BriefStatus } from '../app/no-change'
import { buildEmailMessage, readEmailConfig, sendEmail } from './email'
import { getSmtpPassword } from './email-secret'
import { lockedWebhookIdentity, readPushConfig, sendPush } from './push'

function destination(store: Store, channel: DeliveryChannel, original?: string) {
  if (channel === 'push') {
    const config = readPushConfig(store)
    return {
      enabled: config.enabled,
      readable: !!config.webhookUrl,
      hash: config.webhookUrl && !original?.startsWith('locked:')
        ? fingerprint([config.platform, config.webhookUrl]) : lockedWebhookIdentity(store, config.platform),
      send: (row: Delivery) => sendPush(config, row.text)
    }
  }
  const config = readEmailConfig(store)
  return {
    enabled: config.enabled,
    readable: true,
    hash: fingerprint([config.host, config.port, config.secure, config.user, config.from, config.to]),
    send: (row: Delivery) => sendEmail(config, getSmtpPassword(store), { subject: row.subject, text: row.text })
  }
}

function fingerprint(fields: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex')
}

/** Called inside the publication transaction. Never persist addresses, secrets or a copy of the full brief. */
export function enqueueEdition(
  store: Store, topic: Topic, revision: string, edition: { date: string; markdown: string }, status: BriefStatus
): Delivery[] {
  const now = Date.now()
  const message = buildEmailMessage(topic.name, edition.date, edition.markdown, status)
  return (['push', 'email'] as const).map(channel => {
    const { enabled, hash, readable } = destination(store, channel)
    const row: Delivery = {
      id: revision + '.' + channel, topicId: topic.id, topicName: topic.name, date: edition.date, revision,
      channel, createdAt: now, updatedAt: now, attempt: 0,
      state: !enabled ? 'skipped' : !readable ? 'failed' : 'pending',
      reason: !enabled ? '生成时未启用' : !readable ? '无法读取原地址，未发送' : '',
      destinationHash: hash, subject: enabled ? message.subject : '', text: enabled ? message.text : ''
    }
    store.deliveries.enqueue(row)
    return row
  })
}

export interface RetryRequest {
  attempt: number
  confirmDuplicate: boolean
}

/** Automatic dispatch can claim only a freshly queued edition. Retries must name the observed attempt. */
export async function dispatchDelivery(store: Store, id: string, retry?: RetryRequest): Promise<ChannelResult> {
  const ledger = store.deliveries
  const row = ledger.get(id)
  const stale = { ok: false, error: '状态已变化，请刷新交付记录' }
  if (!row || (retry && retry.attempt !== row.attempt)) return stale
  if (row.state === 'unknown' && !retry?.confirmDuplicate) {
    return { ok: false, error: '原请求可能已被接受，补发可能产生重复消息' }
  }
  if (row.state !== 'pending' && !(retry && (row.state === 'failed' || row.state === 'unknown'))) return stale
  const target = destination(store, row.channel, row.destinationHash)
  if (!target.enabled || !target.readable || !row.destinationHash || row.destinationHash !== target.hash) {
    const error = '原渠道已停用、不可读取或地址变更，已阻止发送'
    if (row.state === 'pending') ledger.transition(row, 'failed', error, Date.now())
    return { ok: false, error }
  }
  if (!ledger.transition(row, 'sending', '', Date.now())) return stale
  let result: ChannelResult
  try {
    result = await target.send(row)
  } catch {
    result = { ok: false, unknown: true, error: '发送中断，未获取回执' }
  }
  const state = result.ok ? 'accepted' : result.unknown ? 'unknown' : 'failed'
  const changed = ledger.transition({ ...row, state: 'sending', attempt: row.attempt + 1 }, state, result.error ?? '', Date.now())
  return changed ? result : stale
}
