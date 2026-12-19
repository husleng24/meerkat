/**
 * 自动事件首次产生个人记录时保存原键和成员。手动合并、拆分改变的是成员列表，
 * 判断、评论和跟踪始终通过原键定位，避免在三个表之间搬运或覆盖记录。
 */
import { createHash } from 'node:crypto'
import type { EventNote, ManualEvent, Story } from '../core/domain/types'
import type { Store, TimelineEntry, TimelineQuery } from '../core/ports/store'
import {
  buildEntityEventClusters, classifyEntityEvent, EVENT_GAP_MS, eventCluster, eventKeyForItem,
  type EntityEvent, type EntityEventCluster, type EventTimelineItem
} from './entity-events'

type EventStore = Pick<Store, 'manualEvents'>
export type EventMemberStore = Pick<Store, 'manualEvents' | 'stories' | 'items'>

export const snapshotKey = (row: ManualEvent) => row.eventKey ?? 'manual:' + row.id

/** 快照保留人工整理的成员，判断、评论、跟踪才决定能否移除。 */
export function removeEntity(store: Store, entityId: string) {
  if (!store.entities.get(entityId)) return { ok: false, error: '实体不存在' }
  const snapshots = store.manualEvents.list(entityId)
  const references = store.manualEvents.referencedKeys()
  if (snapshots.some((row) => references.has(snapshotKey(row))) ||
      [...references].some((key) => key.startsWith(entityId + ':'))) {
    return { ok: false, error: '该实体有关联的事件判断、评论或跟踪，请保留原实体' }
  }
  store.transaction(() => {
    for (const row of snapshots) store.manualEvents.remove(row.id)
    store.entities.remove(entityId)
  })
  return { ok: true }
}

export function storedEvent(store: EventStore, key: string): ManualEvent | undefined {
  const bound = store.manualEvents.byKey(key)
  if (bound || !key.startsWith('manual:')) return bound
  return store.manualEvents.get(key.slice('manual:'.length))
}

function classify(item: TimelineEntry): EventTimelineItem {
  return { ...item, event: classifyEntityEvent(item.title, item.summary, item.url) }
}

export function entityTimeline(store: Store, entityId: string, extraIds: string[] = [], limit = 1000): EventTimelineItem[] {
  return store.entities.timeline(entityId, { limit, extraIds }).map(classify)
}

function readEvents(store: Store, entityId: string, query: Omit<TimelineQuery, 'extraIds'>) {
  const snapshots = store.manualEvents.list(entityId)
  const extraIds = [...new Set(snapshots.flatMap((m) => m.itemIds))]
  const rows = store.entities.timeline(entityId, { ...query, extraIds })
  const archived = store.items.archivedIds(extraIds)
  return { entityId, snapshots, rows, archived }
}

export function entityEvents(store: Store, entityId: string, limit = 1000) {
  return clusterEvents(readEvents(store, entityId, { limit }))
}

function clusterEvents({ entityId, snapshots, rows, archived }: ReturnType<typeof readEvents>) {
  const timeline = rows.map(classify)
  const claimed = new Set<string>()
  const fixed: EntityEventCluster[] = []
  const closed: Array<EntityEventCluster & { manual: boolean }> = []
  for (const row of snapshots) {
    const ids = new Set(row.itemIds)
    for (const id of ids) claimed.add(id)
    const items = timeline.filter((item) => ids.has(item.id))
    if (!items.length) continue
    const cluster = eventCluster(snapshotKey(row), items)
    cluster.title = row.title
    cluster.event = row.event as EntityEvent
    // 人工整理的事件遵从用户选择。只剩归档资料的自动快照保留原入口，不再吸收同名新事件。
    const manual = row.id !== row.eventKey
    if (manual || items.every((item) => archived.has(item.id))) closed.push({ ...cluster, manual })
    else fixed.push(cluster)
  }
  const unclaimed = timeline.filter((item) => !claimed.has(item.id))
  // 旧库里素材可能已被删除，空快照的身份也不能分给其他事件。
  const reserved = snapshots.flatMap((row) => row.eventKey ? [row.eventKey] : [])
  const auto = buildEntityEventClusters(entityId, unclaimed, { fixed, reserved })
    .filter((c) => c.event !== 'other')
  return [
    ...closed,
    ...auto.map((c) => ({ ...c, manual: false }))
  ].sort((a, b) => b.items.length - a.items.length || b.latestAt - a.latestAt)
}

