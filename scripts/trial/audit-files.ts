import {
  constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createStore } from '../../src/adapters/store-sqlite/store'
import type { Store } from '../../src/core/ports/store'

export const exists = (file: string) => !!lstatSync(file, { throwIfNoEntry: false })

export function localDirectory(directory: string) {
  if (!directory?.trim() || !lstatSync(resolve(directory)).isDirectory()) throw new Error('请指定独立目录')
  const root = realpathSync(join(__dirname, '../..'))
  const home = realpathSync(directory)
  if ([resolve(directory), home].some(p => p === root || p.startsWith(root + sep))) {
    throw new Error('请使用仓库外的隔离目录')
  }
  return home
}

function regular(file: string) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('请使用独立文件副本')
  return stat
}
export function readText(file: string) {
  regular(file)
  return readFileSync(file, 'utf8')
}
export const load = (file: string): unknown => JSON.parse(readText(file))
export function save(file: string, data: unknown) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

// Even a read-only SQLite connection can create WAL sidecars. Only open a disposable copy.
export function withIsolatedStore<T>(home: string, read: (store: Store) => T) {
  const db = join(localDirectory(home), 'isolated.db')
  const before = regular(db)
  function checkSidecars() {
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (exists(db + suffix) && regular(db + suffix).size && suffix !== '-shm') throw new Error('请使用已关闭的副本')
    }
  }
  checkSidecars()
  const temp = mkdtempSync(join(tmpdir(), 'meerkat-copy-'))
  try {
    const copy = join(temp, 'copy.db')
    copyFileSync(db, copy, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    checkSidecars()
    const after = regular(db)
    if (after.ino !== before.ino || before.ctimeMs !== after.ctimeMs) throw new Error('副本已变化')
    const store = createStore(copy, { readOnly: true })
    try { return read(store) } finally { store.close() }
  } finally { rmSync(temp, { recursive: true, force: true }) }
}

// One writer per operation. A stale reservation fails closed after an unclean shutdown.
export function reserved<T>(folder: string, write: (temp: string) => T) {
  if (localDirectory(folder) !== folder) throw new Error('目录已变化')
  const temp = join(folder, '.saving')
  mkdirSync(temp, { mode: 0o700 })
  try { return write(temp) } finally { rmSync(temp, { recursive: true, force: true }) }
}
