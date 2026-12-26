#!/bin/sh
set -eu

suite=$(cd "$(dirname "$0")" && pwd)
cd "$suite/../../../.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
home="$out/study"
node scripts/trial/audit.cjs --example "$home"
for day in 2027-01-04 2027-01-11 2027-01-18 2027-01-25
do
  node scripts/trial/audit.cjs draw "$home" "$day"
done
mv "$home/isolated.db" "$out/used-snapshot.db"
node scripts/trial/score.cjs --audit "$home" > "$out/pending.json"

# Apply the prespecified synthetic answers only to this disposable example.
node - "$out" <<'JS'
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const temp = process.argv[2]
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const pending = read(temp + '/pending.json')
assert.equal(pending.样本, '合成')
assert.equal(pending.第90天.无提醒, '待验证')
assert.equal(pending.抽查周数.待核实, 4)
const { weeks } = read(temp + '/study/plan.json')
assert.equal(weeks.length, 4)
for (const [index, { day }] of weeks.entries()) {
  const folder = temp + '/study/' + day
  const draw = read(folder + '/draw.json')
  const path = folder + '/review.json'
  const record = read(path)
  assert.equal(draw.sample, '合成')
  assert.equal(record.sample, '合成')
  assert.equal(draw.rows.length, 7)
  assert.deepEqual(draw.unknown, [])
  assert.deepEqual(draw.inactive, ['07'])
  assert.deepEqual(draw.reminded, index ? [] : ['05', '06'])
  assert.deepEqual(draw.candidates, ['01', '02', '03', '04', '05', '06'].slice(0, index ? 6 : 4))
  assert.equal(draw.population, draw.candidates.length)
  assert.equal(record.population, draw.population)
  assert.equal(draw.selected, ['01', '04', '06', '01'][index])
  assert.deepEqual([record.independent, record.result, record.manual], [null, null, null])
  writeFileSync(path, JSON.stringify({
    ...record, independent: true, result: index === 3 ? '漏报' : '无进展', manual: index !== 3
  }))
}
JS
node scripts/trial/score.cjs --audit "$home" > "$out/score.json"
node - "$out" <<'JS' > "$out/summary.json"
const assert = require('node:assert/strict')
const { 抽查周数, ...report } = require(process.argv[2] + '/score.json')
const prior = require('./docs/verification/evidence-trial/score/summary.json')
prior.第90天.后期.抽样范围项次 = 12
assert.deepEqual(report, prior)
console.log(JSON.stringify({
  样本: report.样本, 用户价值: report.用户价值, 抽查周数, 第90天: report.第90天
}, null, 2))
JS
diff -u "$suite/summary.json" "$out/summary.json"
printf '%s\n' '合成复算与手算一致。首轮、配对与复用不变，后期漏报增加。'
