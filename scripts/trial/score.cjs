const { readFileSync } = require('node:fs')
const { join } = require('node:path')

require('tsx/cjs')
const { score } = require('./score.ts')
const path = process.argv[2]
try {
  const source = path === '--example' ? join(__dirname, 'example.json') : path
  console.log(JSON.stringify(score(JSON.parse(readFileSync(source, 'utf8'))), null, 2))
} catch {
  console.error('请提供 --example 或本地记录文件。请检查字段、日期、题目与匿名编号，详情见 docs/TRIAL.md。')
  process.exitCode = 1
}
