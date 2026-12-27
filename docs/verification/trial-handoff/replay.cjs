const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { copyFileSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const root = join(__dirname, '../../..')
const draws = require('./baseline/draws.json')
const summary = require('./baseline/summary.json')
const temp = mkdtempSync(join(tmpdir(), 'meerkat-handoff-'))
const home = join(temp, '试用')
let step = '准备合成试用'

function checkPrivacy(text) {
  assert.ok(!text.includes(temp))
  assert.doesNotMatch(text, /合成私密|复核密钥|合成原文内文|\bst-|study\d|poolA|trial1|isolated\.db|[a-f0-9]{32}/)
}

function run(script, action, answers = [], reject = false) {
  const result = spawnSync(process.execPath, ['scripts/trial/' + script, action, home], {
    cwd: root, input: answers.join('\n') + '\n', encoding: 'utf8', timeout: 30000
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  assert.equal(result.status, reject ? 1 : 0)
  checkPrivacy(result.stderr)
  if (reject) checkPrivacy(result.stdout)
  return result.stdout
}
const guide = (answers, reject) => run('audit.cjs', 'guide', answers, reject)
function score() {
  const report = run('score.cjs', '--audit')
  checkPrivacy(report)
  return JSON.parse(report)
}

// Copy only the saved sheet. The reviewer has no access to the study files.
function inspectSheet(folder, day, index) {
  const reader = mkdtempSync(join(temp, '核对-'))
  const file = join(reader, '核对单.txt')
  copyFileSync(join(folder, '核对单.txt'), file)
  const text = readFileSync(file, 'utf8')
  checkPrivacy(text)
  assert.doesNotMatch(text, /候选|抽中|无进展|源缺失|batchId|manual|independent/)
  assert.ok(text.includes(day + ' 00:00') && text.includes('Asia/Shanghai'))
  assert.match(text, /待查问题/)
  const repo = index === 0 || index === 3 ? 'openai/codex' : 'anthropics/claude-code'
  assert.ok(text.includes('https://github.com/' + repo + '/releases'))
  assert.equal(text.match(/^\d{4}-\d\d-\d\d\s+未检查$/gm)?.length, index ? 7 : 6)
  if (!index) assert.match(text, /rust-v0\.180\.0-alpha\.3.*预发布/)
  const code = text.match(/^核对代号\s+([a-f0-9]{12})$/m)?.[1]
  assert.ok(code)
  return code
}

try {
  run('audit.cjs', '--demo')
  assert.deepEqual(readdirSync(home).sort(), ['isolated.db', 'study.json'])
  guide(['全部', '合成', 'poolA', 'Asia/Shanghai', 'trial1', draws[0].day, 2, 2, '2027-02-01T00:00:00Z', '确认'])
  const plan = readFileSync(join(home, 'plan.json'))
  const frozen = draws.map(({ day }, i) => {
    step = '冻结第' + (i + 1) + '周'
    guide([1, day, '确认'])
    const file = join(home, day, 'draw.json')
    const bytes = readFileSync(file)
    const draw = JSON.parse(bytes)
    const { candidates, selected, population } = draw
    assert.deepEqual({ day: draw.day, candidates, selected, population }, draws[i])
    if (!i) guide([1, day, '确认'], true)
    return { file, bytes }
  })

  step = '移走副本后复算空白记录'
  renameSync(join(home, 'isolated.db'), join(temp, '已移走.db'))
  const pending = score()
  assert.equal(pending.抽查周数.待核实, 4)
  assert.equal(pending.第90天.无提醒, '待验证')
  for (const [i, { day }] of draws.entries()) {
    step = '预览与交接第' + (i + 1) + '周'
    const folder = join(home, day)
    const review = join(folder, 'review.json')
    const blank = readFileSync(review)
    const { result, independent, manual } = JSON.parse(blank)
    assert.deepEqual([result, independent, manual], [null, null, null])
    const preview = guide([2, day, '取消'])
    assert.deepEqual(readdirSync(folder).sort(), ['draw.json', 'review.json'])
    guide([2, day, '确认'])
    const code = inspectSheet(folder, day, i)
    assert.ok(preview.includes(code) && preview.includes('待查问题'))

    step = '补录第' + (i + 1) + '周'
    const answers = i === 3 ? [2, 1, 2] : [1, 1, 1]
    if (!i) {
      const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1)
      guide([3, day, wrong, ...answers, '确认'], true)
    }
    assert.deepEqual(readFileSync(review), blank)
    guide([3, day, code, ...answers, '确认'])
  }

  step = '比对匿名汇总与冻结原件'
  const report = guide([4])
  checkPrivacy(report)
  assert.match(report, /漏报增加/)
  assert.deepEqual(score(), summary)
  assert.deepEqual(readFileSync(join(home, 'plan.json')), plan)
  for (const { file, bytes } of frozen) assert.deepEqual(readFileSync(file), bytes)
  console.log('合成复跑通过。四周抽样与完整汇总一致，手查 2/2 → 1/2，漏报 0/2 → 1/2，漏报增加。')
} catch {
  // Assertion diffs and child output may contain local study data.
  console.error('合成复跑失败，请检查「' + step + '」。')
  process.exitCode = 1
} finally {
  rmSync(temp, { recursive: true, force: true })
}
