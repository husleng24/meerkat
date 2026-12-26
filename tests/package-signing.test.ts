import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const keys = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_API_KEY_P8', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']

// Run the release shell program, replacing the external signing, mount and build
// commands with inert local functions. No credential files or services are used.
const script = `
  RUNNER_TEMP=/tmp
  openssl() { cat > "$5"; }
  pnpm() { echo "run $1 ${'$'}{!#}"; }
  codesign() { if [[ "$1" == -dv && "$FAIL" != signature ]]; then echo "Authority=Developer ID Application: Test"; fi; }
  xcrun() {
    echo "$1 $2"
    if [[ "$FAIL" == "$2" ]]; then return 1; fi
  }
  hdiutil() { echo "$1"; }
  spctl() { echo "assess"; }
  source scripts/package-mac.sh
`
function runShell(source: string, env: Record<string, string>) {
  const shell = process.platform === 'win32' ? join(process.env['ProgramFiles']!, 'Git', 'bin', 'bash.exe') : 'bash'
  const result = spawnSync(shell, ['-c', source], {
    env: { ...process.env, ...env, GH_TOKEN: '', GITHUB_TOKEN: '' },
    timeout: 10000,
    encoding: 'utf8'
  })
  if (result.error) throw result.error
  return { status: result.status, output: result.stdout + result.stderr }
}

function check(options: { missing?: string; fail?: string } = {}) {
  const vars = Object.fromEntries(keys.map(k => [k, k === options.missing ? '' : 'fixture']))
  return runShell(script, { ...vars, FAIL: options.fail ?? '' })
}

it.each([
  ['v0.3.0-rc.1', true], ['v0.3.0-beta.2', true], ['v0.3.0', false], ['v0.3.0+build-1', false]
] as const)('草稿 %s 只在预发布标签下标为预发布', (tag, prerelease) => {
  const workflow = readFileSync('.github/workflows/release.yml', 'utf8')
  const command = workflow.split('name: Create draft release')[1]!.split('run: |')[1]!
  const shell = 'gh() { printf "%s\\n" "$@"; }\n' + command.replaceAll('\r', '')
  const { status, output } = runShell(shell, { GITHUB_REF_NAME: tag })
  expect(status, output).toBe(0)
  const args = output.trim().split(/\r?\n/)
  expect(args.slice(0, 3)).toEqual(['release', 'create', tag])
  expect(args).toContain('--draft')
  expect(args).toContain('--verify-tag')
  expect(args.includes('--prerelease')).toBe(prerelease)
})

it.each(keys)('缺少 %s 时停止发布，不能回退临时签名', (missing) => {
  const { status, output } = check({ missing })
  expect(status).toBe(1)
  expect(output).toContain(missing)
  expect(output).not.toContain('run exec')
})

it.each(['signature', 'submit', 'staple', 'validate'])('签名或公证阶段 %s 失败时不能交付', (fail) => {
  const { status, output } = check({ fail })
  expect(status).toBe(1)
  expect(output).toContain('run exec')
  expect(output).not.toContain('run verify:packaged')
})

it('两个磁盘镜像分别核对公证和应用，并执行对应架构的成品检查', () => {
  const { status, output } = check()
  expect(status, output).toBe(0)
  expect(output.match(/stapler validate/g)).toHaveLength(4)
  expect(output.match(/assess/g)).toHaveLength(2)
  expect(output).toContain('run verify:packaged arm64')
  expect(output).toContain('run verify:packaged x64')
})
