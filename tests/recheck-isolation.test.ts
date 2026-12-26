import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('默认路径逐例保留 v0.2.2 的结论、理由、版本、原句和链接', () => {
  const archive = 'docs/verification/0.3.0-rc.1/'
  const original = readFileSync(archive + 'first-run.json', 'utf8')
  const result = execFileSync(process.execPath, ['--import', 'tsx', archive + 'holdout.ts'], { encoding: 'utf8' })
  expect(result).toBe(original.replace(/\r\n/g, '\n'))
  expect(JSON.parse(result).totals).toEqual({
    positives: 8, negatives: 16, hits: 4, falseNegatives: 4, falsePositives: 0, trueNegatives: 16
  })
})

it('应用没有候选模块、开关或对封存补丁和实验脚本的引用', () => {
  expect(existsSync('src/core/domain/mcp-availability.ts')).toBe(false)
  const scripts = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(name => /\.[cm]?[jt]sx?$/.test(name))
  expect(scripts.length).toBeGreaterThan(0)
  for (const name of scripts) {
    const text = readFileSync(join('src', name), 'utf8')
    expect(text, name).not.toMatch(/mcpAvailability|mcp-availability|candidate\.patch|scripts\/experimental|verification\/next\/b3/)
  }
})
