import { BrowserWindow } from 'electron'
import { log } from './log'

type WindowEvent =
  | ['sources:updated' | 'brief:updated' | 'stories:updated' | 'stories:review']
  | ['chat:updated', threadId: string]

/** A window closing during delivery must not turn a committed write into a failed operation. */
export function broadcast(...[channel, ...args]: WindowEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send(channel, ...args)
    } catch (e) {
      log('warn', `刷新窗口失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
