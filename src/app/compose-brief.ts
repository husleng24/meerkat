/**
 * 用例：生成一份简报。
 *
 * 模型稿先核验全文链接，再按阅读页的卡片语法确认正文和实际引用。
 * 来源健康度、耗时和精选条数由程序追加。
 *
 * 还有一条降级路径：没有 key 或模型失败时，仍产出"仅聚合"简报——
 * 没有模型也要能用，这是产品的一等形态（ADR-5），不是容错补丁。
 */
import type { BriefKind, Bucket, DraftAttempt, Item, SelectionPolicy } from '../core/domain/types'
import { BUCKETS, BUCKET_LABEL, DRAFT_FAILURE_LABEL } from '../core/domain/types'
import type { ComposeInput, Composer, TokenUsage } from '../core/ports/composer'
import { briefDay, briefTitle } from './brief-identity'
import { citedItemIds, scanLinks } from './brief-selection'
import { parseBrief, type BriefItem as BriefCard } from './parse-brief'

/** 给模型看的板块名（比内部 label 短，减少 token 且更接近简报里的实际写法） */
export const PROMPT_BUCKET_LABEL: Record<Bucket, string> = {
  product: '① 模型与产品',
  agent: '② Agent 与工程',
  business: '③ 商业与资本',
  research: '④ 研究与论文',
  infra: '⑤ 算力与本地',
  policy: '⑥ 政策与安全',
  opinion: '⑦ 观点与弱信号',
  video: '⑧ 视频与播客',
  community: '⑨ 社区热议'
}

interface Contributor {
  name: string
  n: number
}

export interface BriefSourceStats extends Contributor {
  sourceId?: string
  ok: boolean
  note: string
}

export type BriefSources =
  | { sourceStats: BriefSourceStats[]; elapsedMs?: number }
  | { contributors: Contributor[] }

export type BriefCoverage = { sourceCount: number; failedSources: number } | { reusedSources: number }

export function coverageOf(input: BriefSources): BriefCoverage {
  if ('contributors' in input) return { reusedSources: input.contributors.length }
  return { sourceCount: input.sourceStats.length, failedSources: input.sourceStats.filter(s => !s.ok).length }
}

export function reuseNotice(sources: number, candidates: number) {
  return `复用 ${sources} 个来源的 ${candidates} 条本地素材，未重新抓取，当前覆盖情况未知`
}

function windowLabel(ctx: ComposeBriefContext) {
  return `${'contributors' in ctx ? '回看' : '覆盖'}最近 ${ctx.windowHours} 小时`
}

export type ComposeBriefContext = BriefSources & {
  now: number
  windowHours: number
  dateLabel: string
  weekday: string
  /** 主题名：决定标题与降级稿归属（多主题下不能写死「AI 简报」） */
  topicName: string
  /** 这个主题的编辑重点；只影响选题与解读，不改变简报格式 */
  editorialFocus?: string
  /** 选材策略：影响目标条数与板块提示 */
  policy: SelectionPolicy
}

export interface BriefItem extends Item {
  sourceName: string
}

export interface LinkCheck {
  good: number
  total: number
  rate: number
  bad: string[]
  passed: boolean
}

export interface BriefOutcome {
  kind: BriefKind
  markdown: string
  citedIds: string[]
  attempt?: DraftAttempt
  /** 存在时只准本地回退，禁止替换旧稿、回填已推送或对外发送。 */
  rejection?: string
  degraded: boolean
  degradedReason?: string
  linkCheck: LinkCheck
  usage: TokenUsage
  model: string
  nItems: number
  /** 结构性问题，例如缺"今日一句" */
  issues: string[]
}

/** 从 markdown 里抽取所有链接目标，去掉尾部的标点 */
export function extractLinks(md: string): string[] {
  return scanLinks(md).urls
}

/** 全文链接的命中率独立于正文是否可读。 */
export function validateLinks(md: string, allowedUrls: Iterable<string>): LinkCheck {
  return checkLinks(md, allowedUrls).linkCheck
}

function checkLinks(md: string, allowedUrls: Iterable<string>) {
  const allowed = new Set(allowedUrls)
  const { body, urls, bad } = scanLinks(md, allowed)
  const good = urls.length
  const total = good + bad.length
  const rate = total ? good / total : 0
  return { body, allowed, linkCheck: { good, total, rate, bad, passed: rate >= 0.85 } }
}

function rejectionReason(truncated: boolean, links: LinkCheck, cardIssue?: string): string | undefined {
  if (truncated) return DRAFT_FAILURE_LABEL['output-limit']
  if (!links.passed) return `模型正文链接未通过校验（${links.good}/${links.total}）`
  return cardIssue
}

