import { createContext, useContext, useEffect, useReducer, useState, type ReactNode } from 'react'
import type { StoryPayload } from './ipc-types'

const labels = { active: '进行中', paused: '已暂停', archived: '已结束' }

function useStoryList() {
  const [stories, setStories] = useState<StoryPayload[]>([])
  const [tab, setTab] = useState<StoryPayload['status']>('active')
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [revision, retry] = useReducer((value: number) => value + 1, 0)
  const api = window.meerkat?.stories

  useEffect(() => api?.onUpdated?.(retry), [api])

  useEffect(() => {
    let cancelled = false
    const reload = async () => {
      try {
        const list = (await api?.list()) ?? []
        if (cancelled) return
        setStories(list)
        setFailed(false)
      } catch {
        if (!cancelled) setFailed(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void reload()
    return () => { cancelled = true }
  }, [api, revision])

  const counts = { active: 0, paused: 0, archived: 0 }
  for (const story of stories) counts[story.status]++
  const tabs = (Object.keys(labels) as StoryPayload['status'][]).map((id) => ({ id, label: labels[id], count: counts[id] }))
  // 仅旧版跟踪会询问用户是否继续。主动设置的提醒允许长期安静。
  const quiet = stories.filter((s) => s.status === 'active' && !s.watch && s.missCount >= 3).length
  return { stories, tab, setTab, tabs, loading, failed, retry, revision, active: counts.active, quiet }
}

const StoryContext = createContext<ReturnType<typeof useStoryList> | null>(null)

/** 同一窗口共用一次列表读取，卡片、导航和跟踪页按同一份快照显示。 */
export function StoryProvider({ children }: { children: ReactNode }): React.JSX.Element {
  return <StoryContext.Provider value={useStoryList()}>{children}</StoryContext.Provider>
}

export function useStories() {
  const value = useContext(StoryContext)
  if (!value) throw new Error('跟踪组件需要在 StoryProvider 内渲染')
  return value
}
