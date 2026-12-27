require('tsx/cjs')
const { createInterface } = require('node:readline')
const { guide, GuideError } = require('./guide.ts')

async function main([method, directory, day, ...extra]) {
  if (!directory || extra.length) throw new GuideError('请指定仓库外独立目录。用法见 docs/TRIAL.md。')
  if (method === 'draw' && day) {
    const { freezeWeek } = require('./audit.ts')
    console.log(JSON.stringify(freezeWeek(directory, day)))
  } else if (['--example', '--demo'].includes(method) && day === undefined) {
    require('./audit-example.ts').prepareAuditExample(directory, method === '--demo' ? 'guide' : 'preset')
    console.log('合成演练已准备，尚未抽样或评分。')
  } else if (method === 'guide' && day === undefined) {
    const reader = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity })
    reader.on('SIGINT', () => reader.close())
    const lines = reader[Symbol.asyncIterator]()
    try {
      await guide(directory, async prompt => {
        process.stdout.write(prompt + '\n> ')
        return (await lines.next()).value
      }, console.log)
    } finally { reader.close() }
  } else throw new GuideError('请检查命令，详见 docs/TRIAL.md。')
}

main(process.argv.slice(2)).catch(error => {
  // Host paths, identifiers, input values and SQL errors must stay private.
  console.error(error instanceof GuideError ? error.message :
    '请核对独立副本、样本、计划、已结束的周次和目录权限。已有周记录不能重抽。详见 docs/TRIAL.md。')
  process.exitCode = 1
})
