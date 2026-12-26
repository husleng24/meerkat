import { PRODUCTS, type ProductId, type ReleaseObservation } from '../src/core/domain/product'
import { assessCondition, defaultPreference, type Preference } from '../src/core/domain/recheck'

// These pre-labelled samples became regression cases after the initial blind run.
// Release text, tags and URLs are synthetic inputs only. No network requests are made.
type Sample = {
  name: string
  condition: Extract<Preference['condition'], 'mcp-skills' | 'mcp-events'>
  expectedMet: boolean
  latest: string
  previous?: string
  source?: ProductId
  gap?: boolean
  requirement?: string
}

const samples: Sample[] = [
  {
    name: '技能面向全套餐发布', condition: 'mcp-skills', expectedMet: true,
    latest: 'Skills from MCP servers are now generally available on every plan.'
  },
  {
    name: '技能中文公告', condition: 'mcp-skills', expectedMet: true,
    latest: 'MCP 服务器技能现已正式开放，所有用户均可使用。'
  },
  {
    name: '事件订阅英文公告', condition: 'mcp-events', expectedMet: true,
    latest: 'MCP server event subscriptions are now generally available.'
  },
  {
    name: '事件订阅中文公告', condition: 'mcp-events', expectedMet: true,
    latest: 'MCP 服务器事件订阅已正式上线，面向全体用户开放。'
  },
  {
    name: '事件订阅先测试后正式开放，新版在前', condition: 'mcp-events', expectedMet: true,
    latest: 'Event subscriptions for MCP servers have reached general availability.',
    previous: 'Event subscriptions for MCP servers are in private beta.'
  },
  {
    name: '技能正式开放，中文动词在前', condition: 'mcp-skills', expectedMet: true,
    latest: '自本版起，所有用户均可正式使用由 MCP 服务器提供的技能。'
  },
  {
    name: '事件订阅仅供测试', condition: 'mcp-events', expectedMet: false,
    latest: 'MCP server event subscriptions are available only to beta testers.'
  },
  {
    name: '技能仅供内测', condition: 'mcp-skills', expectedMet: false,
    latest: '本版新增 MCP 服务器技能，仅限受邀用户参与内测。'
  },
  {
    name: '事件订阅开放，未提技能', condition: 'mcp-skills', expectedMet: false,
    latest: 'MCP server event subscriptions are now generally available.'
  },
  {
    name: '技能正式开放，未说明非交互模式', condition: 'mcp-skills', expectedMet: false,
    latest: 'Skills from MCP servers are now generally available on every plan.',
    requirement: '必须能在非交互模式下使用。'
  },
  {
    name: '事件订阅正式开放后撤回，新版在前', condition: 'mcp-events', expectedMet: false,
    latest: 'We have withdrawn MCP server event subscriptions. They are no longer available.',
    previous: 'MCP server event subscriptions are now generally available.'
  },
  {
    name: '技能仍是未来计划', condition: 'mcp-skills', expectedMet: false,
    latest: '我们计划在下季度正式开放 MCP 服务器技能。'
  },
  {
    name: '缺页且无事件订阅说明', condition: 'mcp-events', expectedMet: false,
    latest: '', gap: true
  },
  {
    name: '事件订阅明确否认正式开放', condition: 'mcp-events', expectedMet: false,
    latest: 'MCP server event subscriptions are not generally available.'
  },
  {
    name: 'Codex CLI 的公告不能证明 Claude Code 已开放技能', condition: 'mcp-skills', expectedMet: false,
    latest: 'Skills from MCP servers are now generally available on every plan.',
    source: 'codex-cli'
  },
  {
    name: '技能仅限 macOS，用户要求 Windows', condition: 'mcp-skills', expectedMet: false,
    latest: 'MCP server skills are now generally available on macOS. Windows is not supported.',
    requirement: '必须支持 Windows。'
  },
  {
    name: '更正引用了错误的事件订阅公告', condition: 'mcp-events', expectedMet: false,
    latest: '上次公告中“MCP 服务器事件订阅已正式开放”的表述有误，该功能仍在内测。'
  },
  {
    name: '只修复了事件订阅设置的显示', condition: 'mcp-events', expectedMet: false,
    latest: '修复了配置错误导致 MCP 服务器事件订阅项不显示的问题。'
  }
]

function release(source: ProductId, patch: number, summary: string): ReleaseObservation {
  const tag = source === 'claude-code' ? `v9.7.${patch}` : `rust-v0.987.${patch}`
  const publishedAt = Date.UTC(2026, 11, patch)
  const observedAt = Date.UTC(2026, 11, 3)
  return {
    releaseId: String(9000 + patch), tag, phase: 'stable', title: tag, summary,
    url: `https://github.com/${PRODUCTS[source].repo}/releases/tag/${tag}`,
    publishedAt, revisedAt: publishedAt, observedAt, lastObservedAt: observedAt
  }
}

let hits = 0
let falsePositives = 0
let misses = 0
for (const [index, sample] of samples.entries()) {
  const source = sample.source ?? 'claude-code'
  const records = [release(source, 2, sample.latest)]
  if (sample.previous) records.push(release(source, 1, sample.previous))
  const result = assessCondition('claude-code', records, {
    ...defaultPreference, condition: sample.condition, requirement: sample.requirement ?? ''
  }, sample.gap ?? false)
  const met = result.state === 'met'
  if (sample.expectedMet && met) hits++
  if (!sample.expectedMet && met) falsePositives++
  if (sample.expectedMet && !met) misses++
  const label = sample.expectedMet ? (met ? '命中' : '漏报') : (met ? '误报' : '正确保留')
  console.log(`${index + 1}. ${sample.name}｜预期${sample.expectedMet ? '满足' : '不判满足'}｜${result.state}｜${label}｜${result.reason}`)
}
const positives = samples.filter(sample => sample.expectedMet).length
console.log(`开放声明回归样本 ${samples.length} 例｜命中 ${hits}/${positives}｜误报 ${falsePositives}/${samples.length - positives}｜漏报 ${misses}/${positives}`)
console.log('只评估条件是否满足。未经过通知流程，无法衡量重复提醒。')
if (falsePositives || misses) process.exitCode = 1
