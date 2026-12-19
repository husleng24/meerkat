import { describe, it, expect } from 'vitest'
import {
  composeBrief,
  editorialBlock,
  extractLinks,
  normalizeMarkdown,
  renderAggregationBrief,
  validateLinks,
  type BriefItem,
  type ComposeBriefContext
} from '../src/app/compose-brief'
import { buildUserPrompt } from '../src/adapters/llm/deepseek'
import type { Composer, ComposeResult } from '../src/core/ports/composer'
import { DEFAULT_SELECTION_POLICY } from '../src/app/selection-policy'

const NOW = Date.parse('2026-10-30T10:00:00Z')

function item(over: Partial<BriefItem> = {}): BriefItem {
  return {
    id: 'i1',
    sourceId: 's1',
    title: 'Gemini 4 Carbon 发布',
    url: 'https://example.com/a',
    summary: 'Google 发布新前沿模型',
    bucket: 'product',
    score: 40,
    formulaVersion: 1,
    alsoIn: [],
    fetchedAt: NOW,
    sourceName: 'DeepMind',
    ...over
  }
}

function ctx(over: Partial<ComposeBriefContext> = {}): ComposeBriefContext {
  return {
    now: NOW,
    windowHours: 48,
    dateLabel: '2026-10-30',
    weekday: '周五',
    topicName: 'AI 综合',
    policy: DEFAULT_SELECTION_POLICY,
    sourceStats: [
      { name: 'OpenAI', ok: true, n: 5, note: '' },
      { name: 'Reddit', ok: false, n: 0, note: 'HTTP 429' }
    ],
    ...over
  }
}

function fakeComposer(result: ComposeResult): Composer {
  return { model: 'fake', compose: async () => result }
}