/** Validate each visible card after removing unverified links. Highlights cannot supply citations. */
function checkCards(cards: BriefCard[], allowed: ReadonlySet<string>) {
  const cited = new Set<string>()
  if (!cards.length) return { cited, issue: '模型正文缺少带有效来源的可读条目' }
  for (const [index, card] of cards.entries()) {
    const links = card.links.filter(link => link.label.trim() && allowed.has(link.url))
    if (!card.title.trim() || !links.length) {
      return { cited, issue: `模型正文第 ${index + 1} 条缺少可读标题或有效来源` }
    }
    for (const link of links) cited.add(link.url)
  }
  return { cited }
}

/** 仅聚合简报：无模型时的降级产物，按板块列条目 */
export function renderAggregationBrief(items: BriefItem[], ctx: ComposeBriefContext, label?: string): string {
  return aggregate(items, ctx, label).markdown
}

function aggregate(items: BriefItem[], ctx: ComposeBriefContext, label = '仅聚合模式（未调用模型）') {
  const citedIds: string[] = []
  const grouped = new Map<Bucket, BriefItem[]>()
  for (const it of items) {
    const list = grouped.get(it.bucket) ?? []
    list.push(it)
    grouped.set(it.bucket, list)
  }

  const lines: string[] = [`# ${briefTitle(ctx.topicName, ctx.dateLabel, ctx.weekday)}`, '']
  lines.push(`> ${windowLabel(ctx)} · ${label}`, '')
  lines.push('---', '')

  for (const bucket of BUCKETS) {
    const rows = grouped.get(bucket)
    if (!rows || rows.length === 0) continue
    lines.push(`## ${BUCKET_LABEL[bucket]}`, '')
    for (const it of rows.slice(0, 10)) {
      citedIds.push(it.id)
      const also = it.alsoIn.length > 0 ? `（另见 ${it.alsoIn.join('、')}）` : ''
      const summary = it.summary ? `——${it.summary.slice(0, 110)}` : ''
      lines.push(`- **${it.title}**${summary}${also}`)
      lines.push(`  [${it.sourceName}](${it.url})`)
    }
    lines.push('')
  }
  return { markdown: lines.join('\n') + editorialBlock(ctx, true), citedIds }
}

/** 程序生成的编辑说明：数字一律不由模型写 */
export function editorialBlock(ctx: ComposeBriefContext, local = false): string {
  if ('contributors' in ctx) {
    const total = ctx.contributors.reduce((n, s) => n + s.n, 0)
    return [
      '', '---', '', '<details>', '<summary>编辑说明与复用素材</summary>', '',
      reuseNotice(ctx.contributors.length, total), '',
      '| 来源 | 复用条数 |', '|---|---|',
      ...ctx.contributors.map(s => `| ${s.name} | ${s.n} |`),
      '', '</details>'
    ].join('\n')
  }
  const okCount = ctx.sourceStats.filter((s) => s.ok).length
  const bad = ctx.sourceStats.filter((s) => !s.ok)
  const rows = ctx.sourceStats
    .map((s) => `| ${s.name} | ${s.ok ? '✅' : '❌'} | ${s.n} | ${s.note || '—'} |`)
    .join('\n')

  const lines = [
    '',
    '---',
    '',
    '<details>',
    '<summary>编辑说明与信息源健康度</summary>',
    '',
    `回看窗口 **${ctx.windowHours} 小时**，抓取 **${ctx.sourceStats.length}** 个源（成功 ${okCount} 个）。`,
    ...(ctx.elapsedMs !== undefined ? [`本次采集耗时 ${(ctx.elapsedMs / 1000).toFixed(1)} 秒。`] : []),
    ...(bad.length > 0 ? ['', `> ⚠️ 失败源：${bad.map((b) => `${b.name}（${b.note}）`).join('；')}`] : []),
    '',
    '| 源 | 状态 | 条数 | 备注 |',
    '|---|---|---|---|',
    rows,
    '',
    '**筛选口径**：抓取 → 归一化 → 去重（URL 规范化 + 标题相似度 >0.86）→ 分板块 →',
    local ? '按板块列出本地素材。' : '按"来源权重 + 时效 + 互动量 + 强信号词"打分 → 由模型按信息增量取舍。',
    '',
    '</details>'
  ]
  return lines.join('\n')
}

