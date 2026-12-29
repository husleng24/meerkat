import { useEffect, useMemo, useRef, useState } from 'react'
import type { DecisionNotePayload } from './ipc-types'
import type { ParsedBrief } from './parseBrief'
import { cardItemIds, type ReportIds } from '../../../app/brief-cards'

type Action = 'save' | 'remove'

interface Draft {
  card: string
  note: string
  error?: { action: Action; message: string }
}

export interface DecisionEditor {
  decision?: DecisionNotePayload
  draft?: Draft
  resume: boolean
  busy: boolean
  pending?: Action
  open: () => void
  edit: (note: string) => void
  cancel: () => void
  save: () => Promise<void>
  remove: () => Promise<void>
}

/** One editor per item in a brief. A second citation can take over the same draft. */
export function useDecisions(
  brief: ParsedBrief | null,
  urlToIds: ReportIds,
  topicId: string,
  date: string
) {
  const cardsByItem = useMemo(() => {
    const cards = new Map<string, Set<string>>()
    for (const section of brief?.sections ?? []) {
      for (const item of section.items) {
        for (const id of cardItemIds(item, urlToIds)) {
          if (!cards.has(id)) cards.set(id, new Set())
          cards.get(id)!.add(item.key)
        }
      }
    }
    return cards
  }, [brief, urlToIds])

  const [saved, setSaved] = useState(() => new Map<string, DecisionNotePayload | undefined>())
  const [edits, setEdits] = useState(() => ({
    drafts: new Map<string, Draft>(),
    writing: new Map<string, { draft: Draft; action: Action }>()
  }))
  const latest = useRef(edits)

  // Event handlers must see pending writes even before React renders the next snapshot.
  function publish(change: Partial<typeof edits>) {
    latest.current = { ...latest.current, ...change }
    setEdits(latest.current)
  }

  useEffect(() => {
    const api = window.meerkat?.decisions
    setSaved(new Map())
    if (!api || !cardsByItem.size) return
    let cancelled = false
    const load = async () => {
      const ids = [...cardsByItem.keys()]
      for (let i = 0; i < ids.length; i += 500) {
        const rows = await api.list(ids.slice(i, i + 500))
        if (cancelled) return
        // Saves and deletions completed during the read take precedence over its rows.
        const initial = rows.map(row => [row.itemId, row] as const)
        setSaved(writes => new Map([...initial, ...writes]))
      }
    }
    void load().catch(() => undefined)
    return () => { cancelled = true }
  }, [cardsByItem])

  return (itemId: string, card: string): DecisionEditor => {
    const key = JSON.stringify([topicId, date, itemId])
    const decision = saved.get(itemId)
    const draft = edits.drafts.get(key)
    // Recomposition may move the item to a different card.
    const cards = cardsByItem.get(itemId)
    const owner = draft && cards?.has(draft.card) ? draft.card : cards?.values().next().value
    const active = owner === card ? draft : undefined
    const write = edits.writing.get(itemId)

    function edit(note?: string, error?: Draft['error']) {
      const drafts = new Map(latest.current.drafts)
      if (note === undefined) drafts.delete(key)
      else drafts.set(key, { card, note, error })
      publish({ drafts })
    }

    async function commit(action: Action) {
      // Writes affect the persisted item across editions. Drafts are edition-local.
      const isCurrent = () => latest.current.drafts.get(key) === active
      if (!active || !isCurrent() || latest.current.writing.has(itemId)) return
      const fail = (message: string) => {
        if (isCurrent()) edit(active.note, { action, message })
      }
      const api = window.meerkat?.decisions
      if (!api) return fail('预览模式下不可用')
      const note = active.note.trim()
      if (action === 'save' && !note) return fail('写一句你的判断')
      const failure = action === 'save' ? '保存失败' : '删除失败'
      publish({ writing: new Map(latest.current.writing).set(itemId, { draft: active, action }) })
      try {
        const result = action === 'save'
          ? await api.save({ itemId, note })
          : { ...await api.remove(itemId), decision: undefined }
        if (!result.ok || (action === 'save' && !result.decision)) {
          fail(result.error ?? failure)
          return
        }
        setSaved(previous => new Map(previous).set(itemId, result.decision))
        if (isCurrent()) edit()
      } catch {
        fail(failure)
      } finally {
        const writing = new Map(latest.current.writing)
        writing.delete(itemId)
        publish({ writing })
      }
    }

    return {
      decision,
      draft: active,
      resume: !!draft && !active,
      busy: !!write,
      pending: write && write.draft === active ? write.action : undefined,
      open: () => edit(draft?.note ?? decision?.note ?? ''),
      edit,
      cancel: () => edit(),
      save: () => commit('save'),
      remove: () => commit('remove')
    }
  }
}
