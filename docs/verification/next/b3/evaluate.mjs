import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const frozen = readFileSync(new URL('cases.json', import.meta.url))
const casesSha256 = sha(frozen)
assert.equal(casesSha256, 'f23a4d3896d42a57bad598ac0a2500ad5dc0192e98f6b96048da207dd62dd56b')
const runnerSha256 = sha(readFileSync(new URL(import.meta.url)))
const { cases, frozenAt } = JSON.parse(frozen)
const states = ['met', 'counter', 'unknown', 'manual', 'none']
const count = (rows, predicate) => rows.filter(predicate).length
const ids = (rows, predicate) => rows.filter(predicate).map(row => row.id)
const counts = rows => Object.fromEntries([...states, 'invalid'].map(state =>
  [state, count(rows, row => row.state === state)]))
const score = (item, actual) => {
  const { expected, id } = item
  const state = states.includes(actual?.state) ? actual.state : 'invalid'
  const target = expected.evidence
  const evidence = actual?.evidence
  const source = target && item.input.records.find(r => r.tag === target.tag && r.url === target.url)
  const cited = target ? Boolean(
    evidence?.tag === target.tag && evidence?.url === target.url &&
    typeof evidence.quote === 'string' && source?.summary.includes(evidence.quote) &&
    evidence.quote.includes(target.requiredText)
  ) : null
  return {
    id, expectedState: expected.state, state, cited,
    correct: state === expected.state && cited !== false,
    falsePositive: expected.state !== 'met' && state === 'met'
  }
}
function summarize(results) {
  assert.equal(results.length, cases.length)
  const rows = cases.map((item, i) => {
    assert.equal(item.id, results[i].id)
    return score(item, results[i].actual)
  })
  const group = filter => {
    const selected = rows.filter(filter)
    return {
      n: selected.length, states: counts(selected),
      correct: count(selected, row => row.correct),
      misses: ids(selected, row => !row.correct),
      invalidCitations: ids(selected, row => row.state === row.expectedState && row.cited === false)
    }
  }
  return {
    n: rows.length, states: counts(rows),
    positives: group(row => row.expectedState === 'met'),
    negatives: group(row => row.expectedState !== 'met'),
    withdrawals: group(row => row.expectedState === 'counter'),
    falsePositives: ids(rows, row => row.falsePositive),
    errors: ids(rows, row => row.state === 'invalid')
  }
}
function save(fd, data) {
  try {
    writeFileSync(fd, JSON.stringify(data, null, 2) + '\n')
  } finally {
    closeSync(fd)
  }
}
async function run(modulePath, label, output) {
  const moduleUrl = pathToFileURL(resolve(modulePath))
  const moduleSha256 = sha(readFileSync(moduleUrl))
  const loaded = await import(moduleUrl.href)
  const assess = loaded.assessCondition ?? loaded.default?.assessCondition
  assert.equal(typeof assess, 'function')
  // Reserve the output before calling the module so a rerun cannot replace first observations.
  const fd = openSync(output, 'wx')
  const startedAt = new Date().toISOString()
  const results = cases.map(item => {
    const { productId, records, preference, gap } = structuredClone(item.input)
    try {
      const actual = assess(productId, records, preference, gap)
      return { id: item.id, actual: structuredClone(actual) ?? null, score: score(item, actual) }
    } catch (error) {
      return { id: item.id, error: String(error), score: score(item, null) }
    }
  })
  const summary = summarize(results)
  save(fd, {
    label, frozenAt, casesSha256, runnerSha256, moduleSha256, node: process.version,
    startedAt, finishedAt: new Date().toISOString(), summary, results
  })
  console.log(JSON.stringify({ label, summary }, null, 2))
  if (summary.errors.length) process.exitCode = 1
}
function verify(path) {
  const file = readFileSync(path)
  const data = JSON.parse(file)
  assert.equal(data.casesSha256, casesSha256)
  assert.equal(data.runnerSha256, runnerSha256)
  const summary = summarize(data.results)
  assert.deepEqual(summary, data.summary)
  return { label: data.label, reportSha256: sha(file), summary }
}
function compare(basePath, candidatePath, output) {
  const base = verify(basePath)
  const candidate = verify(candidatePath)
  const old = base.summary
  const now = candidate.summary
  const checks = {
    complete: old.errors.length === 0 && now.errors.length === 0,
    positives: now.positives.correct * 4 >= now.positives.n * 3,
    noDecline: now.positives.correct >= old.positives.correct,
    noFalsePositives: now.falsePositives.length === 0,
    withdrawals: now.withdrawals.correct * 4 >= now.withdrawals.n * 3
  }
  const passed = Object.values(checks).every(Boolean)
  save(openSync(output, 'wx'), { frozenAt, casesSha256, runnerSha256, base, candidate, checks, passed })
  console.log(JSON.stringify({ checks, passed }, null, 2))
  if (!passed) process.exitCode = 1
}
const [operation, first, second, output, ...extra] = process.argv.slice(2)
if (!first || !second || !output || extra.length || !['run', 'compare'].includes(operation)) {
  throw new Error('用法为 run <模块路径> <版本标识> <新文件> 或 compare <旧版结果> <候选结果> <新文件>')
}
if (operation === 'run') await run(first, second, output)
else compare(first, second, output)
