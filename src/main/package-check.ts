import { statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const required = [
  'app.asar/out/main/index.js',
  'app.asar/out/preload/index.js',
  'app.asar/out/renderer/index.html',
  'resources/topic-presets.json',
  'resources/sources.json',
  'resources/prompts/compose.zh.md',
  'brand/icon-meerkat-head-32.png'
]

/** Use only the package's resources and native module, never the development installation. */
export function checkPackageResources(resources: string, expectedArch: string): void {
  if (process.arch !== expectedArch) throw new Error(`架构不符，预期 ${expectedArch}，实际 ${process.arch}`)
  for (const file of required) {
    const stat = statSync(join(resources, file), { throwIfNoEntry: false })
    if (!stat?.isFile() || stat.size === 0) throw new Error(`缺少必要文件或文件为空：${file}`)
  }

  const asar = join(resources, 'app.asar')
  const load = createRequire(join(asar, 'package.json'))
  const Database: typeof import('better-sqlite3') = load(join(asar, 'node_modules', 'better-sqlite3'))
  const db = new Database(':memory:')
  try {
    db.exec("CREATE VIRTUAL TABLE articles USING fts5(title, tokenize='trigram')")
    db.prepare('INSERT INTO articles VALUES (?)').run('支持中文检索')
    const hit = db.prepare('SELECT title FROM articles WHERE articles MATCH ?').pluck().get('中文检')
    if (hit !== '支持中文检索') throw new Error('SQLite FTS5 中文子串检索失败')
  } finally {
    db.close()
  }
}

/** Windows portable launchers may absorb the exit code or stdout. Leave a fresh receipt for this run. */
export function checkDistribution(isPackaged: boolean, version: string): number {
  try {
    const dir = process.env['MEERKAT_PROBE_DIR']
    if (!dir || !isPackaged) throw new Error('请使用 pnpm verify:packaged 检查实际打包产物')
    checkPackageResources(process.resourcesPath, process.env['MEERKAT_PROBE_ARCH'] ?? '')
    writeFileSync(join(dir, 'verified.json'), JSON.stringify({
      version, arch: process.arch, platform: process.platform, electron: process.versions.electron
    }), { flag: 'wx' })
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : '打包产物自检失败')
    return 1
  }
}
