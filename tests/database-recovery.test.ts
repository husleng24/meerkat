import Database from 'better-sqlite3'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, statSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { LATEST_VERSION, MIGRATIONS } from '../src/adapters/store-sqlite/schema'
import { createStore } from '../src/adapters/store-sqlite/store'
import { migrate } from '../src/adapters/store-sqlite/db'

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-恢复-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'meerkat.db')
  const backups = file + '.backups'
  const copies = () => readdirSync(backups).filter(name => name.endsWith('.db')).sort().map(name => join(backups, name))
  return { file, backups, copies }
}

function legacy(file: string, version: number) {
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('wal_autocheckpoint = 0')
  for (const name of ['report_version', 'story_fact_index', 'story_update_index']) {
    db.function(name, { varargs: true }, () => { throw new Error('建空库时不应有历史数据') })
  }
  for (const step of MIGRATIONS.filter(m => m.version <= version)) db.exec(step.up)
  db.pragma(`user_version = ${version}`)
  db.pragma('wal_checkpoint(TRUNCATE)')
  // Leave every user-visible change in the WAL until the upgrade has finished.
  db.exec(`
    INSERT INTO topics(id,name,created_at,updated_at) VALUES ('dev','开发工具',1,1);
    INSERT INTO sources(id,name,kind,tier,bucket_hint,created_at,updated_at)
      VALUES ('s','官方记录','rss',1,'product',1,1);
    INSERT INTO topic_sources VALUES ('dev','s');
    INSERT INTO items(rowid,id,source_id,title,url,bucket,score,formula_version,fetched_at)
      VALUES (44,'item','s','命令行更新','https://example.org/1','product',1,1,1);
    INSERT INTO briefs(id,date,topic_id,markdown,model,created_at)
      VALUES ('brief','2026-12-21','dev','[更新](https://example.org/1)','aggregate',2);
    INSERT INTO brief_items VALUES ('dev','item',2);
    INSERT INTO item_flags(item_id,is_saved) VALUES ('item',1);
    INSERT INTO decision_notes(item_id,note,created_at,updated_at) VALUES ('item','等待后续',3,3);
    INSERT INTO stories(id,title,query,aliases_json,topic_id,item_id,created_at,updated_at)
      VALUES ('watch','工具更新','工具','[]','dev','item',4,4);
    INSERT INTO story_items(story_id,item_id,added_at) VALUES ('watch','item',4);
    INSERT INTO story_updates(story_id,batch_id,at,item_id,change_key,detail_json,pending)
      VALUES ('watch',5,5,'item','item','{"kind":"progress","reason":"上线","previous":"待发布",
        "evidence":{"itemId":"item","title":"命令行更新","url":"https://example.org/1","sourceName":"官方记录","summary":""}}',1);
  `)
  return db
}

function verifyRestart(file: string) {
  const store = createStore(file)
  try {
    expect(store.schemaVersion()).toBe(LATEST_VERSION)
    expect(store.topics.get('dev')?.name).toBe('开发工具')
    expect(store.topics.sourceIds('dev')).toEqual(['s'])
    expect(store.sources.get('s')?.name).toBe('官方记录')
    expect(store.items.search('命令行').map(i => i.id)).toEqual(['item'])
    expect(store.briefs.latest('dev')?.markdown).toBe('[更新](https://example.org/1)')
    expect(store.items.briefedIds(0, 'dev')).toEqual(new Set(['item']))
    expect(store.flags.get('item')?.isSaved).toBe(true)
    expect(store.decisions.get('item')?.note).toBe('等待后续')
    expect(store.stories.itemIds('watch')).toEqual(['item'])
    expect(store.stories.summaries()).toMatchObject([{ id: 'watch', status: 'active', pendingCount: 1 }])
    expect(store.stories.pendingPage('watch', 0)).toMatchObject([{ reason: '上线', evidence: { itemId: 'item' } }])
  } finally {
    store.close()
  }
}

it('新建、普通重启、只读检查不生成副本，未来版本拒写先于 WAL 切换和补种', () => {
  const { file, backups } = workspace()
  expect(() => createStore(file, { readOnly: true })).toThrow()
  expect(existsSync(file)).toBe(false)
  createStore(file).close()
  createStore(file).close()
  const future = new Database(file)
  future.pragma('journal_mode = DELETE')
  future.exec('DELETE FROM topics')
  future.pragma(`user_version = ${LATEST_VERSION + 1}`)
  future.close()
  const before = readFileSync(file)
  const read = createStore(file, { readOnly: true })
  try {
    expect(read.schemaVersion()).toBe(LATEST_VERSION + 1)
    expect(read.topics.list()).toEqual([])
    expect(() => read.settings.set('probe', 1)).toThrow()
  } finally {
    read.close()
  }
  expect(() => createStore(file).close()).toThrow(`v${LATEST_VERSION + 1}`)
  const raw = new Database(file)
  try {
    expect(() => migrate(raw)).toThrow(/当前版本/)
  } finally {
    raw.close()
  }
  expect(readFileSync(file)).toEqual(before)
  expect(existsSync(backups)).toBe(false)
})

