import { useEffect, useState } from 'react'
import type { StoryNoticePayload } from '../lib/ipc-types'

type Notice = StoryNoticePayload & { unread: boolean }

/** The main process selects the channel. Focus changes and list reads cannot retract a notice. */
export function StoryNotice({ onOpen }: { onOpen: (id: string) => void }): React.JSX.Element | null {
  const [notices, setNotices] = useState(new Map<string, Notice>())
  useEffect(() => window.meerkat?.stories?.onNotice?.(batch => {
    setNotices(current => {
      const next = new Map(current)
      for (const item of batch) {
        // Completion times can tie, even for successive edits of the same article.
        const prior = next.get(item.storyId)
        if (!prior || item.batchId > prior.batchId) next.set(item.storyId, { ...item, unread: true })
      }
      return next
    })
  }), [])

  const updates = [...notices.values()].filter(item => item.unread).sort((a, b) => b.at - a.at)
  const latest = updates[0]
  if (!latest) return null

  function acknowledge(items: Notice[]) {
    setNotices(current => {
      const next = new Map(current)
      for (const item of items) {
        // Only acknowledge the snapshot the user actually saw.
        if (current.get(item.storyId) === item) next.set(item.storyId, { ...item, unread: false })
      }
      return next
    })
  }

  return (
    <div role="status" className="fixed bottom-6 right-24 z-40 flex max-w-[min(380px,65vw)] items-center rounded-xl border border-rule bg-white px-3 py-2 shadow-lg">
      <button
        aria-label="查看跟踪进展"
        className="min-w-0 text-left text-[12px] text-ink hover:text-accent"
        onClick={() => { acknowledge([latest]); onOpen(latest.storyId) }}
      >
        <span className="block text-[11px] font-semibold text-accent">{updates.length} 项跟踪有进展 · 查看 →</span>
        <span className="mt-0.5 block truncate">{latest.title}</span>
      </button>
      <button aria-label="关闭进展提示" title="关闭所有当前进展提示" className="ml-2 rounded-md px-2 py-1 text-ink-2 hover:bg-cream" onClick={() => acknowledge(updates)}>
        ×
      </button>
    </div>
  )
}