export function findEvent(store: Store, key: string, entityId?: string) {
  const owner = storedEvent(store, key)?.entityId ?? key.split(':')[0]!
  if (!owner || (entityId && owner !== entityId)) return undefined
  const cluster = entityEvents(store, owner).find((c) => c.key === key)
  return cluster && { entityId: owner, ...cluster }
}

export function eventWatches(store: EventMemberStore, key: string) {
  return store.stories.list().filter((story) => story.eventKey === key && story.watch)
}

/** Preserve observations from before the edit or pause, even if a report has since changed. */
export function captureMissingBaselines(store: EventMemberStore, storyId: string, ids: string[], at: number) {
  const known = new Set(store.stories.evidence(storyId, ids).map((item) => item.itemId))
  const added = store.items.existingIds(ids.filter((id) => !known.has(id)))
  if (added.size) store.stories.addItems(storyId, [...added], at)
}

/** Confirm new sources only for new members. An ended watch keeps its scope for
 * a future resume without collecting more evidence or resetting its end time. */
function updateMembers(store: EventMemberStore, story: Story, ids: string[]) {
  const confirmed = new Map(story.members?.map((member) => [member.itemId, member]))
  for (const member of store.items.origins(ids.filter((id) => !confirmed.has(id)))) {
    confirmed.set(member.itemId, member)
  }
  const members = ids.map((id) => confirmed.get(id)!)
  const updatedAt = story.status === 'archived' ? story.updatedAt : Math.max(story.updatedAt, Date.now())
  if (story.status !== 'archived') captureMissingBaselines(store, story.id, ids, updatedAt)
  store.stories.update(story.id, { members, updatedAt })
}

/** Apply a manual edit or undo in the caller's transaction. */
export function saveEventMembers(store: EventMemberStore, event: ManualEvent, prior?: Record<string, string[]>): void {
  store.manualEvents.upsert(event)
  if (!event.eventKey) return
  for (const story of eventWatches(store, event.eventKey)) {
    updateMembers(store, story, prior?.[story.id] ?? event.itemIds)
  }
}

/** Restore missing legacy bindings without replacing a watch's own confirmed scope. */
function bindSnapshot(store: EventMemberStore, event: ManualEvent & { eventKey: string }) {
  store.manualEvents.upsert(event)
  for (const story of eventWatches(store, event.eventKey)) {
    if (!story.members?.length) updateMembers(store, story, event.itemIds)
  }
}

/** Bind personal records and the event snapshot in the same transaction. */
export function bindEvent(store: EventMemberStore, entityId: string, cluster: EntityEventCluster): void {
  const old = storedEvent(store, cluster.key)
  const ids = [...new Set([...(old?.itemIds ?? []), ...cluster.items.map((i) => i.id)])]
  // A live cluster can contain other products. Editing a note or opening a
  // conversation must never expand an existing watch after a split or undo.
  if (old?.eventKey && (old.itemIds.length === ids.length ||
    eventWatches(store, old.eventKey).some((s) => s.status !== 'archived'))) return
  const now = Date.now()
  bindSnapshot(store, {
    id: old?.id ?? cluster.key,
    entityId,
    eventKey: cluster.key,
    title: cluster.title,
    event: cluster.event,
    itemIds: ids,
    createdAt: old?.createdAt ?? now,
    updatedAt: now
  })
}

export function saveEventNote(store: Store, input: Omit<EventNote, 'createdAt' | 'updatedAt'>) {
  const old = store.eventNotes.get(input.eventKey)
  const cluster = findEvent(store, input.eventKey, input.entityId)
  // 周回顾允许编辑失去原始素材的旧记录，但不能写入一个不存在或属于其他实体的新事件。
  if (!cluster && (!old || (input.entityId && input.entityId !== old.entityId))) {
    return { ok: false, error: '事件已变化，请刷新后重试' }
  }
  const now = Date.now()
  const note: EventNote = {
    ...old, ...input,
    entityId: cluster?.entityId ?? old?.entityId,
    title: cluster?.title ?? old?.title,
    eventType: cluster?.event ?? old?.eventType,
    latestAt: cluster?.latestAt ?? old?.latestAt,
    createdAt: old?.createdAt ?? now, updatedAt: now
  }
  store.transaction(() => {
    if (cluster) bindEvent(store, cluster.entityId, cluster)
    store.eventNotes.upsert(note)
  })
  return { ok: true, note }
}