it.each([34, 35])('v%i 用户数据与待看从 WAL 升级、重启、离线恢复', (version) => {
  const { file, backups, copies } = workspace()
  const old = legacy(file, version)
  try {
    expect(statSync(file + '-wal').size).toBeGreaterThan(0)
    verifyRestart(file)
  } finally {
    old.close()
  }
  if (version === LATEST_VERSION) {
    expect(existsSync(backups)).toBe(false)
    verifyRestart(file)
    return
  }
  const saved = copies()
  expect(saved).toHaveLength(1)
  const snapshot = new Database(saved[0], { readonly: true })
  try {
    expect(snapshot.pragma('user_version', { simple: true })).toBe(version)
    expect(snapshot.pragma('integrity_check', { simple: true })).toBe('ok')
    expect(snapshot.prepare('SELECT note FROM decision_notes').pluck().all()).toEqual(['等待后续'])
  } finally {
    snapshot.close()
  }
  verifyRestart(file)
  expect(copies()).toEqual(saved)

  // Move the closed database and its journal files aside before installing a copy.
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (existsSync(file + suffix)) renameSync(file + suffix, file + '.previous' + suffix)
  }
  copyFileSync(saved[0], file)
  verifyRestart(file)
  verifyRestart(file)
  expect(copies()).toHaveLength(2)
})

it('副本位置被占用时不执行迁移，腾出空间后可重试', () => {
  const { file, backups } = workspace()
  legacy(file, 34).close()
  writeFileSync(backups, '保留此文件')
  const before = readFileSync(file)
  expect(() => createStore(file).close()).toThrow(/备份.*未.*升级/)
  expect(readFileSync(backups, 'utf8')).toBe('保留此文件')
  expect(readFileSync(file)).toEqual(before)
  renameSync(backups, backups + '.previous')
  verifyRestart(file)
})

function interruptUpgrade(file: string) {
  const crash = spawnSync(process.execPath, ['--import', 'tsx', '-e', `
    const Database = require('better-sqlite3')
    const { migrate } = require('./src/adapters/store-sqlite/db.ts')
    const db = new Database(process.argv[1], {
      verbose(sql) { if (sql.includes('CREATE TABLE release_scans')) process.exit(76) }
    })
    db.pragma('cache_size = 1')
    migrate(db)
  `, file], { encoding: 'utf8', timeout: 10000 })
  expect(crash.status, crash.stderr).toBe(76)
}

it('子进程在多步迁移中退出，原库整体回滚且副本可用', () => {
  const { file, copies } = workspace()
  legacy(file, 34).close()
  interruptUpgrade(file)
  const db = new Database(file, { readonly: true })
  try {
    expect(db.pragma('user_version', { simple: true })).toBe(34)
    expect(db.prepare("SELECT name FROM pragma_table_info('stories') WHERE name='product_id'").get()).toBeUndefined()
  } finally {
    db.close()
  }
  expect(copies()).toHaveLength(1)
  verifyRestart(file)
  verifyRestart(file)
})

it('恢复副本后再次中断，回滚日志阻止读取版本时保留整组文件并说明恢复方法', () => {
  const { file, copies } = workspace()
  const old = legacy(file, 34)
  old.pragma('journal_mode = DELETE')
  old.close()
  interruptUpgrade(file)
  const journal = file + '-journal'
  const before = [readFileSync(file), readFileSync(journal)]
  expect(() => createStore(file).close()).toThrow(/回滚日志.*无法核验.*升级前副本/)
  expect(readFileSync(file).equals(before[0])).toBe(true)
  expect(readFileSync(journal).equals(before[1])).toBe(true)
  expect(copies()).toHaveLength(1)
  renameSync(file, file + '.previous')
  renameSync(journal, file + '.previous-journal')
  copyFileSync(copies()[0], file)
  verifyRestart(file)
})

it('迁移在执行中报错，不留下半张表，重试保留三份校验过的副本和其他文件', () => {
  const { file, backups, copies } = workspace()
  const old = legacy(file, 34)
  old.exec('CREATE TABLE release_scans(collision TEXT)')
  old.close()
  expect(() => createStore(file).close()).toThrow(/升级失败/)
  writeFileSync(join(backups, 'personal.txt'), '保留')
  for (let i = 0; i < 4; i++) expect(() => createStore(file).close()).toThrow(/升级失败/)
  expect(copies()).toHaveLength(3)
  expect(readdirSync(backups)).toHaveLength(4)
  const raw = new Database(file)
  try {
    expect(raw.pragma('user_version', { simple: true })).toBe(34)
    expect(raw.prepare("SELECT name FROM pragma_table_info('stories') WHERE name='product_id'").get()).toBeUndefined()
    raw.exec('DROP TABLE release_scans')
  } finally {
    raw.close()
  }
  verifyRestart(file)
  expect(copies()).toHaveLength(3)
})

it('校验发现悬空外键时删除临时文件并保留旧库', () => {
  const { file, backups } = workspace()
  const old = legacy(file, 34)
  old.pragma('foreign_keys = OFF')
  old.exec("INSERT INTO topic_sources VALUES ('dev','missing')")
  old.close()
  expect(() => createStore(file).close()).toThrow(/备份失败.*完整性校验/)
  expect(readdirSync(backups)).toEqual([])
  const read = createStore(file, { readOnly: true })
  try {
    expect(read.schemaVersion()).toBe(34)
    expect(read.decisions.get('item')?.note).toBe('等待后续')
  } finally {
    read.close()
  }
})
