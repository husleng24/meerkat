import { useState } from 'react'
import { useStories } from '../lib/useStories'
import { TopicName } from '../lib/useTopics'

const labels = { active: '● 跟踪中', paused: '已暂停', archived: '已停止跟踪' }

/** A timeline is historical, but its subscription controls always reflect the current story. */
export function TimelineTracking({ storyId }: { storyId: string }): React.JSX.Element | null {
  const { stories } = useStories()
  const [failed, setFailed] = useState(false)
  const story = stories.find((s) => s.id === storyId)
  if (!story) return null
  const { status, topicId } = story

  async function stop() {
    try {
      const result = await window.meerkat?.stories?.setStatus({ id: storyId, status: 'archived' })
      setFailed(!result)
    } catch {
      setFailed(true)
    }
  }

  return (
    <>
      <span className="max-w-36 truncate text-ink-2"><TopicName id={topicId} /></span>
      <span className={status === 'active' ? 'font-medium text-accent' : 'text-ink-3'}>{labels[status]}</span>
      {status !== 'archived' && (
        <button onClick={() => void stop()} className="ml-auto text-ink-3 hover:text-alert hover:underline">停止跟踪</button>
      )}
      {failed && status !== 'archived' && <span role="alert" className="text-alert">停止失败，请重试</span>}
    </>
  )
}
