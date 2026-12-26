// Recreate the exact failed candidate only in a disposable checkout. The
// development corpus and its assertions remain separate from the blind run.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const root = resolve(__dirname, '../..')
const temp = mkdtempSync(join(tmpdir(), 'meerkat-recheck-candidate-'))
const archive = 'docs/verification/0.3.0-rc.1/'
const seal = join(root, 'docs/verification/next/b3')
try {
  const tar = execFileSync('git', ['archive', '--format=tar', 'v0.2.2', 'package.json',
    'src/core/domain/recheck.ts', 'src/core/domain/product.ts', archive + 'first-run.json', archive + 'holdout.ts'
  ], { cwd: root })
  execFileSync('tar', ['-xf', '-'], { cwd: temp, input: tar })
  execFileSync('git', ['apply', join(seal, 'candidate.patch')], { cwd: temp })
  const checksums = readFileSync(join(seal, 'CANDIDATE.sha256'), 'utf8').split(/\r?\n/)
  for (const name of ['recheck.ts', 'mcp-availability.ts', 'product.ts']) {
    const path = 'src/core/domain/' + name
    const digest = createHash('sha256').update(readFileSync(join(temp, path))).digest('hex')
    assert.ok(checksums.includes(digest + '  ' + path), path)
  }
  mkdirSync(join(temp, 'tests'))
  const test = 'tests/recheck-statements.test.ts'
  copyFileSync(join(__dirname, 'recheck-statements.test.ts.fixture'), join(temp, test))
  symlinkSync(join(root, 'node_modules'), join(temp, 'node_modules'), 'junction')
  const summary = execFileSync(process.execPath, ['--import', 'tsx', archive + 'holdout.ts'], { cwd: temp })
  console.log('实验候选复跑 · 旧 24 例（不代表默认路径）', JSON.parse(summary).totals)
  execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', test], { cwd: temp, stdio: 'inherit' })
} finally {
  rmSync(temp, { recursive: true, force: true })
}
