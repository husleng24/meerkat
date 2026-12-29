/** Commit changes and comments before publishing any notifications. */
import { BrowserWindow, Notification } from 'electron'
import type { CheckDelivery } from '../core/domain/check-history'
import type { Store } from '../core/ports/store'
import type { StoryReminder as Reminder } from '../app/story-reminder'
import { refreshStories, StoryRefreshFailure, type StoryBatch, type StoryRefresh } from '../app/story-tracking'
import { log } from './log'
import { broadcast } from './broadcast'

function notify({ storyId, title, body, review }: Reminder, failed: () => void): CheckDelivery {
  try {
    const n = new Notification({ title, body })
    n.on('failed', failed)
    n.on('click', () => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return
      win.show()
      win.focus()
      if (review) broadcast('stories:review')
      else win.webContents.send('stories:open', storyId)
    })
    n.show()
    return 'system'
  } catch {
    log('warn', '系统通知请求失败')
    return 'failed'
  }
}

/** Choose one channel for the committed batch, independently of list refreshes. */
function deliver(reminders: Reminder[], report: (item: Reminder, result: CheckDelivery) => void): void {
  if (!reminders.length) return
  let system = false
  try { system = Notification.isSupported() }
  catch { log('warn', '无法检查系统通知是否可用') }
  try {
    const win = BrowserWindow.getFocusedWindow()
      ?? (!system && BrowserWindow.getAllWindows().find(w => !w.isDestroyed()))
    if (win) {
      const notices = reminders.flatMap(({ notice }) => notice ? [notice] : [])
      if (notices.length) win.webContents.send('stories:notice', notices)
      for (const item of reminders) report(item, 'inApp')
      return
    }
  } catch {
    log('warn', '站内提醒投递失败')
  }
  if (!system) {
    log('warn', '跟踪进展已保存，当前没有可用的提醒渠道')
  }
  for (const item of reminders) {
    const result = system ? notify(item, () => report(item, 'failed')) : 'failed'
    report(item, result)
  }
}

export interface StoryRunSummary {
  storyId: string
  title: string
  added: number
  missCount: number
  prompted: boolean
}

function publish(store: Store, results: StoryRefresh[]) {
  broadcast('stories:updated')
  const reminders = results.flatMap(({ reminder }) => reminder ? [reminder] : [])
  const threads = new Set(reminders.flatMap((r) => r.threadId ? [r.threadId] : []))
  for (const threadId of threads) broadcast('chat:updated', threadId)
  if (reminders.some((r) => r.review)) broadcast('stories:review')
  const products = new Set(results.filter(r => r.story.productId).map(r => r.story.id))
  deliver(reminders, ({ storyId, notice }, result) => {
    if (!notice || !products.has(storyId)) return
    // Never retry an external side effect if recording its request failed.
    try {
      const changed = store.checks.reportDelivery(storyId, notice.batchId, result)
      if (changed && result === 'failed') broadcast('stories:updated')
    } catch { log('warn', '提醒已生成，投递请求状态未能保存') }
  })
}

export function runStoriesAfterCollect(store: Store, batch: StoryBatch): StoryRunSummary[] {
  let results: StoryRefresh[]
  try {
    results = refreshStories(store, batch)
  } catch (error) {
    if (error instanceof StoryRefreshFailure) publish(store, error.committed)
    else if (batch.releaseScanCommitted) broadcast('stories:updated')
    throw error
  }
  if (results.length || batch.releaseScanCommitted) publish(store, results)
  return results.map(({ story, added, missCount, reminder }) => ({
    storyId: story.id, title: story.title, added: added.length, missCount, prompted: !!reminder?.review
  }))
}
