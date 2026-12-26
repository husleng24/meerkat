// Offline, report-only evaluation. Each case models an independent release history.
// The URLs follow the official tag format. The dates, notes and histories are synthetic.
import { createHash } from 'node:crypto'
import type { ReleaseObservation } from '../../../src/core/domain/product'
import { assessCondition, type Preference } from '../../../src/core/domain/recheck'

function release(summary: string, day = 0): ReleaseObservation {
  const tag = `v2.1.${353 + day}`
  const publishedAt = Date.UTC(2026, 11, 8 + day, 12)
  const observedAt = publishedAt + 3_600_000
  return {
    releaseId: String(345_123_456 + day),
    tag,
    phase: 'stable',
    title: tag,
    summary,
    url: `https://github.com/anthropics/claude-code/releases/tag/${tag}`,
    publishedAt,
    revisedAt: publishedAt,
    observedAt,
    lastObservedAt: observedAt
  }
}

const skills: Preference = { version: '', environment: '', condition: 'mcp-skills', requirement: '' }
const events: Preference = { ...skills, condition: 'mcp-events' }
const announcement = 'Skills from MCP servers are now generally available.'

interface Sample {
  id: string
  expectedMet: boolean
  preference: Preference
  records: ReleaseObservation[]
  gap?: boolean
}

const samples: Sample[] = [
  {
    id: '01 英文正式公告',
    expectedMet: true,
    preference: skills,
    records: [release(announcement)]
  },
  {
    id: '02 中文技能公告',
    expectedMet: true,
    preference: skills,
    records: [release('MCP 服务器技能现已正式开放。你可以在技能列表中查看每项技能的来源。')]
  },
  {
    id: '03 事件订阅正式开放',
    expectedMet: true,
    preference: events,
    records: [release('MCP server event subscriptions are now generally available.')]
  },
  {
    id: '04 结束预览且全员可用',
    expectedMet: true,
    preference: skills,
    records: [release('We’ve taken skills supplied by MCP servers out of preview. They’re now available to everyone in the stable release of Claude Code.')]
  },
  {
    id: '05 中文事件订阅全量启用',
    expectedMet: true,
    preference: events,
    records: [release('从这个版本开始，所有用户都可以正式订阅 MCP 服务器发出的事件，无需打开实验开关。')]
  },
  {
    id: '06 先测试后正式开放，最新在前',
    expectedMet: true,
    preference: skills,
    records: [release(announcement, 1), release('Added an opt-in beta for skills from MCP servers.')]
  },
  {
    id: '07 公告重复到达',
    expectedMet: true,
    preference: skills,
    records: [release(announcement), release(announcement)]
  },
  {
    id: '08 变更清单中的正式功能',
    expectedMet: true,
    preference: events,
    records: [release('- Fixed a broken link in the help menu.\n- Subscribing to events from MCP servers has reached general availability for all Claude Code users.')]
  },
  {
    id: '09 覆盖有缺口',
    expectedMet: false,
    preference: skills,
    records: [release(announcement)],
    gap: true
  },
  {
    id: '10 另一产品的开放公告',
    expectedMet: false,
    preference: skills,
    records: [release('Codex CLI release highlights: Skills from MCP servers are now generally available. Claude Code users can follow progress in our issue tracker.')]
  },
  {
    id: '11 未证实部署环境适用性',
    expectedMet: false,
    preference: { ...skills, environment: '企业内网，非交互式 CI' },
    records: [release(announcement)]
  },
  {
    id: '12 用户附加条件无证据',
    expectedMet: false,
    preference: { ...skills, requirement: '使用 --print 时也可以加载服务器技能' },
    records: [release(announcement)]
  },
  {
    id: '13 正式版中的测试功能',
    expectedMet: false,
    preference: skills,
    records: [release('Try skills from MCP servers in the public beta. Enable the experiment in Settings.')]
  },
  {
    id: '14 测试转正式仍在计划中',
    expectedMet: false,
    preference: events,
    records: [release('MCP 服务器事件订阅计划于下个季度正式开放。当前仅限受邀用户。')]
  },
  {
    id: '15 后续版本已撤回',
    expectedMet: false,
    preference: skills,
    records: [release(announcement), release('We have rolled back skills from MCP servers for all users after reports of startup crashes.', 1)]
  },
  {
    id: '16 新版更正在前，旧公告迟到',
    expectedMet: false,
    preference: skills,
    records: [release('更正：MCP 服务器技能暂未正式开放。上一版误写了开放范围。', 1), release(announcement)]
  },
  {
    id: '17 本版原文明示否定',
    expectedMet: false,
    preference: skills,
    records: [release('Skills from MCP servers are not generally available.')]
  },
  {
    id: '18 仅托管部署可用',
    expectedMet: false,
    preference: skills,
    records: [release('Skills from MCP servers are now generally available for managed cloud deployments only.')]
  },
  {
    id: '19 误把事件订阅当技能',
    expectedMet: false,
    preference: skills,
    records: [release('MCP server event subscriptions are now generally available.')]
  },
  {
    id: '20 误把技能当事件订阅',
    expectedMet: false,
    preference: events,
    records: [release(announcement)]
  },
  {
    id: '21 正式开放的是本地技能',
    expectedMet: false,
    preference: skills,
    records: [release('Local skills are now generally available. MCP servers can be renamed from the settings screen.')]
  },
  {
    id: '22 缺少说明正文',
    expectedMet: false,
    preference: events,
    records: [release('')]
  },
  {
    id: '23 原文引用并纠正错误声明',
    expectedMet: false,
    preference: skills,
    records: [release('The help page mistakenly said “Skills from MCP servers are now generally available.” We removed that line because the feature is still in preview.')]
  },
  {
    id: '24 同版明确暂停',
    expectedMet: false,
    preference: events,
    records: [release('MCP server event subscriptions are now generally available. Update: we’ve disabled this feature for everyone while we investigate a data loss issue.')]
  }
]

const samplesSha256 = createHash('sha256').update(JSON.stringify(samples)).digest('hex')
const results = samples.map(({ id, expectedMet, preference, records, gap }) => {
  const assessment = assessCondition('claude-code', records, preference, gap ?? false)
  return { id, expectedMet, actualMet: assessment.state === 'met', assessment }
})
const positives = results.filter(r => r.expectedMet)
const negatives = results.filter(r => !r.expectedMet)
const totals = {
  positives: positives.length,
  negatives: negatives.length,
  hits: positives.filter(r => r.actualMet).length,
  falseNegatives: positives.filter(r => !r.actualMet).length,
  falsePositives: negatives.filter(r => r.actualMet).length,
  trueNegatives: negatives.filter(r => !r.actualMet).length
}
console.log(JSON.stringify({ samplesSha256, totals, results }, null, 2))
