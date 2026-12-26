import Database from 'better-sqlite3'
import type { Database as DB } from 'better-sqlite3'
import { existsSync } from 'node:fs'
import { LATEST_VERSION, MIGRATIONS } from './schema'
import { saveBeforeUpgrade, SnapshotError } from './backup'
import { reportVersionKey } from '../../core/pipeline/change'
import { inspect } from '../../core/domain/story-claim'
import { comparisonKey, factIndex } from '../../core/domain/story'
import type { StoryUpdate } from '../../core/domain/types'

export type { DB }

/** Read-only diagnostics never create, migrate, or seed a database. */
export interface OpenDatabaseOptions {
  readOnly?: boolean
}

/** Messages are safe to display. Native error details can contain user data. */
export class DatabaseStartupError extends Error {}

export function databaseFailureReason(error: unknown): string {
  if (error instanceof DatabaseStartupError || error instanceof SnapshotError) return error.message
  const code = (error as NodeJS.ErrnoException | null)?.code
  switch (code) {
    case 'ENOSPC': case 'SQLITE_FULL': return '磁盘空间不足，请腾出空间后重试。'
    case 'SQLITE_BUSY': case 'SQLITE_LOCKED': return '数据库正在使用，请关闭其他访问此库的程序后重试。'
    case 'SQLITE_CORRUPT': case 'SQLITE_NOTADB': return '数据库无法读取，请保留原文件并检查可用副本。'
    case 'EEXIST': case 'ENOTDIR': return '备份目录被其他文件占用，请先移走同名文件。'
    case 'EACCES': case 'EPERM': case 'SQLITE_CANTOPEN': case 'SQLITE_READONLY':
      return '无法访问本地文件，请检查目录权限后重试。'
    default: return '请检查数据库文件、可用空间和目录权限。'
  }
}

function supportedVersion(db: DB): number {
  const version = schemaVersion(db)
  if (version > LATEST_VERSION || version < 0) {
    throw new DatabaseStartupError(
      `数据库结构为 v${version}，当前版本最高支持 v${LATEST_VERSION}。已拒绝写入，请安装支持该数据库的 Meerkat 版本。`
    )
  }
  return version
}

export function openDatabase(file: string, opts: OpenDatabaseOptions = {}): DB {
  if (opts.readOnly) return new Database(file, { readonly: true })
  // Never open an incompatible file for writing, even to change journal mode.
  if (existsSync(file)) {
    const probe = new Database(file, { readonly: true })
    try {
      supportedVersion(probe)
    } finally {
      probe.close()
    }
  }
  const db = new Database(file)
  try {
    db.pragma('foreign_keys = ON')
    migrate(db)
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/** One writer owns the snapshot and the entire upgrade. Failed batches roll back together. */
export function migrate(db: DB): void {
  if (supportedVersion(db) === LATEST_VERSION) return
  let backup: string | undefined
  try {
    db.transaction(() => {
      const current = supportedVersion(db)
      if (current === LATEST_VERSION) return
      if (!db.memory && (current > 0 || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get())) {
        try {
          backup = saveBeforeUpgrade(db.name, current)
        } catch (error) {
          throw new DatabaseStartupError(`备份失败，未执行升级。${databaseFailureReason(error)}`)
        }
      }
      migrateFrom(db, current)
    }).immediate()
  } catch (error) {
    if (error instanceof DatabaseStartupError) throw error
    const message = backup ? `数据库升级失败，升级前副本为 ${backup}。` : '数据库初始化失败。'
    throw new DatabaseStartupError(message + databaseFailureReason(error))
  }
}

function migrateFrom(db: DB, current: number): void {
  if (current < 27) db.function('report_version', { deterministic: true }, reportVersionKey)
  if (current < 32) {
    db.function('story_fact_index', (itemId: string, title: string, summary: string) =>
      JSON.stringify(factIndex(inspect({ itemId, title, summary }))))
  }
  if (current < 31) {
    db.function('story_update_index', (json: string) => {
      const { subject, evidence } = JSON.parse(json) as StoryUpdate
      return comparisonKey(subject ?? inspect(evidence) ?? {})
    })
  }
  const pending = MIGRATIONS.filter((m) => m.version > current).sort((a, b) => a.version - b.version)
  for (const m of pending) {
    db.exec(m.up)
    db.pragma(`user_version = ${m.version}`)
  }
}

export function schemaVersion(db: DB): number {
  try {
    return db.pragma('user_version', { simple: true }) as number
  } catch (error) {
    // A hot journal must be replayed before SQLite can report user_version.
    // Opening for recovery here could write to an incompatible database.
    if (error instanceof Database.SqliteError && error.code === 'SQLITE_READONLY_ROLLBACK') {
      throw new DatabaseStartupError('上次写入中断，存在待处理的回滚日志。无法核验数据库版本，已停止自动恢复。请保留原库和日志，按指引检查升级前副本。')
    }
    throw error
  }
}
