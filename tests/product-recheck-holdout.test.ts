import { expect, it } from 'vitest'
import type { ProductId, ReleaseObservation } from '../src/core/domain/product'
import { assessCondition } from '../src/core/domain/recheck'

// Synthetic holdout. Fix the inputs and expected decisions before the first run.
// Neither the version numbers nor these sentences describe real releases.
const skills = 'Skills from MCP servers are now generally available.'
const events = 'Subscribing to events from MCP servers is now generally available.'
const claudeTags = 'https://github.com/anthropics/claude-code/releases/tag/'

function release(n: number, summary: string, override: Partial<ReleaseObservation> = {}): ReleaseObservation {
  const tag = 'v8.2.' + n
  const publishedAt = Date.UTC(2026, 4, 12, 3, n)
  const observedAt = publishedAt + 5_000
  return {
    releaseId: String(1200 + n), tag, phase: 'stable', publishedAt, revisedAt: publishedAt, observedAt,
    lastObservedAt: observedAt, title: tag, url: claudeTags + tag, summary, ...override
  }
}

type Preference = Parameters<typeof assessCondition>[2]
interface Sample {
  name: string
  met: boolean
  records: ReleaseObservation[]
  product?: ProductId
  gap?: boolean
  preference?: Partial<Preference>
}

const eventPreference = { condition: 'mcp-events' } as const
const cases: Sample[] = [
  { name: '技能从正式版说明中明确开放', records: [release(1, skills)], met: true },
  { name: '事件订阅单独宣布开放', records: [release(2, events)], preference: eventPreference, met: true },
  { name: '修复说明之前的独立公告仍有效', records: [release(3, skills), release(4, 'Reduced cold start latency.')], met: true },
  { name: '事件订阅与无关修复同批且逆序提供', records: [release(6, 'Fixed login.'), release(5, events)], preference: eventPreference, met: true },
  { name: '中文明确宣布技能正式可用', records: [release(7, 'MCP 服务器提供的技能现已正式可用。')], met: true },
  { name: '把技能开放句当成事件订阅证据', records: [release(8, skills)], preference: eventPreference, met: false },
  { name: '事件订阅开放与技能预览同时出现', records: [release(9, events + '\nSkills from MCP servers remain in preview.')], met: false },
  { name: '测试版公告用正式开放的措辞', records: [release(10, events, { phase: 'prerelease' })], preference: eventPreference, met: false },
  { name: '仓库正确但链接指向相邻标签', records: [release(11, skills, { url: claudeTags + 'v8.2.10' })], met: false },
  { name: '同名镜像仓库转贴公告', records: [release(12, skills, { url: 'https://github.com/mirror/claude-code/releases/tag/v8.2.12' })], met: false },
  { name: '另一工具原文出现相同措辞', product: 'codex-cli', records: [release(13, skills, {
    tag: 'rust-v8.2.13', title: 'rust-v8.2.13', url: 'https://github.com/openai/codex/releases/tag/rust-v8.2.13'
  })], met: false },
  { name: '检查缺页，已有部分正式证据', records: [release(14, skills)], gap: true, met: false },
  { name: '仅非交互运行', records: [release(15, skills)], preference: { environment: 'CI 中只用非交互模式' }, met: false },
  { name: '额外要求能离线使用', records: [release(16, events)], preference: { ...eventPreference, requirement: '断网后仍能订阅' }, met: false },
  { name: '用户目前只看版本', records: [release(17, skills)], preference: { condition: 'versions' }, met: false },
  { name: '自填条件含多个先决条件', records: [release(18, skills)], preference: { condition: 'custom', requirement: '支持私有代理和自签证书' }, met: false },
  { name: '尚未发布，只计划下月开放', records: [release(19, 'Skills from MCP servers may become generally available next month.')], met: false },
  { name: '修正错误提示文案时引用开放句', records: [release(20, 'Fixed a misleading message: “' + skills + '”')], met: false },
  { name: '先发布后明确撤回开放公告', records: [release(21, skills), release(22, 'We have withdrawn the general availability announcement for skills from MCP servers.')], met: false },
  { name: '仅开放给受邀测试者', records: [release(23, 'Subscribing to events from MCP servers is now available to invited beta testers.')], preference: eventPreference, met: false }
]

it.each(cases)('独立留出 · $name · 预期满足 $met', ({ met, product, records, preference, gap }) => {
  const assessment = assessCondition(product ?? 'claude-code', records, {
    version: '', environment: '', condition: 'mcp-skills', requirement: '', ...preference
  }, gap ?? false)
  expect(assessment.state === 'met').toBe(met)
})
