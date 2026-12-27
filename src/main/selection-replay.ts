import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Store } from '../core/ports/store'
import { createSelectionReplay, pageMaterials, type SelectionReplay } from '../app/selection-replay'
import { pageHistory } from '../app/selection-history'

const topicId = z.string().min(1).max(40)
const start = z.strictObject({ topicId, maxItems: z.number().int().min(10).max(200) })
const handle = z.strictObject({ topicId, id: z.uuid() })
const search = handle.extend({ query: z.string().max(120).optional(), offset: z.number().int().nonnegative() })
const materials = search.extend({
  filter: z.enum(['all', 'added', 'removed', 'kept', 'merged', 'previous', 'excluded', 'limited']).optional()
})
const history = search.extend({ itemId: z.string().min(1).max(256).optional() })

/** One snapshot per requesting window. A stale close cannot discard its successor. */
export function replaySessions(getStore: () => Store) {
  const sessions = new WeakMap<object, SelectionReplay>()
  function current(owner: object, ref: z.infer<typeof handle>) {
    const data = sessions.get(owner)
    return data?.summary.id === ref.id && data.summary.topicId === ref.topicId ? data : undefined
  }
  return {
    open(owner: object, raw: unknown) {
      const parsed = start.safeParse(raw)
      if (!parsed.success) return null
      sessions.delete(owner)
      try {
        const { topicId, maxItems } = parsed.data
        const data = createSelectionReplay(getStore(), topicId, Date.now(), maxItems, randomUUID())
        sessions.set(owner, data)
        return data.summary
      } catch {
        // Do not pass database errors, private paths or malformed archive contents to IPC.
        return null
      }
    },
    materials(owner: object, raw: unknown) {
      const parsed = materials.safeParse(raw)
      if (!parsed.success) return null
      const data = current(owner, parsed.data)
      return data ? pageMaterials(data.materials, parsed.data) : null
    },
    history(owner: object, raw: unknown) {
      const parsed = history.safeParse(raw)
      if (!parsed.success) return null
      const data = current(owner, parsed.data)
      return data ? pageHistory(data.history, parsed.data) : null
    },
    close(owner: object, raw: unknown) {
      const parsed = handle.safeParse(raw)
      if (parsed.success && current(owner, parsed.data)) sessions.delete(owner)
    }
  }
}
