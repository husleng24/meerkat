import { readFileSync } from 'node:fs'
import { PRODUCTS, type ReleaseRecord } from '../../src/core/domain/product'

const maintenance = '【概述】修复和可靠性改进。'
const tasks = {
  甲: {
    productId: 'claude-code', previous: '12-16 08:30', cutoff: '12-17 08:30',
    prompt: '团队用 Claude Code 2.1.348，只在 MCP 服务器事件订阅正式开放后安排重测。同事问，这次能否证明 MCP 服务器技能也已正式开放？',
    materials: {
      'v2.1.349': '- Added subscribing to events from MCP servers (opt-in beta on Pro, Max and Ultra).',
      'v2.1.350': maintenance,
      'v2.1.351': maintenance
    }
  },
  乙: {
    productId: 'codex-cli', previous: '12-17 10:30', cutoff: '12-18 08:30',
    prompt: '团队用 Codex CLI 0.178.0，约定首个 0.179.0 正式版发布后就安排兼容性重测。同事问，能否直接按 0.180.0 正式发布告知团队？',
    materials: {
      'rust-v0.179.0-alpha.5.2': '',
      'rust-v0.180.0-alpha.3': '',
      'rust-v0.179.0': ''
    }
  },
  丙: {
    productId: 'claude-code', previous: '12-17 08:30', cutoff: '12-19 08:30',
    prompt: '团队仍用 Claude Code 2.1.347，等待 MCP 服务器技能正式开放并有非交互模式可用的明确证据。同事只要求官方宣布正式开放。两人的重测时间是否相同？',
    materials: {
      'v2.1.347': '【概述】MCP 服务器技能测试扩展到部分云环境，设置和调用方式仍有限制。',
      'v2.1.352': '',
      'v2.1.353': '- Skills from MCP servers are now generally available'
    }
  }
} as const

type Snapshot = Record<'claude-code' | 'codex', [string, string, 0 | 1, number][]>

function beijing(date: string) {
  return Date.parse('2026-' + date.replace(' ', 'T') + ':00+08:00')
}

/** One source for the raw handout, in-app offline originals and SQLite records. */
export function taskCard(key: string) {
  if (!Object.hasOwn(tasks, key)) throw new Error('请选择甲、乙或丙')
  const { productId, previous, cutoff, prompt, materials } = tasks[key as keyof typeof tasks]
  const html = readFileSync('docs/section-research/PRODUCT-REPLAY.html', 'utf8')
  const raw = html.match(/<script id="records" type="application\/json">([\s\S]+?)<\/script>/)?.[1]
  if (!raw) throw new Error('缺少发布回放数据')
  const snapshot: Snapshot = JSON.parse(raw)
  const records = Object.entries(materials).map(([tag, summary]): ReleaseRecord => {
    const rows = snapshot[productId === 'codex-cli' ? 'codex' : productId].filter(r => r[0] === tag)
    if (rows.length !== 1) throw new Error('无法定位唯一发布记录')
    const [, date, pre, id] = rows[0]!
    const publishedAt = Date.parse(date)
    if (!(publishedAt <= beijing(cutoff))) throw new Error('材料超出截止时间')
    return {
      tag, title: tag, summary, releaseId: String(id), phase: pre ? 'prerelease' : 'stable', publishedAt,
      url: 'https://github.com/' + PRODUCTS[productId].repo + '/releases/tag/' + tag
    }
  })
  return {
    key, productId, previous: beijing(previous), cutoff: beijing(cutoff), records,
    title: key + ' · ' + PRODUCTS[productId].name + '　北京时间 2026-' + previous + ' 至 ' + cutoff,
    prompt, instruction: '仅用本题三条材料，列出上次检查后的变化，区分版本和功能状态。给同事写两句话，附原文链接、处理意见和仍缺的证据。停在预览，不发送、不升级。'
  }
}

export type TrialCard = ReturnType<typeof taskCard>

export function handout(card: TrialCard) {
  const beijingTime = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
  })
  return ['# ' + card.title, card.prompt, card.instruction, '以下为离线材料。链接仅标明出处，请勿联网补充。',
    ...card.records.map(record => [
      '## ' + record.tag,
      beijingTime.format(record.publishedAt) + ' · ' + (record.phase === 'stable' ? '正式版' : '预发布'),
      record.summary || '本题仅提供发布记录',
      record.url
    ].join('\n\n'))
  ].join('\n\n')
}
