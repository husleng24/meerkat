import type { ManualEvent } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import type { EntityEventCluster } from './entity-events'
import { eventWatches, saveEventMembers, snapshotKey, storedEvent, type EventMemberStore } from './event-identity'

type MergeStore = EventMemberStore & Pick<Store, 'settings' | 'transaction'>

interface MergeRecord {
  id: string
  entityId: string
  title: string
  newEventId: string
  at: number
  removed: ManualEvent[]
  /** Watches on the same automatic event can have been started at different times. */
  watchMembers?: Record<string, string[]>
  /** 旧记录只有时间戳，新记录还能识别同一毫秒内的拆分。 */
  itemIds?: string[]
}

const historyKey = 'events.mergeHistory'

function history(store: MergeStore): MergeRecord[] {
  return store.settings.get<MergeRecord[]>(historyKey) ?? []
}

export function mergeHistory(store: MergeStore) {
  return history(store).map(({ id, entityId, title, newEventId, at }) => ({ id, entityId, title, newEventId, at }))
}

export function mergeEvents(store: MergeStore, entityId: string, keys: string[], clusters: EntityEventCluster[]) {
  const changed = { ok: false, error: '事件不存在或已被修改' }
  if (keys.length < 2 || new Set(keys).size !== keys.length) return changed
  const byKey = new Map(clusters.map((c) => [c.key, c]))
  const first = byKey.get(keys[0]!)
  if (!first) return changed
  const items = new Set<string>()
  const removed: ManualEvent[] = []
  for (const key of keys) {
    const cluster = byKey.get(key)
    if (!cluster) return changed
    const snapshot = storedEvent(store, key)
    if (!snapshot && key.startsWith('manual:')) return changed
    if (snapshot && snapshot.entityId !== entityId) return changed
    if (snapshot) removed.push(snapshot)
    for (const id of snapshot?.itemIds ?? []) items.add(id)
    for (const item of cluster.items) items.add(item.id)
  }
  const references = store.manualEvents.referencedKeys()
  const bound = keys.filter((key) => references.has(key))
  if (bound.length > 1) return { ok: false, error: '多个事件已有个人记录，请分别保留，避免覆盖判断、评论或跟踪' }
  const eventKey = bound[0]
  const { title, event } = first
  const itemIds = [...items]
  const at = Date.now()
  const id = crypto.randomUUID()
  const newEventId = 'me-' + id
  const watchMembers = eventKey && Object.fromEntries(
    eventWatches(store, eventKey).map((story) => [story.id, story.members?.map((m) => m.itemId)])
  )
  const record = { id: 'mh-' + id, entityId, title, newEventId, at, removed, itemIds, watchMembers }
  store.transaction(() => {
    for (const old of removed) store.manualEvents.remove(old.id)
    saveEventMembers(store, { id: newEventId, entityId, eventKey, title, event, itemIds, createdAt: at, updatedAt: at })
    store.settings.set(historyKey, [record, ...history(store)].slice(0, 20))
  })
  return { ok: true, key: eventKey ?? 'manual:' + newEventId }
}

function canRestore(store: MergeStore, record: MergeRecord): boolean {
  const current = store.manualEvents.get(record.newEventId)
  if (!current || current.entityId !== record.entityId || current.title !== record.title) return false
  const key = snapshotKey(current)
  if (store.manualEvents.referencedKeys().has(key) && !record.removed.some((m) => snapshotKey(m) === key)) return false
  // 写入又清除判断也会更新时间。新历史能直接核对成员，旧历史才依赖时间戳。
  if (current.createdAt !== record.at || (!record.itemIds && current.updatedAt !== record.at)) return false
  if (record.itemIds) {
    if (record.itemIds.length !== current.itemIds.length) return false
    if (record.itemIds.some((id, index) => current.itemIds[index] !== id)) return false
  }
  return record.removed.every((m) => {
    if (m.entityId !== record.entityId || store.manualEvents.get(m.id)) return false
    // 合并时释放的旧键可能已分配给新报道，撤销不能占用它。
    return !m.eventKey || m.eventKey === key || !store.manualEvents.byKey(m.eventKey)
  })
}

/** 原事件保留未拆出的成员和个人记录，新事件单独起号。 */
export function splitEvent(store: MergeStore, entityId: string, cluster: EntityEventCluster, ids: string[], title?: string) {
  const selected = new Set(ids)
  const members = cluster.items.filter((item) => selected.has(item.id))
  if (!members.length || members.length !== selected.size) return { ok: false, error: '所选内容已不在该事件中' }
  const old = storedEvent(store, cluster.key)
  // 当前事件已加载快照中的全部存活报道，不能把旧快照中的失效 ID 算作成员。
  const remaining = cluster.items.map((item) => item.id).filter((id) => !selected.has(id))
  if (!remaining.length && store.manualEvents.referencedKeys().has(cluster.key)) {
    return { ok: false, error: '请给已有个人记录的原事件保留至少一条报道' }
  }
  const now = Date.now()
  return store.transaction(() => {
    if (old) {
      if (remaining.length) saveEventMembers(store, { ...old, itemIds: remaining, updatedAt: now })
      else store.manualEvents.remove(old.id)
    }
    const id = 'me-' + crypto.randomUUID()
    store.manualEvents.upsert({
      id, entityId, title: title?.trim() || members[0]!.title, event: cluster.event,
      itemIds: [...selected], createdAt: now, updatedAt: now
    })
    return { ok: true, key: 'manual:' + id }
  })
}

export function restoreAutomaticEvent(store: MergeStore, key: string) {
  const old = storedEvent(store, key)
  if (!old) return { ok: false, error: '不是手动事件' }
  if (store.manualEvents.referencedKeys().has(snapshotKey(old))) {
    return { ok: false, error: '该事件已关联个人记录，无法恢复为自动聚类' }
  }
  store.manualEvents.remove(old.id)
  return { ok: true }
}

/** 界面只允许撤销该实体的最后一步，须与用户看到的记录和事件版本完全一致。 */
export function undoMerge(store: MergeStore, entityId: string, historyId: string) {
  return store.transaction(() => {
    const records = history(store)
    const record = records.find((r) => r.entityId === entityId)
    if (!record || record.id !== historyId) return { ok: false, error: '合并历史已变化，请重新确认' }
    if (!canRestore(store, record)) return { ok: false, error: '事件已被修改或删除，无法撤销这次合并' }
    store.manualEvents.remove(record.newEventId)
    for (const old of record.removed) saveEventMembers(store, old, record.watchMembers)
    store.settings.set(historyKey, records.filter((r) => r !== record))
    return { ok: true }
  })
}
