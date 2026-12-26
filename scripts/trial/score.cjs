const { readFileSync, realpathSync } = require('node:fs')
const { join, sep } = require('node:path')

require('tsx/cjs')
const { score } = require('./score.ts')
const { blankStudy, scoreStudy } = require('./study.ts')

function run([arg, ...params]) {
  if (arg === '--audit') {
    if (params.length !== 1 || !params[0]) throw new Error('参数无效')
    return require('./audit.ts').scoreAudits(params[0])
  }
  if (arg === '--template' && params.length === 3) return blankStudy(...params)
  if (!arg || params.length) throw new Error('参数无效')
  const file = arg === '--example' ? join(__dirname, 'example.json') :
    arg === '--study-example' ? join(__dirname, 'study-example.json') : arg
  const source = realpathSync(file)
  const data = JSON.parse(readFileSync(source, 'utf8'))
  if (data?.sample !== '合成' && source.startsWith(realpathSync(join(__dirname, '../..')) + sep)) {
    throw new Error('请检查真人文件是否在仓库外')
  }
  return data?.pilot !== undefined || data?.followup !== undefined ? scoreStudy(data) : score(data)
}
try {
  console.log(JSON.stringify(run(process.argv.slice(2)), null, 2))
} catch (error) {
  // Do not print exceptions, paths, record identifiers or malformed values.
  const message = error instanceof Error && error.message.startsWith('请检查')
    ? error.message : '请检查命令、文件、日期、分配位与样本类型'
  console.error(message + '，详情见 docs/TRIAL.md。')
  process.exitCode = 1
}
