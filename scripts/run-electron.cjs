#!/usr/bin/env node
// Only a development Electron distribution can run arbitrary verification
// scripts. A packaged app would open its normal user profile instead.
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const { tmpdir } = require('node:os')

const root = path.join(__dirname, '..')
const dist = process.env.ELECTRON_OVERRIDE_DIST_PATH || path.join(root, 'node_modules', 'electron', 'dist')
const mac = process.platform === 'darwin'
const base = mac ? path.join(dist, 'Electron.app', 'Contents') : dist
const electronBin = mac ? path.join(base, 'MacOS', 'Electron')
  : path.join(base, process.platform === 'win32' ? 'electron.exe' : 'electron')
const entry = path.join(base, mac ? 'Resources' : 'resources', 'default_app.asar')
if (!fs.existsSync(electronBin) || !fs.existsSync(entry)) {
  console.error(`找不到开发版 Electron 或 default_app.asar，请检查运行时目录 ${dist}`)
  process.exit(1)
}

const target = process.argv[2]
if (!target) {
  console.error('用法: node scripts/run-electron.cjs <脚本路径> [参数...]')
  process.exit(1)
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const profile = fs.mkdtempSync(path.join(tmpdir(), 'meerkat-electron-'))
try {
  const args = [path.resolve(root, target), `--user-data-dir=${profile}`, '--no-sandbox', ...process.argv.slice(3)]
  const child = spawnSync(electronBin, args, {
    cwd: root, env, timeout: 60000, encoding: 'utf8', windowsHide: true
  })
  if (child.error) throw child.error
  const out = child.stdout + child.stderr
  fs.writeFileSync(path.join(root, 'electron-stderr.log'), out, 'utf8')
  console.log(out.trim() || '(无输出，详见 electron-stderr.log)')
  console.log(`\n[run-electron] exit=${child.status}`)
  process.exitCode = child.status ?? 1
} finally {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
