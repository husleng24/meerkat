import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { log } from '../src/main/log'
import { logFileName, rotatedFileName } from '../src/main/log-files'

let userData: string
vi.mock('electron', () => ({ app: { getPath: () => userData } }))

it('同一进程连续写入 14 天，只保留含当天在内七天的日志和轮转文件', () => {
  userData = mkdtempSync(join(tmpdir(), 'meerkat-retention-'))
  onTestFinished(() => {
    vi.useRealTimers()
    rmSync(userData, { recursive: true, force: true })
  })
  vi.useFakeTimers({ toFake: ['Date'] })
  const dir = join(userData, 'logs')
  const names: string[] = []
  for (let day = 1; day <= 14; day++) {
    const now = new Date(2026, 11, day, 8, 30)
    vi.setSystemTime(now)
    log('info', '每日采集')
    if (day === 1) writeFileSync(join(dir, 'notes.txt'), '保留此文件')
    writeFileSync(join(dir, rotatedFileName(now)), '当日轮转')
    names.push(logFileName(now), rotatedFileName(now))
    expect(readdirSync(dir).sort()).toEqual([...names.slice(-14), 'notes.txt'].sort())
  }
})
