const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const metadata = require('../package.json')

function verifyDistribution(base, arch) {
  const executable = base.endsWith('.app') ? path.join(base, 'Contents', 'MacOS', 'Meerkat')
    : base.endsWith('.exe') ? base : path.join(base, 'Meerkat.exe')
  if (!fs.statSync(executable, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`找不到打包可执行文件：${executable}`)
  }
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'meerkat-package-'))
  try {
    const env = { ...process.env, MEERKAT_PROBE_DIR: dir, MEERKAT_PROBE_ARCH: arch }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_PATH
    const result = spawnSync(executable, [`--user-data-dir=${dir}`, '--verify-packaged'], {
      cwd: dir, env, timeout: 90_000, windowsHide: true, encoding: 'utf8'
    })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(result.stderr || `进程异常退出（${result.signal || result.status}）`)
    const receipt = JSON.parse(fs.readFileSync(path.join(dir, 'verified.json'), 'utf8'))
    if (receipt.arch !== arch || receipt.platform !== process.platform ||
        receipt.version !== metadata.version || receipt.electron !== metadata.devDependencies.electron) {
      throw new Error(`版本、平台、架构或 Electron 版本与待验证产物不符：${JSON.stringify(receipt)}`)
    }
    console.log(`Meerkat ${receipt.version} · ${receipt.platform} ${receipt.arch} · Electron ${receipt.electron}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

const [directory, arch = process.arch] = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
const base = path.resolve(directory ?? 'release/win-unpacked')
try {
  if (process.argv.includes('--layout-only')) {
    // Unit fixtures exercise the same verifier without launching an application.
    require('tsx/cjs')
    const { checkPackageResources } = require('../src/main/package-check.ts')
    checkPackageResources(path.join(base, 'resources'), arch)
    console.log('模拟布局的打包产物自检通过')
  } else {
    verifyDistribution(base, arch)
    console.log(`打包产物自检通过（必要文件、SQLite、FTS5 中文子串检索）：${base}`)
  }
} catch (error) {
  console.error(`打包产物自检失败（${base}）：${error.message}`)
  process.exitCode = 1
}
