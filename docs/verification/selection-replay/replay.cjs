// Run from a source checkout. Only synthetic stores created by this process are opened.
const { readFileSync, mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { isDeepStrictEqual } = require('node:util')
const Database = require('better-sqlite3')
require('tsx/cjs')
const { createStore } = require('../../../src/adapters/store-sqlite/store')
const { createSelectionReplay, pageMaterials } = require('../../../src/app/selection-replay')
const { pageHistory } = require('../../../src/app/selection-history')
const { NOW, seedSelection } = require('../../../scripts/selection-replay/fixtures')
const { seedHistory } = require('../../../scripts/selection-replay/history-fixture')
const { selectionBaseline } = require('../../../scripts/selection-replay/baseline')

const json = file => JSON.parse(readFileSync(file, 'utf8'))
const working = mkdtempSync(join(tmpdir(), 'meerkat-selection-'))
let step = '读取预期'
function check(label, actual, expected) {
  step = label
  if (!isDeepStrictEqual(actual, expected)) throw Error(label)
}

function snapshot(db) {
  const tables = db.pragma('table_list').filter(t =>
    t.schema === 'main' && t.type === 'table' && !t.name.startsWith('sqlite_'))
  return Object.fromEntries(tables.map(({ name }) =>
    [name, db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all()]))
}

function run(key, a, b, count, expected, baseline) {
  step = key + ' 生成材料'
  const path = join(working, [key, a, b, count].join('-') + '.db')
  const seed = createStore(path)
  try {
    seedSelection(seed, NOW, key === 'upgrade', a)
    seedHistory(seed, count)
  } finally { seed.close() }
  const audit = new Database(path, { readonly: true })
  const store = createStore(path, { readOnly: true })
  try {
    const before = snapshot(audit)
    const version = audit.pragma('data_version', { simple: true })
    const open = () => createSelectionReplay(store, 'ai', NOW, b, 'sample')
    const replay = open()
    const { summary, materials, history } = replay
    check('固定输入重复计算', open(), replay)
    check(key + ' 窗口份数', summary.inputCount, expected.input)
    const ranked = [...expected.firstNine, ...expected[key]]
    check(key + ' 完整排名与分数', materials.filter(r => r.rank).map(r => [r.itemId, r.score]), ranked)
    check('逐份对账', materials.map(row => row.inputIndex).sort((x, y) => x - y),
      Array.from({ length: expected.input }, (_, i) => i))
    const rows = []
    for (let offset = 0; offset < materials.length; offset += 10) {
      const page = pageMaterials(materials, { offset })
      check('每页总数', page.total, expected.input)
      check('分页上限', page.rows.length, Math.min(10, materials.length - offset))
      rows.push(...page.rows)
    }
    check('分页与实际材料一致', rows, materials)
    for (const [side, cap] of [['a', a], ['b', b]]) {
      check(key + ' 五类数量 ' + side, summary[side], cap === 10 ? expected.ten : expected.twelve)
      const saved = baseline.baseline.find(row => row.rule === (key === 'upgrade' ? '工具升级' : '通用阅读') &&
        row.maxItems === cap)
      check(key + ' 正式选材 ' + side, rows.filter(row => row[side] === 'selected')
        .map(row => [row.itemId, row.score, row.alsoIn]), saved.items)
      check('合并与排除', rows.filter(row => !row.rank)
        .map(row => [row.itemId, row.sourceId, row[side]]).sort(),
        [['otherbucket', 's1', 'excluded'], ['prev', 's1', 'previous'], ['v02', 's2', 'merged']])
    }
    const ids = type => rows.filter(row => row.change === type).map(row => row.itemId)
    const range = (from, to) => ranked.slice(from, to).map(pair => pair[0])
    check('新增', ids('added'), range(a, b))
    check('移除', ids('removed'), range(b, a))
    check('保留', ids('kept'), range(0, Math.min(a, b)))
    check('差异计数', [summary.added, summary.removed, summary.kept],
      [ids('added').length, ids('removed').length, ids('kept').length])
    check('材料身份', pageMaterials(materials, { offset: 0, query: '撤回' }).rows.map(r => r.url),
      ['https://example.org/changelog#v12'])
    const archived = pageHistory(history, { offset: 0 })
    check('历史记录逐期比对', archived.editions.map(r =>
      [r.date, r.status, r.total, r.sourceCount ?? null, r.failedSources ?? null, r.reusedSources ?? null]),
      expected.history.slice(0, count))
    if (count) {
      check('精确版本', pageHistory(history, { itemId: 'v12', offset: 0 }).rows.map(r => [r.date, r.title]),
        [['2026-12-27', '撤回前的开放公告']])
      check('窗口外旧标题', pageHistory(history, { query: '工具周刊', offset: 0 }).rows.map(r => r.itemId), ['old'])
    }
    check('跨主题和第八期隔离', /合成私密|异域私密材料|其他主题私密来源/.test(JSON.stringify(replay)), false)
    check('业务表内容', snapshot(audit), before)
    check('数据库版本', audit.pragma('data_version', { simple: true }), version)
    return { summary, rows, archived, unchangedTables: Object.keys(before).length }
  } finally { store.close(); audit.close() }
}

try {
  const negative = process.argv[2] === '--expect'
  const expected = json(negative ? process.argv[3] : join(__dirname, 'expected.json'))
  const baseline = json(join(__dirname, 'baseline/prepare.json'))
  let index = 0
  const current = selectionBaseline(() => createStore(join(working, 'baseline-' + index++ + '.db')))
  check('改动前的正式选材输出', current, baseline)
  const result = {}
  for (const key of ['general', 'upgrade']) {
    result[key] = run(key, 10, 12, 8, expected, baseline)
    run(key, 12, 10, 6, expected, baseline)
    run(key, 10, 10, 0, expected, baseline)
  }
  const output = JSON.stringify(result, null, 2)
  if (process.argv[2] === '--json') {
    console.log(output)
  } else {
    step = '读取完整结果'
    const recorded = json(join(__dirname, 'results.json'))
    for (const [key, actual] of Object.entries(JSON.parse(output))) {
      check(key + ' 完整输出，可用 --json 逐行比较', actual, recorded[key])
    }
    console.log('通过：两套规则，六次上限对照，七期、六期和无历史边界，逐表只读核对。')
  }
} catch {
  console.error('选材复跑未通过，请核对「' + step + '」。')
  process.exitCode = 1
} finally { rmSync(working, { recursive: true, force: true }) }
