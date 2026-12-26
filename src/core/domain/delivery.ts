export type DeliveryChannel = 'push' | 'email'
export type DeliveryState = 'pending' | 'sending' | 'accepted' | 'failed' | 'unknown' | 'skipped'

export interface DeliverySummary {
  id: string
  topicId: string
  topicName: string
  date: string
  revision: string
  channel: DeliveryChannel
  createdAt: number
  updatedAt: number
  attempt: number
  state: DeliveryState
  reason: string
}

export interface Delivery extends DeliverySummary {
  destinationHash: string
  subject: string
  text: string
}

export interface DeliveryStore {
  /** Keep the latest 90 editions per topic and channel. Never reset existing receipts. */
  enqueue(record: Delivery): void
  get(id: string): Delivery | undefined
  list(): DeliverySummary[]
  /** A late reply may only resolve the corresponding in-flight attempt. */
  transition(record: Delivery, next: DeliveryState, reason: string, now: number): boolean
  recoverInterrupted(now: number): void
}

export interface ChannelResult {
  ok: boolean
  unknown?: boolean
  error?: string
}
