import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LATEST_VERSION } from '../src/adapters/store-sqlite/schema'

const exit = vi.fn()
const message = vi.fn()
const handle = vi.fn()
let dir: string

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => dir,
    getVersion: () => 'test',
    setName: vi.fn(),
    setAppUserModelId: vi.fn(),
    setAsDefaultProtocolClient: vi.fn(),
    requestSingleInstanceLock: () => true,
    on: vi.fn(),
    whenReady: () => Promise.resolve(),
    exit
  },
  Menu: { setApplicationMenu: vi.fn() },
  dialog: { showMessageBoxSync: message },
  ipcMain: { handle }
}))

it('桌面遇到新版库时给出恢复路径、退出，且不启动 IPC 与排程', async () => {
  dir = mkdtempSync(join(tmpdir(), 'meerkat-startup-'))
  const file = join(dir, 'meerkat.db')
  const db = new Database(file)
  db.pragma(`user_version = ${LATEST_VERSION + 1}`)
  db.close()
  const before = readFileSync(file)
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await import('../src/main/index')
    expect(message).toHaveBeenCalledOnce()
    const { detail } = message.mock.calls[0][0]
    expect(detail).toContain(`v${LATEST_VERSION + 1}`)
    expect(detail).toContain(file)
    expect(detail).toContain('meerkat.db.backups')
    expect(handle).not.toHaveBeenCalled()
    expect(exit).toHaveBeenCalledWith(1)
    expect(readFileSync(file)).toEqual(before)
  } finally {
    error.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})
