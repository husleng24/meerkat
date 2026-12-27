#!/bin/sh
set -eu
umask 077

suite=$(cd "$(dirname "$0")" && pwd)
cd "$suite/../../../.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

# Run the original commands with the old code, never with the worktree version.
base=e3544f8aa0025f1ad4fdd84c3bac76dbe2bb980c
git archive --format=tar -o "$out/base.tar" "$base"
mkdir "$out/app" "$out/host" "$out/reader"
tar -xf "$out/base.tar" -C "$out/app"
ln -s "$PWD/node_modules" "$out/app/node_modules"
cd "$out/app"
node scripts/trial/audit.cjs --example "$out/source"
cp "$out/source/isolated.db" "$out/source/study.json" "$out/host/"
node - "$out" <<'JS'
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { readFileSync, renameSync, writeFileSync } = require('node:fs')
const { isDeepStrictEqual } = require('node:util')
const Database = require('better-sqlite3')
const out = process.argv[2]
const host = out + '/host'
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n')

// Rebuild the mapping from this run's database before comparing the example plan.
const db = new Database(host + '/isolated.db', { readonly: true, fileMustExist: true })
const rows = db.prepare('SELECT topic_id, product_id, status, id FROM stories WHERE product_id IS NOT NULL ORDER BY topic_id').all()
db.close()
assert.equal(rows.length, 7)
const items = ['01', '02', '03', '04', '05', '06', '07'].map((code, i) => {
  const row = rows[i]
  assert.equal(row.topic_id, 'study' + code)
  assert.equal(row.product_id, ['01', '03'].includes(code) ? 'codex-cli' : 'claude-code')
  assert.equal(row.status, code === '07' ? 'paused' : 'active')
  return { code, id: row.id }
})
const weeks = ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'].map((day, i) => ({
  day, period: i < 2 ? '前期' : '后期'
}))
const plan = { sample: '合成', scope: 'poolA', seed: 'trial1', zone: 'Asia/Shanghai',
  replayAt: '2027-02-01T00:00:00Z', items, weeks }
save(host + '/plan.json', plan)
assert.ok(isDeepStrictEqual(plan, read(out + '/source/plan.json')), '合成计划不一致')

for (const { day } of weeks) {
  execFileSync(process.execPath, ['scripts/trial/audit.cjs', 'draw', host, day], { stdio: 'inherit' })
}
renameSync(host + '/isolated.db', out + '/snapshot.db')
const pending = JSON.parse(execFileSync(process.execPath, ['scripts/trial/score.cjs', '--audit', host]))
assert.equal(pending.抽查周数.待核实, 4)
assert.equal(pending.第90天.无提醒, '待验证')

// Simulate extracting one section and editing the three blank fields by hand.
const draws = weeks.map(({ day }, i) => {
  const dir = host + '/' + day
  const draw = read(dir + '/draw.json')
  assert.equal(draw.day, day)
  const { candidates, selected, population, proof } = draw
  const handoff = out + '/reader/' + day + '.json'
  save(handoff, draw.material)
  const material = read(handoff)
  assert.equal(material.start, day)
  assert.equal(material.days.filter(d => d.status === 'unchecked').length, i ? 7 : 6)
  const path = dir + '/review.json'
  const record = read(path)
  assert.ok(record.proof && record.proof === proof)
  assert.deepEqual([record.independent, record.result, record.manual], [null, null, null])
  save(path, { ...record, independent: true, result: i === 3 ? '漏报' : '无进展', manual: i !== 3 })
  return { day, candidates, selected, population }
})
save(out + '/draws.json', draws)
JS
node scripts/trial/score.cjs --audit "$out/host" > "$out/summary.json"
for file in draws.json summary.json
do
  if ! cmp -s "$suite/$file" "$out/$file"; then
    printf '旧手册合成复跑与基线不一致，请检查 %s。\n' "$file" >&2
    exit 1
  fi
done
printf '%s\n' '旧手册合成复跑通过，四周候选、抽中项与完整匿名汇总一致。'

# Read old files in the new guide and check that the old scorer can still consume them.
cd "$suite/../../../.."
printf '%s\n' 2 2027-01-04 确认 | node scripts/trial/audit.cjs guide "$out/host" > "$out/preview"
test -s "$out/host/2027-01-04/核对单.txt"
node scripts/trial/score.cjs --audit "$out/host" > "$out/current.json"
cmp "$out/summary.json" "$out/current.json"
node "$out/app/scripts/trial/score.cjs" --audit "$out/host" > "$out/after.json"
cmp "$out/summary.json" "$out/after.json"

# A new receipt is additive. Old code can still draw and read the new answer.
home="$out/guided"
node scripts/trial/audit.cjs --demo "$home"
printf '%s\n' 全部 合成 poolA Asia/Shanghai trial1 2027-01-04 2 2 2027-02-01T00:00:00Z 确认 |
  node scripts/trial/audit.cjs guide "$home" > "$out/plan"
node "$out/app/scripts/trial/audit.cjs" draw "$home" 2027-01-04
cp "$home/2027-01-04/draw.json" "$out/original"
printf '%s\n' 2 2027-01-04 确认 | node scripts/trial/audit.cjs guide "$home" > "$out/preview"
code=$(awk '/^核对代号 / { print $2 }' "$home/2027-01-04/核对单.txt")
printf '%s\n' 3 2027-01-04 "$code" 1 1 1 确认 | node scripts/trial/audit.cjs guide "$home" > "$out/answer"
node scripts/trial/score.cjs --audit "$home" > "$out/current.json"
node "$out/app/scripts/trial/score.cjs" --audit "$home" > "$out/rollback.json"
cmp "$out/current.json" "$out/rollback.json"
cmp "$home/2027-01-04/draw.json" "$out/original"
printf '%s\n' '新旧计划、核对表及冻结记录交叉复跑通过。'
