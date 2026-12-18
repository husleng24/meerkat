/** Commit changes and comments before publishing any notifications. */
import { BrowserWindow, Notification } from 'electron'
import type { Store } from '../core/ports/store'
import type { StoryReminder as Reminder } from '../app/story-reminder'
import { refreshStories, StoryRefreshFailure, type StoryBatch, type StoryRefresh } from '../app/story-tracking'
import { log } from './log'

function broadcast(...[channel, ...args]: ['stories:updated' | 'stories:review'] | ['chat:updated', string]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send(channel, ...args)
    } catch (e) {
      log('warn', `刷新跟踪窗口失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

export function broadcastStoriesUpdated(): void {
  broadcast('stories:updated')
}

function notify({ storyId, title, body, review }: Reminder): void {
  try {
    const n = new Notification({ title, body })
    n.on('click', () => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return
      win.show()
      win.focus()
      if (review) broadcast('stories:review')
      else win.webContents.send('stories:open', storyId)
    })
    n.show()
  } catch (e) {
    log('warn', `系统通知失败：${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Choose one channel for the committed batch, independently of list refreshes. */
function deliver(reminders: Reminder[]): void {
  if (!reminders.length) return
  const system = Notification.isSupported()
  try {
    const win = BrowserWindow.getFocusedWindow()
      ?? (!system && BrowserWindow.getAllWindows().find(w => !w.isDestroyed()))
    if (win) {
      const notices = reminders.flatMap(({ notice }) => notice ? [notice] : [])
      if (notices.length) win.webContents.send('stories:notice', notices)
      return
    }
  } catch (e) {
    log('warn', `站内提醒投递失败：${e instanceof Error ? e.message : String(e)}`)
  }
  if (!system) {
    log('warn', '跟踪进展已保存，当前没有可用的提醒渠道')
    return
  }
  for (const reminder of reminders) notify(reminder)
}

export interface StoryRunSummary {
  storyId: string
  title: string
  added: number
  missCount: number
  prompted: boolean
}

function publish(results: StoryRefresh[]) {
  if (results.length) broadcastStoriesUpdated()
  const reminders = results.flatMap(({ reminder }) => reminder ? [reminder] : [])
  const threads = new Set(reminders.flatMap((r) => r.threadId ? [r.threadId] : []))
  for (const threadId of threads) broadcast('chat:updated', threadId)
  if (reminders.some((r) => r.review)) broadcast('stories:review')
  deliver(reminders)
}

export function runStoriesAfterCollect(store: Store, batch: StoryBatch): StoryRunSummary[] {
  let results: StoryRefresh[]
  try {
    results = refreshStories(store, batch)
  } catch (error) {
    if (error instanceof StoryRefreshFailure) publish(error.committed)
    throw error
  }
  publish(results)
  return results.map(({ story, added, missCount, reminder }) => ({
    storyId: story.id, title: story.title, added: added.length, missCount, prompted: !!reminder?.review
  }))
}