describe('链接校验（防模型编造 URL）', () => {
  it.each(['Software_(2026)', 'a_(b_(c))', 'a_%28b%29'])('校验、裸链提取和正文引用保留完整地址 %s', async path => {
    const url = 'https://example.com/' + path
    const md = `- **版本** [来源](${url})，[${path}](${url})。另见 (${url}).`
    expect(extractLinks(md)).toEqual([url, url, url])
    const out = await composeBrief(draft(md), [item({ url })], ctx())
    expect(out.kind).toBe('model')
    expect(out.citedIds).toEqual(['i1'])
    expect(out.linkCheck).toMatchObject({ good: 3, total: 3, passed: true })
    expect(validateLinks(`[伪造](${url}(other))。`, [url]).bad).toEqual([url + '(other)'])
  })

  const draft = (markdown: string, truncated = false) =>
    fakeComposer({ ok: true, markdown, truncated, usage: { input: 42, output: 7 }, model: 'fake' })

  it.each([
    ['没有链接', false],
    ['[伪造](https://example.com/b)', false],
    ['[来源](https://example.com/a) https://example.com/b', false],
    ['[来源](https://example.com/a)\n# 标题\n空正文', false],
    ['空正文\n<details>[来源](https://example.com/a)</details>', false],
    ['- **版本** [来源](https://example.com/a)', true]
  ] as const)('拒绝无有效引用、低命中或截断稿 %s %s', async (md, truncated) => {
    const out = await composeBrief(draft(md, truncated), [item()], ctx())
    expect(out.kind).toBe('preview')
    expect(out.degraded).toBe(true)
    expect(out.rejection).toMatch(/截断|链接/)
    expect(out.markdown).toContain('仅聚合')
    expect(out.usage.input).toBe(42)
  })

  it.each([
    'https://example.com/a',
    '[来源](https://example.com/a)',
    '## 三句话速览\n1. [来源](https://example.com/a)',
    '## 今日一句\n- **标题** [来源](https://example.com/a)',
    '- **标题** https://example.com/a',
    '- **  ** [来源](https://example.com/a)',
    '- **标题** [  ](https://example.com/a)'
  ])('链接全命中但没有带来源的可读正文卡片仍拒稿：%s', async (md) => {
    const out = await composeBrief(draft(md), [item()], ctx())
    expect(out.linkCheck).toMatchObject({ good: 1, total: 1, passed: true })
    expect(out.kind).toBe('preview')
    expect(out.degraded).toBe(true)
    expect(out.rejection).toContain('正文')
    expect(out.markdown).toContain('仅聚合')
  })

  it('全文校验链接，但只回填正文卡片展示的来源', async () => {
    const items = ['a', 'b', 'c', 'd'].map(id => item({ id, url: 'https://example.com/' + id }))
    const md = [
      '## 三句话速览', '1. [速览](https://example.com/a)', '- **补充说明**',
      '## 产品', '- **新模型**——解读 https://example.com/b', '  [来源](https://example.com/c)',
      '## 今日一句', '[结语](https://example.com/d)'
    ].join('\n')
    const out = await composeBrief(draft(md), items, ctx())
    expect(out.linkCheck).toMatchObject({ good: 4, total: 4, passed: true })
    expect(out.kind).toBe('model')
    expect(out.degraded).toBe(false)
    expect(out.citedIds).toEqual(['c'])
    expect(out.markdown).toContain('精选 1 条')
    expect(out.markdown).toContain('2026-10-30 18:00')
  })

  it('清理错误链接后，速览中的正确链接不能替代正文来源', async () => {
    const highlights = Array(6).fill('1. [来源](https://example.com/a)').join('\n')
    const md = '## 三句话速览\n' + highlights + '\n## 产品\n- **标题** [来源](https://bad.org/a)'
    const out = await composeBrief(draft(md), [item()], ctx())
    expect(out.linkCheck).toMatchObject({ good: 6, total: 7, passed: true })
    expect(out.degraded).toBe(true)
    expect(out.rejection).toContain('正文')
  })

  it('命中率恰好 85% 可发布，只保留核对过的链接，保留原始校验结果', async () => {
    const items = Array.from({ length: 17 }, (_, i) => item({ id: String(i), url: 'https://example.com/' + i }))
    const md = '- **标题** ' + items.map(i => '[来源](' + i.url + ')').join(' ') +
      ' [疑似](https://bad.org/a) https://bad.org/b https://bad.org/c'
    const out = await composeBrief(draft(md), items, ctx())
    expect(out.linkCheck).toMatchObject({ good: 17, total: 20, passed: true })
    expect(out.degraded).toBe(false)
    expect(out.markdown).not.toContain('bad.org')
    expect(out.citedIds).toEqual(items.map(i => i.id))
  })

  it('主题标题、编辑说明中的 URL 不计作模型引用', async () => {
    const out = await composeBrief(draft('# 标题\n没有引用'), [item()], ctx({ topicName: item().url }))
    expect(out.linkCheck.total).toBe(0)
    expect(out.rejection).toContain('链接')
  })

  it('抽取 markdown 里的链接', () => {
    const md = '- **标题**——解读\n  [源](https://a.com/1) · [源](https://b.com/2)。'
    expect(extractLinks(md)).toEqual(['https://a.com/1', 'https://b.com/2'])
  })

  it('全部命中素材才通过', () => {
    const md = '[a](https://x.com/1) [b](https://x.com/2)'
    const r = validateLinks(md, ['https://x.com/1', 'https://x.com/2'])
    expect(r.passed).toBe(true)
    expect(r.rate).toBe(1)
  })

  it('出现素材外的链接则不通过，并列出可疑项', () => {
    const md = '[a](https://x.com/1) [假](https://fake.com/9)'
    const r = validateLinks(md, ['https://x.com/1'])
    expect(r.passed).toBe(false)
    expect(r.bad).toEqual(['https://fake.com/9'])
  })

  it('命中率低于 85% 不通过（1/3 有效）', () => {
    const md = '[a](https://x.com/1) [b](https://f.com/2) [c](https://f.com/3)'
    const r = validateLinks(md, ['https://x.com/1'])
    expect(r.good).toBe(1)
    expect(r.total).toBe(3)
    expect(r.passed).toBe(false)
  })

  it('一个链接都没有时不算通过（防止模型输出成空壳）', () => {
    expect(validateLinks('没有链接的正文', ['https://x.com/1']).passed).toBe(false)
  })
})

