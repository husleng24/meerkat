import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { MeerkatBridge, TopicPayload } from './ipc-types'

export const TopicNames = createContext<ReadonlyArray<Pick<TopicPayload, 'id' | 'name'>>>([])

/** Use the current name after a rename, retaining the identity of a removed topic. */
export function TopicName({ id, fallback }: { id: string; fallback?: string }) {
  return useContext(TopicNames).find(topic => topic.id === id)?.name ?? fallback ?? id
}

export type CreateTopicResult = { ok: true; id: string; sourceCount?: number } | { ok: false; error: string }
type CreateTopicInput = Parameters<NonNullable<MeerkatBridge['topics']>['create']>[0]

export interface TopicsState {
  topics: TopicPayload[]
  /** 当前主题 id；主题列表为空时是空串 */
  activeId: string
  setActiveId: (id: string) => void
  create: (input: CreateTopicInput) => Promise<CreateTopicResult>
  reload: () => void
  /** 首次列表是否还在加载；首启门禁用它避免先闪一下今日页 */
  loading: boolean
  /** 浏览器预览里没有 IPC，界面据此隐藏主题切换器 */
  available: boolean
}

/** 当前主题记在 localStorage：重启后还停在同一个主题上 */
const STORAGE_KEY = 'meerkat.topic'

const previewTopic: TopicPayload = {
  id: 'ai', name: 'AI 综合', domainId: 'ai', enabled: true, hour: 8, minute: 30,
  sourceCount: 0, hasBrief: false, todayCount: 0, unreadCount: 0
}

export function useTopics(): TopicsState {
  const [topics, setTopics] = useState<TopicPayload[]>([])
  const [activeId, setActiveId] = useState<string>(() => {
    if (typeof localStorage === 'undefined') return ''
    return localStorage.getItem(STORAGE_KEY) ?? ''
  })
  const [loading, setLoading] = useState(true)
  const generation = useRef(0)

  const reload = useCallback(async () => {
    const request = ++generation.current
    const api = window.meerkat?.topics
    try {
      const list = api ? await api.list() : [previewTopic]
      if (request !== generation.current) return
      setTopics(list)
      // Only a fresh list can disprove a selection made after topic creation.
      setActiveId((id) => list.some((t) => t.id === id) ? id : (list[0]?.id ?? ''))
    } catch {
      // A failed refresh cannot invalidate a selection or its open editor.
    } finally {
      if (request === generation.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
    const off = window.meerkat?.onBriefUpdated?.(reload)
    return () => {
      generation.current++
      off?.()
    }
  }, [reload])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, activeId)
    } catch {
      // Storage can be unavailable in private browsing.
    }
  }, [activeId])

  const create = useCallback(async (input: CreateTopicInput): Promise<CreateTopicResult> => {
    const api = window.meerkat?.topics
    if (!api) return { ok: false, error: '主题接口不可用' }
    try {
      const res = await api.create(input)
      if (!res.ok) return { ok: false, error: res.error ?? '未能创建主题' }
      void reload()
      return { ok: true, id: res.id ?? input.id, sourceCount: res.sourceCount }
    } catch {
      return { ok: false, error: '无法创建主题，请稍后重试' }
    }
  }, [reload])

  return {
    topics,
    activeId,
    setActiveId,
    create,
    reload,
    loading,
    available: typeof window !== 'undefined' && window.meerkat?.topics !== undefined
  }
}
