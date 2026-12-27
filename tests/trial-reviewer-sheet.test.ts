import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, expect, it } from 'vitest'
import { drawWeek } from '../scripts/trial/audit'
import { prepareAuditExample } from '../scripts/trial/audit-example'
import { reviewCode, reviewerSheet } from '../scripts/trial/reviewer-sheet'
import { createStore } from '../src/adapters/store-sqlite/store'

const proof = '0123456789abcdef0123456789abcdef'
const samples: NonNullable<ReturnType<typeof drawWeek>['material']>[] = []
const privateValues: string[] = []

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-sheet-'))
  try {
    const home = join(dir, '合成')
    prepareAuditExample(home)
    const { weeks, replayAt, items, ...plan } = JSON.parse(readFileSync(join(home, 'plan.json'), 'utf8'))
    privateValues.push(home, plan.scope, plan.seed, ...items.map((item: { id: string }) => item.id))
    const store = createStore(join(home, 'isolated.db'), { readOnly: true })
    try {
      for (const item of items.slice(0, 4)) {
        const { material } = drawWeek(store, { ...plan, ...weeks[0], items: [item] }, Date.parse(replayAt))
        samples.push(JSON.parse(JSON.stringify(material)))
      }
    } finally { store.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

it('仅凭冻结材料生成单项纯文本，保留当地周界、启停与待查问题，核对代号不含完整摘要', () => {
  expect(reviewCode(proof)).toBe('0123456789ab')
  for (const sample of samples) {
    const text = reviewerSheet(sample, proof)
    expect(text).toContain('核对代号 0123456789ab')
    expect(text).toContain('Asia/Shanghai')
    expect(text).toContain('2027-01-04 00:00')
    expect(text).toContain('2027-01-11 00:00')
    expect(text).toContain('不含')
    expect(text).toMatch(/周初.*跟踪/)
    expect(text).toContain('待查问题')
    expect(text).toContain('？')
    expect(text).toContain(sample.source)
    for (const { day } of sample.days) expect(text).toContain(day)
    for (const value of [...privateValues, proof]) expect(text).not.toContain(value)
    expect(text).not.toMatch(/合成|私密|复核密钥|原文内文|候选|选中|study\d|\.db|batchId|independent|manual|无进展|源缺失|<[^>]+>/)
    expect(text.endsWith('\n')).toBe(true)
  }
})

it('核对预发布、开启前的正式版、两次 503 和整周未检查，各保留本项证据', () => {
  const [preview, old, failures, empty] = samples.map(sample => reviewerSheet(sample, proof))
  expect(preview).toContain('Codex CLI')
  expect(preview).toContain('预发布')
  expect(preview).toContain('2027-01-04 09:00')
  expect(preview).toContain('https://github.com/openai/codex/releases/tag/rust-v0.180.0-alpha.3')
  expect(preview).not.toMatch(/Claude Code|anthropics|503/)
  expect(old).toContain('Claude Code')
  expect(old).toContain('正式版')
  expect(old).toContain('开启前')
  expect(old).toContain('2027-01-02 00:00')
  expect(old).toContain('https://github.com/anthropics/claude-code/releases/tag/v2.1.349')
  expect(old).not.toMatch(/Codex CLI|openai|v2\.1\.353/)
  expect(failures.match(/HTTP 503/g)).toHaveLength(2)
  expect(failures).toContain('2027-01-05 09:00')
  expect(failures).toContain('2027-01-10 09:00')
  expect(failures).not.toContain('/tag/')
  expect(empty.match(/^2027-01-\d\d .*未检查/gm)).toHaveLength(7)
  expect(empty).not.toMatch(/\/tag\/|检查完整|本次未发现/)
})

it('按本地日期列出启停、跨周批次及未展示记录，不因缺少原文推断结论', () => {
  const sample = structuredClone(samples[0])
  sample.changes = [
    { at: Date.parse('2027-01-04T02:00:00Z'), status: 'paused' },
    { at: Date.parse('2027-01-09T17:00:00Z'), status: 'active' }
  ]
  for (const day of sample.days.slice(1, 6)) day.status = 'inactive'
  sample.checks[0].batchId = sample.checks[0].verifiedAt = Date.parse('2027-01-03T15:59:00Z')
  sample.checks[0].omitted = 2
  const text = reviewerSheet(sample, proof)
  expect(text).toMatch(/2027-01-04 09:00.*\n(?:.*\n)*.*2027-01-04 10:00.*暂停/)
  expect(text).toMatch(/2027-01-08 .*未跟踪/)
  expect(text).toMatch(/2027-01-10 01:00.*跟踪中/)
  expect(text).toContain('2027-01-03 23:59')
  expect(text).toMatch(/未展示.*2 条/)
})

it('夏令时周按当地日历归属，保留组合缺口和最近完整检查时间', () => {
  const sample = structuredClone(samples[3])
  sample.zone = 'America/New_York'
  sample.start = '2027-03-08'
  sample.next = '2027-03-15'
  sample.days.forEach((row, i) => { row.day = '2027-03-' + String(i + 8).padStart(2, '0') })
  sample.days[6] = { day: '2027-03-14', status: 'checked', count: 1 }
  const gap = '发布列表检查不完整（HTTP 503）。历史回查不完整（HTTP 404）。最新正式发布时间待核，暂缓新版提醒'
  const since = Date.parse('2027-03-14T06:59:00Z')
  const at = Date.parse('2027-03-15T03:59:00Z')
  sample.checks = [{ ...samples[2].checks[0], at, batchId: at, since, verifiedAt: since, gap }]
  const text = reviewerSheet(sample, proof)
  expect(text).toContain('2027-03-14 23:59')
  expect(text).toContain('最近完整检查 2027-03-14 01:59')
  expect(text).toContain(gap)
  sample.checks[0].at += 60_000
  expect(() => reviewerSheet(sample, proof)).toThrow()
})

it('拒绝错配的日期、时区、状态、缺口、私密文本与非官方标签及链接，错误不回显输入', () => {
  const secret = '私密标记'
  const a = samples[0], check = a.checks[0], ref = check.releases[0]
  const changeCheck = (overrides: object) => ({ ...a, checks: [{ ...check, ...overrides }] })
  const changeRef = (overrides: object) => changeCheck({ releases: [{ ...ref, ...overrides }] })
  const forged = [
    undefined, { ...a, topic: secret }, { ...a, instructions: secret }, { ...a, source: a.source + '?' + secret },
    { ...a, zone: secret }, { ...a, zone: 'Asia/Unknown' }, { ...a, start: '2027-01-05' }, { ...a, next: '2027-01-12' },
    { ...a, initial: secret }, { ...a, changes: [{ at: 0, status: 'paused' }] },
    { ...a, days: a.days.slice(1) }, { ...a, days: a.days.toReversed() }, { ...a, checks: [] },
    changeCheck({ reason: secret }), changeCheck({ reason: '本次未能完整核实' }),
    changeCheck({ ...samples[2].checks[0], at: check.at, gap: secret }),
    changeCheck({ ...samples[2].checks[0], at: check.at, gap: 'Claude Code 官方发布源采集失败（HTTP 503），请重新检查主题' }),
    changeCheck({ complete: false }), changeCheck({ verifiedAt: undefined }),
    changeCheck({ at: Date.parse('2027-01-10T16:00:00Z') }), changeCheck({ omitted: -1 }),
    changeRef({ stage: secret }), changeRef({ stage: '正式版', publishedAt: undefined }),
    changeRef({ quote: secret }), changeRef({ url: ref.url + '#' + secret }),
    changeRef({ url: ref.url.replace('github.com', 'github.com.example') }),
    changeRef({ tag: 'v1.0', url: a.source + '/tag/v1.0' }),
    changeRef({ tag: secret, url: a.source + '/tag/' + secret })
  ]
  for (const sample of forged) expect(() => reviewerSheet(sample, proof)).toThrow(/^无法核实本周核对材料$/)
  for (const bad of [secret, proof.slice(1), proof.toUpperCase(), proof + '\n']) {
    expect(() => reviewCode(bad)).toThrow()
    expect(() => reviewerSheet(a, bad)).toThrow()
  }
})
