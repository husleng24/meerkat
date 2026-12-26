import { expect, it } from 'vitest'
import { assessCondition } from '../src/core/domain/recheck'
import type { ReleaseObservation } from '../src/core/domain/product'

// Second unseen synthetic sample. Only the public input and output contract is used.
const serverSkills = 'Skills from MCP servers are now generally available.'
const subscriptions = 'Subscribing to events from MCP servers is now generally available.'
const repo = 'https://github.com/anthropics/claude-code/releases/tag/'
const version = 'v9.3.75'
const now = Date.UTC(2026, 9, 2)

interface Case {
  label: string
  text: string
  pass: boolean
  events?: boolean
  gap?: boolean
  change?: Partial<ReleaseObservation>
  environment?: string
  requirement?: string
}

const samples: Case[] = [
  { label: '正式公告后附使用说明', text: serverSkills + '\nRead the setup guide to get started.', pass: true },
  { label: '发布说明列表中的事件订阅', text: '- Improved terminal display.\n- ' + subscriptions, events: true, pass: true },
  { label: '同次发布有两项公告，用户关心事件', text: serverSkills + '\n' + subscriptions, events: true, pass: true },
  { label: '全大写的正式公告', text: serverSkills.toUpperCase(), pass: true },
  { label: '明确说明已正式开放的中文技能公告', text: '来自 MCP 服务器的技能现已正式开放。', pass: true },
  { label: '下一步才会开放事件订阅', text: 'Subscribing to events from MCP servers will be generally available after the next rollout.', events: true, pass: false },
  { label: '事件订阅的试验范围扩大，正式开放仅指技能', text: 'Expanded the preview for subscribing to events from MCP servers.\n' + serverSkills, events: true, pass: false },
  { label: '公告是预发布记录，用户关心技能', text: serverSkills, change: { phase: 'prerelease' }, pass: false },
  { label: '同仓库的问题单不构成正式发布记录', text: subscriptions, events: true,
    change: { url: 'https://github.com/anthropics/claude-code/issues/3808' }, pass: false },
  { label: '用户还要求企业网关兼容', text: serverSkills, requirement: '企业网关无须变更现有证书', pass: false },
  { label: '未核实服务器版本和部署环境', text: subscriptions, events: true, environment: '离线 Linux 容器', pass: false },
  { label: '事件公告之后的检查尚不完整', text: subscriptions, events: true, gap: true, pass: false },
  { label: '正式版公告缺正文，仅标题宣称新功能', text: '', change: { title: serverSkills }, pass: false },
  { label: '原文明确否定技能已经开放', text: 'Correction: skills from MCP servers are not generally available yet.', pass: false },
  { label: '官方链接指向其他产品仓库', text: serverSkills,
    change: { url: 'https://github.com/openai/codex/releases/tag/' + version }, pass: false }
]

it.each(samples)('第二组留出 · $label · 预期满足 $pass', ({ text, pass, events, gap, change, environment, requirement }) => {
  const evidence: ReleaseObservation = {
    releaseId: '9075', tag: version, title: '9.3.75', summary: text, phase: 'stable', url: repo + version,
    publishedAt: now, revisedAt: now + 1, observedAt: now + 2, lastObservedAt: now + 2, ...change
  }
  const status = assessCondition('claude-code', [evidence], {
    condition: events ? 'mcp-events' : 'mcp-skills', requirement: requirement ?? '',
    version: '', environment: environment ?? ''
  }, gap ?? false)
  expect(status.state === 'met').toBe(pass)
})
