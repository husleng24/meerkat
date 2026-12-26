import Database from 'better-sqlite3'
import {
  closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const KEEP = 3
const snapshotName = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-v\d+-[0-9a-f-]{36}\.db$/

export class SnapshotError extends Error {}

function verify(file: string, version: number): void {
  const db = new Database(file, { readonly: true })
  try {
    if (db.pragma('user_version', { simple: true }) !== version ||
        db.pragma('integrity_check(1)', { simple: true }) !== 'ok' ||
        db.prepare('SELECT 1 FROM pragma_foreign_key_check LIMIT 1').get()) {
      throw new SnapshotError('副本完整性校验失败，请保留原数据库。')
    }
  } finally {
    db.close()
  }
}

function writeSnapshot(file: string, partial: string, version: number): void {
  const fd = openSync(partial, 'wx', 0o600)
  try {
    const reader = new Database(file, { readonly: true })
    try {
      reader.prepare('VACUUM INTO ?').run(partial)
    } finally {
      reader.close()
    }
    fsyncSync(fd)
    verify(partial, version)
  } finally {
    closeSync(fd)
  }
}

/**
 * The caller holds an IMMEDIATE transaction before its first change. A second,
 * read-only connection sees every committed WAL frame, with no gap for writers
 * between the snapshot and the migration. VACUUM INTO streams to one file.
 */
export function saveBeforeUpgrade(file: string, version: number): string {
  const dir = file + '.backups'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw new SnapshotError('备份位置必须是本地目录，不能是符号链接。')
  const stamp = new Date().toISOString().replaceAll(':', '-')
  const name = `${stamp}-v${version}-${randomUUID()}.db`
  const partial = join(dir, '.upgrade.partial')
  // A process interrupted during a previous copy may have left an incomplete file.
  rmSync(partial, { force: true })
  try {
    writeSnapshot(file, partial, version)
    // Never prune unrelated files, or the new copy after a clock adjustment.
    const previous = readdirSync(dir).filter(entry => snapshotName.test(entry)).sort().reverse()
    for (const obsolete of previous.slice(KEEP - 1)) rmSync(join(dir, obsolete))
    renameSync(partial, join(dir, name))
    return name
  } finally {
    rmSync(partial, { force: true })
  }
}
