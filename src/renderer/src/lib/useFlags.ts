import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ParsedBrief } from './parseBrief'
import type { BriefTracePayload, ItemFlagState } from './ipc-types'
import { resolveItemIds, type ReportIds } from '../../../app/brief-cards'

export type { ItemFlagState }

const EMPTY: ItemFlagState = { isRead: false, isSaved: false, isHidden: false }

export interface FlagsApi {
  idOf: (key: string) => string | undefined
  of: (itemId: string | undefined) => ItemFlagState
  toggle: (itemId: string | undefined, field: keyof ItemFlagState) => void
  markRead: (itemId: string | undefined) => void
  error?: string
  counts: { total: number; read: number; saved: number; hidden: number }
}

interface Entry {
  /** 未读到真实值时保持未知，空标记只用于临时显示。 */
  saved?: ItemFlagState
  edits: Partial<ItemFlagState>
  loading?: boolean
  writing?: boolean
}

function changes(saved: ItemFlagState, edits: Partial<ItemFlagState>) {
  const patch: Partial<ItemFlagState> = {}
  for (const key of Object.keys(edits) as (keyof ItemFlagState)[]) {
    if (edits[key] !== saved[key]) patch[key] = edits[key]
  }
  return patch
}

export function useFlags(
  brief: ParsedBrief | null,
  urlToIds: ReportIds,
  trace?: BriefTracePayload,
  onReadChange?: () => void
): FlagsApi {
  const [state, setState] = useState<Record<string, { flags: ItemFlagState; failed: boolean }>>({})
  const entries = useRef(new Map<string, Entry>())
  const idByKey = useMemo(() => resolveItemIds(brief, urlToIds, trace), [brief, urlToIds, trace])
  const idOf = useCallback((key: string) => idByKey.get(key), [idByKey])

  const publish = (ids: string[], failed = false) => {
    const batch: typeof state = {}
    for (const id of ids) {
      const entry = entries.current.get(id)!
      batch[id] = { flags: { ...(entry.saved ?? EMPTY), ...entry.edits }, failed }
    }
    setState((prev) => ({ ...prev, ...batch }))
  }

  /** 每个条目同时只写一次。等待期间只保留每个字段最后一次选择。 */
  const flush = async (id: string, entry: Entry) => {
    const api = window.meerkat?.flags
    if (!api || !entry.saved || entry.writing) return
    entry.writing = true
    const before = entry.saved.isRead
    let ok = true
    for (;;) {
      const target = entry.edits
      const patch = changes(entry.saved, target)
      if (Object.keys(patch).length === 0) {
        ok = true
        break
      }
      const result = await api.set(id, patch).catch(() => ({ ok: false }))
      ok = result.ok
      if (ok) entry.saved = { ...entry.saved, ...patch }
      if (entry.edits === target) break
    }
    entry.writing = false
    entry.edits = {}
    if (!ok) publish([id], true)
    if (entry.saved.isRead !== before) onReadChange?.()
  }

  // 读取失败保留本地编辑。重进简报或再次点击时，仅重读尚未取得真实值的条目。
  const load = async (ids: string[]) => {
    const api = window.meerkat?.flags
    if (!api) return
    const pending: string[] = []
    for (const id of ids) {
      const entry = entries.current.get(id) ?? { edits: {} }
      if (entry.saved || entry.loading) continue
      entry.loading = true
      entries.current.set(id, entry)
      pending.push(id)
    }
    if (!pending.length) return
    const result = await api.get(pending).catch(() => undefined)
    for (const id of pending) {
      const entry = entries.current.get(id)!
      entry.loading = false
      if (!result) continue
      entry.saved = result[id] ?? EMPTY
      if (Object.keys(entry.edits).length) void flush(id, entry)
    }
    publish(pending, !result)
  }

  useEffect(() => {
    void load([...new Set(idByKey.values())])
  }, [idByKey])

  const change = (id: string | undefined, field: keyof ItemFlagState, value?: boolean) => {
    if (!id) return
    const entry = entries.current.get(id)
    if (!entry) return
    const cur = entry.edits[field] ?? entry.saved?.[field] ?? false
    if (cur === value && entry.saved) return
    entry.edits = { ...entry.edits, [field]: value ?? !cur }
    publish([id], !entry.saved && !entry.loading)
    if (entry.saved) void flush(id, entry)
    else void load([id])
  }

  const counts = useMemo(() => {
    const totals = { total: idByKey.size, read: 0, saved: 0, hidden: 0 }
    for (const id of idByKey.values()) {
      const flags = state[id]?.flags ?? EMPTY
      if (flags.isRead) totals.read += 1
      if (flags.isSaved) totals.saved += 1
      if (flags.isHidden) totals.hidden += 1
    }
    return totals
  }, [idByKey, state])

  return {
    idOf,
    of: (id) => id ? state[id]?.flags ?? EMPTY : EMPTY,
    toggle: (id, field) => change(id, field),
    markRead: (id) => change(id, 'isRead', true),
    error: [...idByKey.values()].some((id) => state[id]?.failed) ? '未能同步条目标记，请重试。' : '',
    counts
  }
}
