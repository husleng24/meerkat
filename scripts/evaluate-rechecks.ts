/** Fixed development set. Keep independent holdouts outside this file. */
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { startProduct, previewProduct } from '../src/app/product-watch'
import { recheckEvidence } from '../src/app/product-recheck'
import { refreshStories } from '../src/app/story-tracking'
import { PRODUCTS, type ProductId, type ReleaseRecord } from '../src/core/domain/product'
import { defaultPreference, type Assessment, type Preference } from '../src/core/domain/recheck'

const startedAt = Date.parse('2026-09-01T00:00:00Z')
const checkedAt = Date.parse('2026-12-21T00:30:00Z')
const skills = 'Skills from MCP servers are now generally available'
const events = 'Subscribing to events from MCP servers is now generally available.'
const beta = 'Skills from MCP servers are in beta.'
const against = 'Skills from MCP servers have been withdrawn.'
const eventBeta = '- Added subscribing to events from MCP servers (opt-in beta on Pro, Max and Ultra).'

function release(summary: string, n = 1, product: ProductId = 'claude-code'): ReleaseRecord {
  const tag = product === 'claude-code' ? 'v1.0.' + n : 'rust-v1.0.' + n
  return {
    tag, title: tag, summary, releaseId: String(n), phase: 'stable', publishedAt: startedAt + n * 1000,
    url: 'https://github.com/' + PRODUCTS[product].repo + '/releases/tag/' + tag
  }
}

// The IDs and timestamps come from the replay snapshot. 349 and 353 use original excerpts.
// Earlier beta changes and generic maintenance entries use descriptions from the product blueprint.
function official(patch: number, id: number, date: string, summary: string): ReleaseRecord {
  const tag = 'v2.1.' + patch
  return {
    tag, title: tag, summary, releaseId: String(id), phase: 'stable', publishedAt: Date.parse(date),
    url: 'https://github.com/anthropics/claude-code/releases/tag/' + tag
  }
}

const maintenance = 'Bug fixes and reliability improvements.'
export const officialExamples = {
  beta: official(332, 457391405, '2026-11-25T01:32:14Z', beta),
  fix: official(337, 469465747, '2026-12-04T19:25:32Z', 'Bug fix for skills from MCP servers in beta.'),
  cloud: official(347, 481973826, '2026-12-14T19:55:28Z', 'Beta support for skills from MCP servers expanded to some cloud environments.'),
  events: official(349, 484975428, '2026-12-16T18:15:07Z', eventBeta),
  patch: official(350, 485282831, '2026-12-16T19:45:09Z', maintenance),
  latest: official(351, 485550228, '2026-12-16T23:15:14Z', maintenance),
  ga: official(353, 488229910, '2026-12-18T20:34:55Z', '- ' + skills)
}

type Expected = Assessment['state']
interface Scenario extends Partial<Preference> {
  label: string
  records: ReleaseRecord[]
  expected: Expected
  product?: ProductId
  missing?: boolean
  silent?: boolean
  cited?: string
  quote?: string
}

function sample(label: string, text: string, expected: Expected, extra: Partial<Scenario> = {}): Scenario {
  return { label, records: [release(text)], expected, ...extra }
}

