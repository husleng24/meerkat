import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const required = [
  'app.asar/out/main/index.js',
  'app.asar/out/preload/index.js',
  'app.asar/out/renderer/index.html',
  'resources/topic-presets.json',
  'resources/sources.json',
  'resources/prompts/compose.zh.md',
  'brand/icon-meerkat-head-32.png'
]
const sqlite = createRequire(import.meta.url).resolve('better-sqlite3')
const modulePath = 'app.asar/node_modules/better-sqlite3/index.js'
let root: string

function put(file: string, data: string) {
  const path = join(root, 'resources', file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

function run(...args: string[]) {
  const run = spawnSync(process.execPath, [resolve('scripts/verify-packaged.cjs'), ...args], {
    cwd: root, encoding: 'utf8', timeout: 5000
  })
  if (run.error) throw run.error
  return { status: run.status, output: run.stdout + run.stderr }
}

function check(...args: string[]) {
  return run('--layout-only', ...args)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'meerkat-verify-'))
  for (const file of required) put(file, 'ok')
  put(modulePath, `module.exports = require(${JSON.stringify(sqlite)})`)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('打包自检退出码', () => {
  it('检查实际成品时不能用开发环境或模拟布局顶替缺失的可执行文件', () => {
    const result = run(root, process.arch)
    expect(result.status).toBe(1)
    expect(result.output).toContain('可执行文件')
  })

  it('不接受架构不符的运行时', () => {
    const result = check(root, process.arch === 'x64' ? 'arm64' : 'x64')
    expect(result.status).toBe(1)
    expect(result.output).toContain('架构')
  })

  it('忽略 Electron 启动参数，在指定布局实际执行 SQLite 和中文子串查询', () => {
    const { status, output } = check('--no-sandbox', root)
    expect(status, output).toBe(0)
    expect(output).toContain('打包产物自检通过')
  })

  it.each(required)('缺少 %s 时不得报告通过', (file) => {
    rmSync(join(root, 'resources', file))
    const { status, output } = check(root)
    expect(status).toBe(1)
    expect(output).toContain(file)
    expect(output).not.toContain('打包产物自检通过')
  })

  it('空文件也无法通过', () => {
    put(required[0], '')
    expect(check(root).status).toBe(1)
  })

  it.each([
    ['SQLite', "throw new Error('SQLite 无法加载')"],
    ['FTS5', `module.exports = class extends require(${JSON.stringify(sqlite)}) {
      exec(sql) { if (/fts5/i.test(sql)) throw new Error('FTS5 不可用'); return super.exec(sql) }
    }`]
  ])('%s 不可用时失败', (label, stub) => {
    put(modulePath, stub)
    const { status, output } = check(root)
    expect(status).toBe(1)
    expect(output).toContain(label)
    expect(output).not.toContain('打包产物自检通过')
  })
})