function toComposeInput(items: BriefItem[], ctx: ComposeBriefContext): ComposeInput {
  return {
    dateLabel: ctx.dateLabel,
    weekday: ctx.weekday,
    topicName: ctx.topicName,
    ...(ctx.editorialFocus ? { editorialFocus: ctx.editorialFocus } : {}),
    targetMin: ctx.policy.targetMin,
    targetMax: ctx.policy.targetMax,
    bucketList: ctx.policy.buckets.map((b) => PROMPT_BUCKET_LABEL[b]).join(' / '),
    windowHours: ctx.windowHours,
    bucketLabels: PROMPT_BUCKET_LABEL,
    items: items.map((it) => ({
      title: it.title,
      url: it.url,
      sourceName: it.sourceName,
      bucket: it.bucket,
      ...(it.publishedAt !== undefined ? { publishedAt: it.publishedAt } : {}),
      summary: it.summary,
      score: it.score,
      alsoIn: it.alsoIn
    }))
  }
}

export async function composeBrief(
  composer: Composer,
  items: BriefItem[],
  ctx: ComposeBriefContext,
  signal?: AbortSignal
): Promise<BriefOutcome> {
  const res = await composer.compose(toComposeInput(items, ctx), signal)

  if (!res.ok) {
    const attempt = res.reason === 'no-key' ? undefined : { model: composer.model, reason: res.reason }
    const rejection = attempt && DRAFT_FAILURE_LABEL[attempt.reason]
    return {
      kind: rejection ? 'preview' : 'aggregate',
      ...aggregate(items, ctx, rejection && rejection + '，仅聚合原始素材'),
      ...(attempt ? { attempt, rejection } : {}),
      degraded: true,
      degradedReason: `${res.reason}: ${res.detail}`,
      linkCheck: { good: 0, total: 0, rate: 0, bad: [], passed: false },
      usage: { input: 0, output: 0 },
      model: 'none',
      nItems: items.length,
      issues: []
    }
  }

  const { body, allowed, linkCheck } = checkLinks(normalizedBody(res.markdown), items.map((i) => i.url))
  const { markdown, cards } = formatModelDraft(body, ctx)
  const { cited, issue } = checkCards(cards, allowed)
  const truncated = res.truncated === true
  const rejection = rejectionReason(truncated, linkCheck, issue)

  // 结构性校验：模型偶尔会漏掉结尾段（实测被 max_tokens 截断时最容易发生）
  const issues: string[] = []
  if (!/今日一句/.test(body)) issues.push('缺少「今日一句」段')
  if (!/三句话速览/.test(body)) issues.push('缺少「三句话速览」段')

  return {
    kind: rejection ? 'preview' : 'model',
    ...(rejection
      ? {
          ...aggregate(items, ctx, rejection + '，仅聚合原始素材'), rejection, degradedReason: rejection,
          attempt: { model: res.model, reason: truncated ? 'output-limit' : 'rejected' }
        }
      : { markdown: markdown + editorialBlock(ctx), citedIds: citedItemIds(cited, items) }),
    degraded: !!rejection,
    linkCheck,
    usage: res.usage,
    model: rejection ? 'none' : res.model,
    nItems: items.length,
    issues
  }
}

/** 统一版式：标题由程序生成、补元信息行、修正「今日一句」的标题层级 */
export function normalizeMarkdown(md: string, ctx: ComposeBriefContext): string {
  return formatModelDraft(normalizedBody(md), ctx).markdown
}

/** 只核验模型实际保留的正文，标题、时间和来源健康度都由程序补充。 */
function normalizedBody(md: string): string {
  const lines = md.split(/<details\b/i, 1)[0]!.split('\n')
  const h1 = lines.findIndex((line) => line.startsWith('# '))
  return lines.slice(h1 + 1).join('\n').replace(/^\s*\*\*今日一句[：:]\*\*\s*/gm, '## 今日一句\n\n').trim()
}

/** Count and validate the same cards a reader will see, excluding generated metadata. */
function formatModelDraft(body: string, ctx: ComposeBriefContext) {
  const cards = parseBrief(body).sections.flatMap((section) => section.items)

  const title = `# ${briefTitle(ctx.topicName, ctx.dateLabel, ctx.weekday)}`
  const sources = 'contributors' in ctx
    ? `复用 ${ctx.contributors.length} 个来源`
    : `${ctx.sourceStats.filter(s => s.ok).length} 个信息源`
  const meta = `> ${windowLabel(ctx)} · ${sources} · 精选 ${cards.length} 条 · ${ctx.dateLabel} ${briefDay(ctx.now).time}`

  const markdown = [title, '', meta, '', body].join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { markdown, cards }
}