function legacyKeys(entityId: string, item: EventTimelineItem) {
  const key = eventKeyForItem(entityId, item)
  return [key, key.slice(0, key.lastIndexOf(':'))] // 早期版本只有实体、类型和日期。
}

/** 自动键按上海日期生成。回退键没有日期，直接批量查找对应的报道。 */
function recoveryWindows(store: Store, entityId: string, keys: Set<string>) {
  const dates = new Set<number>()
  const ids = new Set<string>()
  for (const key of keys) {
    const [, , date, ...rest] = key.split(':')
    if (date === 'item' && rest.length) {
      const id = rest.join(':')
      ids.add(id)
      ids.add(id.replace(/:\d+$/, ''))
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const start = Date.parse(date + 'T00:00:00+08:00')
    if (Number.isFinite(start)) dates.add(start)
  }
  const windows: [number, number][] = [...dates].map((start) => [start - EVENT_GAP_MS, start + 86_400_000 + EVENT_GAP_MS])
  if (ids.size) {
    const rows = store.entities.timeline(entityId, { limit: 0, extraIds: [...ids] })
    for (const { at } of rows) windows.push([at - EVENT_GAP_MS, at + EVENT_GAP_MS + 1])
  }
  return { windows, ids }
}

function recoveryInput(store: Store, entityId: string, keys: Set<string>) {
  const { windows, ids } = recoveryWindows(store, entityId, keys)
  if (!windows.length) return
  const marker = 'events.recovery.v1.' + entityId
  const failed = store.settings.get(marker)
  // 只记失败时的输入摘要。补录、改标题、整理成员、归档等都会触发重试。
  const load = (ranges: [number, number][]) => {
    const input = readEvents(store, entityId, { windows: ranges })
    const digest = createHash('sha256')
      .update(JSON.stringify([[...keys], ranges, input.rows, input.snapshots, [...input.archived]]))
      .digest('hex')
    return digest === failed ? undefined : { input, marker, digest }
  }
  const local = load(windows)
  if (!local) return
  // 聚类从新到旧。一旦窗口末尾有报道，窗外更晚的报道也可能改变它的归属。
  const { rows } = local.input
  const clipped = windows.some(([, end]) => rows.some(({ at }) => at >= end - EVENT_GAP_MS && at < end))
  if (!clipped) return local
  const match = rows.some((row) => ids.has(row.id) || legacyKeys(entityId, classify(row)).some((k) => keys.has(k)))
  if (!match) {
    store.settings.set(marker, local.digest)
    return
  }
  const from = Math.min(...windows.map(([start]) => start))
  return load([[from, Number.MAX_SAFE_INTEGER]])
}

/** 旧库中首篇报道可能已经改变。只用能唯一还原原键的成员回填，无法确认的旧判断仍可从周回顾访问。 */
export function restoreEventBindings(store: Store): void {
  const pending = new Map<string, Set<string>>()
  for (const key of store.manualEvents.unboundKeys()) {
    if (key.startsWith('manual:')) {
      const row = storedEvent(store, key)
      if (row && !row.eventKey) store.transaction(() => bindSnapshot(store, { ...row, eventKey: key }))
      continue
    }
    const owner = key.split(':')[0]!
    if (!owner) continue
    const keys = pending.get(owner) ?? new Set<string>()
    keys.add(key)
    pending.set(owner, keys)
  }
  for (const [entityId, keys] of pending) {
    const pendingInput = recoveryInput(store, entityId, keys)
    if (!pendingInput) continue
    const { input, marker, digest } = pendingInput
    const counts = new Map<string, number>()
    const candidates = clusterEvents(input).map((cluster) => {
      const possible = new Set([cluster.key])
      if (!cluster.manual) {
        for (const item of cluster.items) {
          for (const key of legacyKeys(entityId, item)) possible.add(key)
        }
      }
      const found = [...possible].filter((key) => keys.has(key))
      for (const key of found) counts.set(key, (counts.get(key) ?? 0) + 1)
      return { cluster, found }
    })
    let restored = 0
    store.transaction(() => {
      for (const { cluster, found } of candidates) {
        const [key] = found
        if (!key || found.length !== 1 || counts.get(key) !== 1) continue
        if (store.manualEvents.byKey(cluster.key)) continue
        bindEvent(store, entityId, { ...cluster, key })
        restored++
      }
      if (!restored) store.settings.set(marker, digest)
    })
  }
}
