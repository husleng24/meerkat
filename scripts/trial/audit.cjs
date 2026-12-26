require('tsx/cjs')
const [method, directory, day, ...extra] = process.argv.slice(2)
try {
  if (method === 'draw' && day && !extra.length) {
    const { freezeWeek } = require('./audit.ts')
    console.log(JSON.stringify(freezeWeek(directory, day)))
  } else if (method === '--example' && directory && !day) {
    require('./audit-example.ts').prepareAuditExample(directory)
    console.log('合成演练已准备，尚未抽样或评分。')
  } else {
    throw new Error('请检查命令')
  }
} catch {
  // Host paths, identifiers, input values and SQL errors must stay private.
  console.error('请检查命令、隔离副本、抽查计划和周次。已有周记录不能重抽。详见 docs/TRIAL.md。')
  process.exitCode = 1
}