const event = { condition: 'mcp-events' } as const
const notes = officialExamples
const three = [notes.latest, notes.events, notes.patch]
const stable = release(skills)
const cases: Scenario[] = [
  { label: '官方技能测试', records: [notes.beta], expected: 'unknown' },
  { label: '官方修复并未转正', records: [notes.beta, notes.fix], expected: 'unknown' },
  { label: '云环境测试范围扩大', records: [notes.cloud], expected: 'unknown' },
  { label: '349–351 同批，技能未证实', records: three, expected: 'unknown' },
  { label: '349–351 同批，事件仍为测试', records: three, expected: 'unknown', ...event, cited: notes.events.tag },
  { label: '353 技能转正', records: [...three, notes.ga], expected: 'met', cited: notes.ga.tag },
  { label: '353 无法证明非交互', records: [notes.ga], environment: 'claude -p', expected: 'unknown' },
  { label: '353 不能证明事件转正', records: [notes.events, notes.ga], expected: 'unknown', ...event },
  { label: '353 不能证明套餐范围', records: [notes.ga], requirement: '免费套餐', expected: 'unknown' },
  { label: '353 正文命中但列表缺页', records: [notes.ga], missing: true, expected: 'unknown', silent: true },
  sample('没有正文', '', 'unknown'),
  sample('常规补丁', 'Reliability improvements.', 'unknown'),
  sample('仅预告', 'Skills from MCP servers will be generally available next month.', 'unknown'),
  sample('带有假设', 'If skills from MCP servers are now generally available, update your config.', 'unknown'),
  sample('明确否定', 'Skills from MCP servers are not generally available.', 'unknown'),
  sample('征求意见', 'Skills from MCP servers are now generally available?', 'unknown'),
  sample('英文测试', beta, 'unknown'),
  sample('中文内测', 'MCP 服务器技能开启内测。', 'unknown'),
  sample('仅特定套餐', skills + ' on enterprise plans only.', 'unknown'),
  sample('跨行测试限制', skills + '.\n  Only in private beta.', 'unknown'),
  sample('中文跨行测试限制', 'MCP 服务器技能现已正式开放。\n仅限内测名单。', 'unknown'),
  sample('仅 CLI 预览版', 'MCP 服务器技能现已正式开放，但仅在预览版可用。', 'unknown'),
  sample('技能声明不能证明事件', skills, 'unknown', event),
  sample('事件声明不能证明技能', events, 'unknown'),
  sample('技能服务端来源不同', 'Skills from local files are generally available.', 'unknown'),
  sample('第三方插件', 'Orbit says skills from MCP servers are now generally available.', 'unknown'),
  sample('同版存在冲突', '- ' + skills + '\n- ' + beta, 'unknown'),
  sample('非交互环境', skills, 'unknown', { environment: '非交互模式' }),
  sample('操作系统限制', events, 'unknown', { ...event, environment: 'Windows' }),
  sample('附加合规条件', skills, 'unknown', { requirement: '可完全离线使用' }),
  sample('自定义条件', skills, 'manual', { condition: 'custom', requirement: '已开放给全部租户' }),
  sample('用户未开启条件复核', skills, 'none', { condition: 'versions' }),
  { label: '另一产品同句', product: 'codex-cli', records: [release(skills, 1, 'codex-cli')], expected: 'manual' },
  { label: 'Codex 事件同句', product: 'codex-cli', records: [release(events, 1, 'codex-cli')], ...event, expected: 'manual' },
  { label: '预发布写有正式声明', records: [{ ...stable, phase: 'prerelease' }], expected: 'unknown', silent: true },
  { label: '日期不明', records: [{ ...stable, publishedAt: undefined }], expected: 'unknown', silent: true },
  { label: '日期在未来', records: [{ ...stable, publishedAt: checkedAt + 60_000 }], expected: 'unknown', silent: true },
  { label: '撤回该版', records: [release('This release has been withdrawn.\n- ' + skills)], expected: 'unknown', silent: true },
  { label: '更正公告', records: [{ ...stable, title: 'Correction: incorrect release notes' }], expected: 'unknown' },
  { label: '二版同一时间', records: [stable, { ...release(beta, 2), publishedAt: stable.publishedAt }], expected: 'unknown', silent: true },
  sample('官方措辞', skills, 'met'),
  sample('英文声明有句号', 'Skills from MCP servers are generally available.', 'met'),
  sample('中文技能', 'MCP 服务器技能正式开放。', 'met'),
  sample('中文技能含提供方', '* MCP 服务器提供的技能现已正式可用！', 'met'),
  sample('事件英文', '- ' + events, 'met', event),
  sample('事件中文', 'MCP 服务器事件订阅已正式开放。', 'met', event),
  sample('功能各自转正', '- ' + events + '\n- ' + skills, 'met', event),
  sample('同篇发布不同功能', '- ' + skills + '\n' + eventBeta, 'met'),
  { label: '先测试后正式', records: [release(beta), release(skills, 2)], expected: 'met', cited: 'v1.0.2' },
  { label: '乱序且后续只有补丁', records: [release('Fixes.', 3), release(skills, 2), release(beta)], expected: 'met', cited: 'v1.0.2' },
  { label: '重复记录不新增提醒', records: [stable, stable], expected: 'met' },
  { label: '迟到旧版不能覆盖最新测试状态', records: [release(beta, 2), stable], expected: 'unknown', cited: 'v1.0.2' },
  sample('英文反证', against, 'counter', { quote: 'withdrawn' }),
  sample('中文反证', 'MCP 服务器事件订阅已停止提供。', 'counter', { ...event, quote: '停止提供' }),
  sample('同版反证优先且引对句子', '- ' + skills + '.\n- ' + against, 'counter', { quote: 'withdrawn' }),
  { label: '乱序撤回功能', records: [release(against, 2), stable], expected: 'counter', cited: 'v1.0.2', quote: 'withdrawn' }
]