describe('降级：仅聚合简报', () => {
  it('按板块分组并保留来源与链接', () => {
    const items = [
      item(),
      item({ id: 'i2', url: 'https://example.com/b', bucket: 'research', title: 'A paper', sourceName: 'arXiv' })
    ]
    const md = renderAggregationBrief(items, ctx())
    expect(md).toContain('# AI 综合 简报 · 2026-10-30（周五）')
    expect(md).toContain('## ① 模型与产品发布')
    expect(md).toContain('## ③ 研究与论文')
    expect(md).toContain('[DeepMind](https://example.com/a)')
    expect(md).toContain('仅聚合模式')
  })

  it('模型失败时仍产出可用简报，并标注原因', async () => {
    const out = await composeBrief(
      fakeComposer({ ok: false, reason: 'no-key', detail: '未配置' }),
      [item()],
      ctx()
    )
    expect(out.degraded).toBe(true)
    expect(out.degradedReason).toContain('no-key')
    expect(out.kind).toBe('aggregate')
    expect(out.markdown).toContain('仅聚合模式')
    expect(out.markdown).toContain('编辑说明')
  })

  it('供应商失败时降级稿仅供预览', async () => {
    const out = await composeBrief(
      fakeComposer({ ok: false, reason: 'empty-output', detail: '未返回正文' }),
      [item()],
      ctx()
    )
    expect(out.kind).toBe('preview')
    expect(out.rejection).toContain('正文')
  })
})

describe('编辑说明由程序生成（数字不交给模型）', () => {
  it('包含源数量、成功数与失败提示', () => {
    const block = editorialBlock(ctx())
    expect(block).toContain('抓取 **2** 个源（成功 1 个）')
    expect(block).toContain('HTTP 429')
    expect(block).toContain('| OpenAI | ✅ | 5 |')
    expect(block).toContain('| Reddit | ❌ | 0 | HTTP 429 |')
  })
})

describe('版式归一：标题由程序生成', () => {
  it('覆盖模型沿用的「AI 简报」标题，改为「主题 简报 · 日期（星期）」', () => {
    const md = '# AI 简报 · 2026-10-30（周四）\n\n## 三句话速览\n\n1. a\n'
    const out = normalizeMarkdown(md, ctx())
    expect(out.split('\n')[0]).toBe('# AI 综合 简报 · 2026-10-30（周五）')
    expect(out).toContain('> 覆盖最近 48 小时')
  })

  it('丢掉标题前的寒暄，从规范标题开始', () => {
    const out = normalizeMarkdown('好的，以下是简报。\n\n# 旧标题\n\n## 三句话速览\n\n1. a\n', ctx())
    expect(out.split('\n')[0]).toBe('# AI 综合 简报 · 2026-10-30（周五）')
    expect(out).not.toContain('好的')
  })

  it('模型没写 H1 时补上规范标题', () => {
    const out = normalizeMarkdown('## 三句话速览\n\n1. a\n', ctx())
    expect(out.split('\n')[0]).toBe('# AI 综合 简报 · 2026-10-30（周五）')
    expect(out).toContain('## 三句话速览')
  })

  it('把 **今日一句：** 修正为二级标题', () => {
    const out = normalizeMarkdown('# T\n\n**今日一句：** 某句结论。\n', ctx())
    expect(out).toContain('## 今日一句')
    expect(out).not.toContain('**今日一句：**')
  })
})

describe('composeBrief 正常路径', () => {
  it('链接全部命中时不降级，且追加编辑说明', async () => {
    const md = '# AI 简报 · 2026-10-30（周四）\n\n## 三句话速览\n\n1. 某事\n\n## 产品\n\n- **标题（10-30）**——解读。\n  [DeepMind](https://example.com/a)\n'
    const out = await composeBrief(
      fakeComposer({ ok: true, markdown: md, usage: { input: 100, output: 200 }, model: 'fake' }),
      [item()],
      ctx()
    )
    expect(out.degraded).toBe(false)
    expect(out.linkCheck.passed).toBe(true)
    expect(out.usage.output).toBe(200)
    expect(out.markdown).toContain('编辑说明')
  })
})

describe('用户提示词构建', () => {
  it('包含条数、板块、来源、链接，且摘要被截断', () => {
    const long = 'x'.repeat(500)
    const prompt = buildUserPrompt({
      dateLabel: '2026-10-30',
      weekday: '周五',
      topicName: 'AI 综合',
      windowHours: 48,
      bucketLabels: { product: '① 模型与产品', agent: '②', business: '③', research: '④', infra: '⑤', policy: '⑥', opinion: '⑦', video: '⑧', community: '⑨' },
      items: [
        {
          title: 'T1',
          url: 'https://e.com/1',
          sourceName: 'S1',
          bucket: 'product',
          summary: long,
          score: 12.34,
          alsoIn: ['HN']
        }
      ]
    })
    expect(prompt).toContain('以下是 1 条候选素材')
    expect(prompt).toContain('① 模型与产品')
    expect(prompt).toContain('链接：https://e.com/1')
    expect(prompt).toContain('另见：HN')
    expect(prompt.length).toBeLessThan(1200)
  })
})
