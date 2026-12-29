import { useEffect, useState } from 'react'
import type { WatchCoverage, WatchTarget } from './ipc-types'

/** The card and its comments share one choice. Only opened item cards request coverage. */
export function useWatchCoverage(target: WatchTarget | undefined, mode: 'immediate' | 'lazy' = 'immediate') {
  const [scope, setScope] = useState<WatchCoverage | null>()
  const [requestCount, setRequestCount] = useState(0)
  const topicId = target?.topicId
  const key = target && 'key' in target ? target.key : undefined
  const entityId = target && 'entityId' in target ? target.entityId : undefined
  const itemId = target && 'itemId' in target ? target.itemId : undefined
  useEffect(() => {
    if ((mode === 'lazy' && !requestCount) || !topicId) return
    setScope(undefined)
    const request = itemId ? { topicId, itemId } : key ? { topicId, key, entityId } : undefined
    if (!request) return
    let cancelled = false
    const load = async () => {
      const result = await window.meerkat?.stories?.coverage(request)
      if (!cancelled) setScope(result ?? null)
    }
    void load().catch(() => { if (!cancelled) setScope(null) })
    return () => { cancelled = true }
  }, [mode, topicId, key, entityId, itemId, requestCount])

  return {
    scope,
    selected: scope?.topics.find((t) => t.id === scope.topicId),
    show: (preview: WatchCoverage) => setScope(preview),
    change: (id: string) => scope && setScope({ ...scope, topicId: id }),
    reload: () => setRequestCount((count) => count + 1),
    clear: () => { setRequestCount(0); setScope(undefined) }
  }
}
