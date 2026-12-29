import { useRef, useState } from 'react'

interface Feedback {
  topicId: string
  revision: string
  at: number
  text: string
  error: boolean
}

export interface TopicRefresh {
  start: () => void
  state: 'idle' | 'running' | 'blocked'
}

/** The global run lock prevents overlap. Only the initiating topic owns feedback. */
export function useTopicRefresh(topicId: string, revision: string, latestStart = 0) {
  const [running, setRunning] = useState<string>()
  const [result, setResult] = useState<Feedback>()
  const pending = useRef(false)

  async function start() {
    const runNow = window.meerkat?.runNow
    if (!runNow || !topicId || pending.current) return
    pending.current = true
    setRunning(topicId)
    setResult(undefined)
    const report = (text: string, error: boolean) => setResult({ topicId, revision, at: Date.now(), text, error })
    try {
      const run = await runNow(topicId)
      if (!run.ok) {
        if (run.error !== '已取消') report(run.error ?? '更新失败', true)
      } else if (run.keptExisting) {
        const text = run.retainedReason ?? run.notice
        if (text) report(text, false)
      }
    } catch (error) {
      report(error instanceof Error ? error.message : '更新失败', true)
    } finally {
      pending.current = false
      setRunning(undefined)
    }
  }

  const refresh: TopicRefresh = { start, state: !running ? 'idle' : running === topicId ? 'running' : 'blocked' }
  const current = result?.topicId === topicId && result.revision === revision && result.at >= latestStart
  return { refresh, feedback: current ? result : undefined }
}
