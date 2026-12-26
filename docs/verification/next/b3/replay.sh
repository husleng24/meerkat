#!/bin/sh
set -eu

suite=$(cd "$(dirname "$0")" && pwd)
cd "$suite/../../../.."
base=6b82257f616f09e4f0b94eee94458c91851c8438
test "$(git rev-parse 'v0.2.2^{commit}')" = "$base"
(cd "$suite" && shasum -a 256 -c SHA256SUMS)
out=$(mktemp -d)
printf '复算输出保存在 %s\n' "$out"
mkdir "$out/base" "$out/candidate"
git archive --format=tar "$base" package.json src/core/domain/recheck.ts src/core/domain/product.ts > "$out/source.tar"
tar -xf "$out/source.tar" -C "$out/base"
tar -xf "$out/source.tar" -C "$out/candidate"
(
  cd "$out/candidate"
  git apply "$suite/candidate.patch"
  shasum -a 256 -c "$suite/CANDIDATE.sha256"
)
node --import tsx "$suite/evaluate.mjs" run "$out/base/src/core/domain/recheck.ts" v0.2.2 "$out/base.json"
node --import tsx "$suite/evaluate.mjs" run "$out/candidate/src/core/domain/recheck.ts" candidate "$out/candidate.json"
node --import tsx "$suite/evaluate.mjs" run "$PWD/src/core/domain/recheck.ts" default "$out/default.json"
# A failed quality gate is expected for this frozen pair. Verify the failure itself.
result=0
node "$suite/evaluate.mjs" compare "$out/base.json" "$out/candidate.json" "$out/comparison.json" || result=$?
node --input-type=module - "$suite" "$out" "$result" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const [, , suite, out, result] = process.argv
const load = (dir, file) => JSON.parse(readFileSync(dir + '/' + file + '.json', 'utf8'))
for (const file of ['base', 'candidate']) {
  const first = load(suite, file)
  const rerun = load(out, file)
  for (const key of ['label', 'casesSha256', 'runnerSha256', 'moduleSha256', 'summary', 'results']) {
    assert.deepEqual(rerun[key], first[key], file + ' / ' + key)
  }
}
const first = load(suite, 'comparison')
const rerun = load(out, 'comparison')
assert.deepEqual(rerun.checks, first.checks)
assert.equal(rerun.passed, first.passed)
assert.equal(Number(result), rerun.passed ? 0 : 1)
console.log('两个版本的逐例结果和判分均与首次一致。B3 门槛' + (rerun.passed ? '通过。' : '未通过。'))
const baseline = load(suite, 'base')
const production = load(out, 'default')
for (const key of ['casesSha256', 'runnerSha256', 'summary', 'results']) {
  assert.deepEqual(production[key], baseline[key], '生产默认与 v0.2.2 出现差异 / ' + key)
}
console.log('生产默认与 v0.2.2 的 ' + production.results.length + ' 条完整返回值和判分均一致。')
JS
