const path = require('node:path')
const fs = require('node:fs')

const required = [
  'app.asar/out/main/index.js',
  'app.asar/out/preload/index.js',
  'app.asar/out/renderer/index.html',
  'resources/sources.json',
  'resources/prompts/compose.zh.md',
  'brand/icon-meerkat-head-32.png'
]

function verifyPackaged(base) {
  const resources = path.join(base, 'resources')
  for (const file of required) {
    const stat = fs.statSync(path.join(resources, file), { throwIfNoEntry: false })
    if (!stat?.isFile() || stat.size === 0) throw new Error(`缺少必要文件或文件为空：${file}`)
  }

  // Load the packaged native binding so a working development install cannot mask a broken package.
  const Database = require(path.join(resources, 'app.asar', 'node_modules', 'better-sqlite3'))
  const db = new Database(':memory:')
  try {
    db.exec("CREATE VIRTUAL TABLE articles USING fts5(title, tokenize='trigram')")
    db.prepare('INSERT INTO articles VALUES (?)').run('支持中文检索')
    const hit = db.prepare('SELECT title FROM articles WHERE articles MATCH ?').get('中文检')
    if (hit?.title !== '支持中文检索') throw new Error('SQLite FTS5 中文子串检索失败')
  } finally {
    db.close()
  }
}

const directory = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
const base = path.resolve(directory ?? 'release/win-unpacked')
try {
  verifyPackaged(base)
  console.log(`打包产物自检通过（必要文件、SQLite、FTS5 中文子串检索）：${base}`)
  process.exit(0)
} catch (error) {
  console.error(`打包产物自检失败（${base}）：${error.message}`)
  process.exit(1)
}
