import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import sampleSources from '../assets/sources-sample.json'
import { summarizeHealth, sortByHealth } from '../../../app/source-health'
import type { Source } from '../../../core/domain/types'
import type { SourceRemovalResult } from './ipc-types'
import { isBrowserPreview } from './browserPreview'

export interface SourcesState {
  sources: Source[]
  origin: 'ipc' | 'sample'
  loadError: string
  probing: Set<string>
  progress: { done: number; total: number } | null
  toggle: (id: string, enabled: boolean) => Promise<void>
  testOne: (id: string) => Promise<void>
  testAll: () => Promise<void>
  add: (input: { name: string; url?: string; kind: string; tier: number; bucketHint: string }) => Promise<{
    ok: boolean
    id?: string
    error?: string
  }>
  remove: (id: string) => Promise<SourceRemovalResult>
  update: (input: {
    id: string
    name: string
    url?: string
    tier: number
    bucketHint: string
  }) => Promise<{ ok: boolean; error?: string }>
  reload: () => Promise<void>
}

const asSources = (raw: unknown[]): Source[] => raw as Source[]

/** 真实空列表、读取失败和浏览器样例是三种独立的状态。 */
export function useSources(): SourcesState {
  const preview = isBrowserPreview()
  const [sources, setSources] = useState<Source[]>(() => preview ? asSources(sampleSources) : [])
  const [loadError, setLoadError] = useState('')
  const request = useRef(0)
  const [probing, setProbing] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  const reload = useCallback(async () => {
    if (preview) return
    const id = ++request.current
    try {
      const list = await window.meerkat?.sources?.list()
      if (!Array.isArray(list)) throw new Error('事实源接口不可用')
      if (request.current !== id) return
      setSources(asSources(list))
      setLoadError('')
    } catch {
      if (request.current === id) setLoadError('事实源加载失败')
    }
  }, [preview])

  useEffect(() => {
    void reload()
    return () => {
      request.current++
    }
  }, [reload])

  // 订阅全量自检进度
  useEffect(() => {
    const api = window.meerkat?.sources
    if (!api?.onProgress) return
    return api.onProgress((p) => {
      setProbing((prev) => {
        const next = new Set(prev)
        next.delete(p.id)
        return next
      })
      setProgress({ done: p.done, total: p.total })
      setSources((prev) =>
        prev.map((s) =>
          s.id === p.id
            ? {
                ...s,
                failStreak: p.ok ? 0 : s.failStreak + 1,
                ...(p.ok ? { lastOkAt: Date.now(), avgItems: p.n, avgMs: p.ms, lastError: undefined } : { lastError: p.error })
              }
            : s
        )
      )
    })
  }, [])

  const toggle = useCallback(async (id: string, enabled: boolean) => {
    const api = window.meerkat?.sources
    if (api) {
      const result = await api.toggle(id, enabled)
      if (!result.ok) throw new Error(result.error ?? '更改源状态失败')
    }
    setSources((prev) => prev.map((s) => (s.id === id ? { ...s, enabled } : s)))
  }, [])

  const testOne = useCallback(async (id: string) => {
    const api = window.meerkat?.sources
    setProbing((prev) => new Set(prev).add(id))
    try {
      if (api) {
        const r = await api.test(id)
        setSources((prev) =>
          prev.map((s) =>
            s.id === id
              ? r.ok
                ? { ...s, failStreak: 0, lastOkAt: Date.now(), avgItems: r.n ?? s.avgItems, avgMs: r.ms ?? s.avgMs }
                : { ...s, failStreak: s.failStreak + 1, lastError: r.error }
              : s
          )
        )
      } else {
        await new Promise((r) => setTimeout(r, 600))
      }
    } finally {
      setProbing((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }, [])

  const testAll = useCallback(async () => {
    const api = window.meerkat?.sources
    if (!api) return
    setProgress({ done: 0, total: sources.length })
    try {
      await api.testAll()
      await reload()
    } finally {
      setProgress(null)
    }
  }, [reload, sources.length])

  const add = useCallback(
    async (input: { name: string; url?: string; kind: string; tier: number; bucketHint: string }) => {
      const api = window.meerkat?.sources
      if (!api) return { ok: false, error: '预览模式下不可用' }
      const r = await api.add(input)
      if (r.ok) await reload()
      return { ok: r.ok, ...(r.id !== undefined ? { id: r.id } : {}), ...(r.error !== undefined ? { error: r.error } : {}) }
    },
    [reload]
  )

  const remove = useCallback(
    async (id: string): Promise<SourceRemovalResult> => {
      const api = window.meerkat?.sources
      if (!api) return { ok: false, error: '预览模式下不可用' }
      const r = await api.remove(id)
      if (r.ok) await reload()
      return r
    },
    [reload]
  )

  const update = useCallback(
    async (input: { id: string; name: string; url?: string; tier: number; bucketHint: string }) => {
      const api = window.meerkat?.sources
      if (!api) return { ok: false, error: '预览模式下不可用' }
      const r = await api.update(input)
      if (r.ok) await reload()
      return { ok: r.ok, ...(r.error !== undefined ? { error: r.error } : {}) }
    },
    [reload]
  )

  return { sources, origin: preview ? 'sample' : 'ipc', loadError, probing, progress, toggle, testOne, testAll, add, remove, update, reload }
}

/** 供界面直接用：排序 + 汇总 */
export function useSortedSources(sources: Source[]): { sorted: Source[]; summary: ReturnType<typeof summarizeHealth> } {
  return useMemo(() => ({ sorted: sortByHealth(sources), summary: summarizeHealth(sources) }), [sources])
}