export { cases as recheckCases, startedAt, checkedAt }

function check(s: Scenario, index: number) {
  const store = createMemoryStore()
  try {
    const productId = s.product ?? 'claude-code'
    const target = { topicId: 'ai', productId }
    const { token } = previewProduct(store, target, startedAt)
    const started = startProduct(store, { ...target, token }, startedAt)
    if (!started.ok) throw new Error(started.error)
    const id = started.storyId
    store.rechecks.configure(id, {
      ...defaultPreference, condition: s.condition ?? 'mcp-skills',
      version: s.version ?? '', environment: s.environment ?? '', requirement: s.requirement ?? ''
    })
    const source = store.sources.list()[0]!
    function run(now: number) {
      store.stories.recordReleases(productId, { records: s.records, warning: s.missing ? '缺页' : undefined }, now, now)
      const [result] = refreshStories(store, { topicId: target.topicId, now, observedAt: now, itemIds: [],
        sourceStats: [{ sourceId: source.id, name: source.name, ok: true }] })
      return !!result?.reminder
    }
    const alerted = run(checkedAt)
    const assessment = recheckEvidence(store, id)!.assessment
    const duplicate = run(checkedAt + 1)
    const repeated = recheckEvidence(store, id)!.assessment
    const { state: actual, evidence } = assessment
    const cited = evidence?.tag
    const evidenceOk = (!s.cited || cited === s.cited) && (!s.quote || !!evidence?.quote.includes(s.quote)) &&
      (actual !== 'met' || !!evidence && s.records.some(row => row.url === evidence.url && row.summary.includes(evidence.quote)))
    const passed = actual === s.expected && repeated.state === s.expected && evidenceOk && alerted === !s.silent && !duplicate
    return { id: index + 1, label: s.label, expected: s.expected, actual, cited, evidenceOk, expectedAlert: !s.silent,
      alerted, duplicate, repeated: repeated.state, passed }
  } finally {
    store.close()
  }
}

export function evaluateRechecks() {
  const rows = cases.map(check)
  const positives = rows.filter(row => row.expected === 'met')
  const negatives = rows.filter(row => row.expected !== 'met')
  const metrics = {
    total: rows.length, correct: rows.filter(row => row.passed).length,
    positives: positives.length, negatives: negatives.length,
    hits: positives.filter(row => row.actual === 'met').length,
    misses: positives.filter(row => row.actual !== 'met').length,
    falsePositives: negatives.filter(row => row.actual === 'met' || row.repeated === 'met').length,
    expectedAlerts: rows.filter(row => row.expectedAlert).length,
    alertHits: rows.filter(row => row.expectedAlert && row.alerted).length,
    extraAlerts: rows.filter(row => !row.expectedAlert && row.alerted).length,
    duplicates: rows.filter(row => row.duplicate).length
  }
  return { rows, metrics }
}

if (require.main === module) {
  const { rows, metrics: m } = evaluateRechecks()
  console.table(rows.map(r => ({
    编号: r.id, 情形: r.label, 预期: r.expected, 实际: r.actual, 依据: r.cited ?? '无', 证据一致: r.evidenceOk,
    预期提醒: r.expectedAlert, 实际提醒: r.alerted, 重复提醒: r.duplicate, 重查结论: r.repeated, 通过: r.passed
  })))
  console.log(`固定集通过 ${m.correct}/${m.total}，条件命中 ${m.hits}/${m.positives}，漏判 ${m.misses}/${m.positives}，误判满足 ${m.falsePositives}/${m.negatives}`)
  console.log(`产品提醒命中 ${m.alertHits}/${m.expectedAlerts}，漏报 ${m.expectedAlerts - m.alertHits}/${m.expectedAlerts}，误报 ${m.extraAlerts}/${m.total - m.expectedAlerts}，重复 ${m.duplicates}/${m.total}`)
  if (m.correct !== m.total) process.exitCode = 1
}
