import Database from 'better-sqlite3'
import type { Database as DB } from 'better-sqlite3'
import { MIGRATIONS } from './schema'
import { reportVersionKey } from '../../core/pipeline/change'
import { inspect } from '../../core/domain/story-claim'
import { comparisonKey, factIndex } from '../../core/domain/story'
import type { StoryUpdate } from '../../core/domain/types'

export type { DB }

/**
 * 打开数据库并跑迁移。
 * - WAL：读写并发更好，崩溃后能从日志恢复
 * - foreign_keys：必须显式开，SQLite 默认关闭
 *
 * readOnly 供 CLI/诊断使用：不跑迁移、不写 pragma，文件不存在时也不会创建。
 */
export interface OpenDatabaseOptions {
  readOnly?: boolean
}

export function openDatabase(file: string, opts: OpenDatabaseOptions = {}): DB {
  if (opts.readOnly) {
    return new Database(file, { readonly: true })
  }
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('synchronous = NORMAL')
  migrate(db)
  return db
}

/** 幂等迁移：只跑 user_version 之后的版本 */
export function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number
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
  if (pending.length === 0) return

  for (const m of pending) {
    const apply = db.transaction(() => {
      db.exec(m.up)
      db.pragma(`user_version = ${m.version}`)
    })
    apply()
  }
}

export function schemaVersion(db: DB): number {
  return db.pragma('user_version', { simple: true }) as number
}
