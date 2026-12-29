// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi, onTestFinished } from 'vitest'
import { act, useMemo, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { parseBrief, type ParsedBrief } from '../src/renderer/src/lib/parseBrief'
import { BriefView } from '../src/renderer/src/components/BriefView'
import { ShortcutHelp } from '../src/renderer/src/components/ShortcutHelp'
import { useDecisions } from '../src/renderer/src/lib/useDecisions'
import type { BriefTracePayload } from '../src/renderer/src/lib/ipc-types'
import type { FlagsApi, ItemFlagState } from '../src/renderer/src/lib/useFlags'

/**
 * 阅读界面的键盘模型。
 *
 * 这部分以前只有截图验证——截图能证明"画出来了"，证明不了
 * "按 j 到底有没有越界"。键盘模型是纯状态机，用 DOM 断言成本很低。
 */

const MD = `# AI 简报 · 2026-10-30（周五）

> 覆盖最近 48 小时 · 34 个信息源 · 精选 3 条

## 三句话速览

1. 第一条速览

## ① 模型与产品发布

- **甲事件（10-29）** 甲的正文。[A](https://example.com/a)

- **乙事件（10-29）** 乙的正文。[B](https://example.com/b)

## ② Agent 与开发工具

- **丙事件（10-28）** 丙的正文。[C](https://example.com/c)
`

const defaultBrief = parseBrief(MD)

const BLANK: ItemFlagState = { isRead: false, isSaved: false, isHidden: false }

/** 记录 toggle/markRead 的调用，断言"按 j 之后操作的是哪一条" */
let calls: Array<[string, string]> = []

function Harness({ brief = defaultBrief, trace }: { brief?: ParsedBrief; trace?: BriefTracePayload }): React.JSX.Element {
  const [state, setState] = useState<Record<string, ItemFlagState>>({})

  const api = useMemo<FlagsApi>(() => {
    const write = (id: string | undefined, field: keyof ItemFlagState, value: boolean): void => {
      if (!id) return
      calls.push([id, field])
      setState((prev) => ({ ...prev, [id]: { ...(prev[id] ?? BLANK), [field]: value } }))
    }
    return {
      idOf: (key) => `id-${key}`,
      of: (id) => (id ? (state[id] ?? BLANK) : BLANK),
      toggle: (id, field) => write(id, field, !(id ? (state[id] ?? BLANK)[field] : false)),
      markRead: (id) => write(id, 'isRead', true),
      counts: { total: 3, read: 0, saved: 0, hidden: 0 }
    }
  }, [state])

  const urlToIds = useMemo(() => Object.fromEntries(brief.sections.flatMap(section =>
    section.items.flatMap(item => item.links.map(link => [link.url, ['id-' + item.key]])))), [brief])
  const decisions = useDecisions(brief, urlToIds, 'ai', '2026-10-30')
  return <BriefView brief={brief} trace={trace} urlToIds={urlToIds} date="2026-10-30" period="today" flags={api} decisions={decisions} comparison={null} previousDate="" />
}

let container: HTMLDivElement
let root: Root

async function key(k: string): Promise<void> {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
  })
}

beforeEach(async () => {
  calls = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  // jsdom 没有实现滚动与开窗，界面会调用它们（不能让测试因为环境缺能力而失败）
  Element.prototype.scrollIntoView = (): void => {}
  window.open = vi.fn() as unknown as typeof window.open
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => {
    root.render(<Harness />)
  })
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  container.remove()
})

describe('速览与正文', () => {
  const openButton = () => container.querySelector<HTMLButtonElement>('button.brief-toggle[aria-controls]')!
  const index = () => document.getElementById(openButton().getAttribute('aria-controls')!)!

  it('速览先读，展开条数取自实际正文，折叠后保留展开状态但不对隐藏的条目执行快捷键', async () => {
    expect(openButton().textContent).toContain('展开 3 条简报')
    expect(openButton().getAttribute('aria-expanded')).toBe('false')
    expect(index().hidden).toBe(true)
    await act(async () => openButton().click())
    expect(index().hidden).toBe(false)
    await act(async () => index().querySelector<HTMLButtonElement>('article h3 button')!.click())
    await act(async () => openButton().click())
    expect(index().hidden).toBe(true)
    await key('m')
    expect(calls).toEqual([])
    await key('j')
    expect(openButton().getAttribute('aria-expanded')).toBe('true')
    expect(index().hidden).toBe(false)
    expect(document.activeElement?.id).toBe('card-s0-i0')
    expect(index().querySelector('article')?.textContent).toContain('甲的正文')
    expect(calls).toEqual([])
  })

  it('无速览时直接读正文，无正文时不提供空的展开操作', async () => {
    await act(async () => root.render(<Harness brief={{ ...defaultBrief, highlights: [] }} />))
    expect(openButton()).toBeNull()
    expect(container.querySelector('article')!.closest('[hidden]')).toBeNull()
    await act(async () => root.render(<Harness brief={{ ...defaultBrief, sections: [] }} />))
    expect(openButton()).toBeNull()
    expect(container.textContent).toContain('第一条速览')
  })

  it('公司或补丁版本冲突时保留速览文字，不提供跳错卡片的入口', async () => {
    const brief = parseBrief(`## 三句话速览
1. OpenAI API 预计下月推出新功能。
2. Claude Code v2.1.11 取消旧版插件限制。
## 产品
- **Anthropic API 预计下月推出新功能** [公告](https://example.org/a)
- **Claude Code v2.1.10 取消旧版插件限制** [日志](https://example.org/b)`)
    await act(async () => root.render(<Harness brief={brief} />))
    const panel = container.querySelector('section[aria-label="三句话速览"]')!
    for (const line of brief.highlights) expect(panel.textContent).toContain(line)
    expect(panel.querySelector('button, details, a')).toBeNull()
  })

  it('第二条速览按内容跨板块定位，同步高亮和快捷键，不打开外链或标记已读', async () => {
    const brief = parseBrief(`## 三句话速览
1. 暂无对应报道
2. OpenAI 公开离线语音识别工具，代码已发布在 GitHub。
3. OpenAI
## 产品
- **另一条消息** [甲](https://example.org/a)
- **OpenAI 更新计费方式** [乙](https://example.org/b)
## 开源
- **OpenAI 开源离线语音识别工具** 代码托管在 GitHub。[丙](https://example.org/c)`)
    await act(async () => root.render(<Harness brief={brief} />))
    const rows = container.querySelectorAll<HTMLButtonElement>('section[aria-label="三句话速览"] button')
    expect(container.querySelector('article[aria-current="true"]')).toBeNull()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.textContent).toContain(brief.highlights[1])
    expect(rows[0]!.querySelector('svg')).not.toBeNull()
    const target = container.querySelector<HTMLElement>('#card-s1-i0')!
    target.scrollIntoView = vi.fn()
    await act(async () => rows[0]!.click())
    expect(target.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }))
    expect(document.activeElement).toBe(target)
    expect(container.querySelector('article[aria-current="true"]')).toBe(target.querySelector('article'))
    expect(target.querySelector('h3 button')?.getAttribute('aria-expanded')).toBe('true')
    expect(target.textContent).toContain('代码托管在 GitHub')
    expect(window.open).not.toHaveBeenCalled()
    expect(calls).toEqual([])
    await key('s')
    expect(calls).toEqual([['id-s1-i0', 'isSaved']])
    await key('h')
    await key('g')
    await act(async () => rows[0]!.click())
    expect(target.scrollIntoView).toHaveBeenCalledTimes(2)
    expect(target.textContent).toContain('已隐藏')
    await key('h')
    expect(target.querySelector('article')).not.toBeNull()
  })

  it('同一条速览引用多张卡片时可选择目标，不默认选第一张', async () => {
    const summary = '1. [甲](https://example.com/a) 和 [丙](https://example.com/c)'
    const brief = parseBrief(MD.replace('1. 第一条速览', summary))
    await act(async () => root.render(<Harness brief={brief} />))
    const options = container.querySelector('section[aria-label="三句话速览"] details')!
    expect(options.querySelector('summary')!.textContent).toContain('2 张卡片')
    await act(async () => options.querySelector('summary')!.click())
    const choices = options.querySelectorAll('button')
    expect([...choices].map(button => button.textContent)).toEqual(['甲事件', '丙事件'])
    await act(async () => choices[1]!.click())
    expect(container.querySelectorAll('h3 button[aria-expanded="true"]')).toHaveLength(1)
    expect(index().hidden).toBe(false)
    expect(container.querySelector('#item-s1-i0')?.textContent).toContain('丙的正文')
    await key('s')
    expect(calls).toEqual([['id-s1-i0', 'isSaved']])
  })
})

describe('紧凑阅读', () => {
  it('长简报按原顺序保留 24 个标题，展开后可访问每一条原文', async () => {
    const brief = parseBrief(readFileSync(join(__dirname, 'fixtures', 'brief-real.md'), 'utf8'))
    const items = brief.sections.flatMap(section => section.items)
    await act(async () => root.render(<Harness brief={brief} />))
    const articles = [...container.querySelectorAll('article')]
    expect(articles).toHaveLength(24)
    expect(container.querySelectorAll('article a')).toHaveLength(0)
    await act(async () => {
      for (const article of articles) article.querySelector('h3 button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    articles.forEach((article, index) => {
      const item = items[index]!
      expect(article.querySelector('h3')?.textContent).toContain(item.title)
      expect([...article.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual([...new Set(item.links.map(link => link.url))])
    })
    expect(calls).toEqual([])
  })

  it('收起时仅显示标题、来源和风险，展开或收起不改变已读标记', async () => {
    const entry = container.querySelector('article')!
    expect(entry.textContent).toContain('甲事件')
    expect(entry.textContent).toContain('A')
    expect(entry.textContent).toContain('缺少来源证据')
    expect(entry.textContent).not.toContain('10-29')
    expect(entry.textContent).not.toContain('甲的正文')
    expect(entry.textContent).not.toContain('记下我的判断')
    const title = entry.querySelector('h3 button') as HTMLButtonElement
    await act(async () => title.click())
    expect(entry.textContent).toContain('甲的正文')
    expect(entry.textContent).toContain('记下我的判断')
    await act(async () => title.click())
    expect(title.getAttribute('aria-expanded')).toBe('false')
    expect(calls).toEqual([])
  })

  it('仅按证据时间显示日期，区分推测与证据缺口，同名来源保留全部不同链接', async () => {
    const brief = parseBrief(MD.replace('甲的正文。', '甲的正文。[A](https://example.com/a2)').replace('乙的正文', '预计下周上线').replace('丙的正文', '据称已经推出'))
    const trace: BriefTracePayload = {
      version: 1, kind: 'model', candidates: 2, droppedAsBriefed: 0, filterOverridden: false,
      cited: ['a', 'a2'].map((slug, i) => ({
        url: 'https://example.com/' + slug, urls: [], itemId: 'id-s0-i' + i, title: '原始标题' + i,
        sourceName: '媒体甲', tier: 2, publishedAt: Date.UTC(2026, 9, 27, 20), score: 1, alsoIn: []
      }))
    }
    await act(async () => root.render(<Harness brief={brief} trace={trace} />))
    const [a, b, c] = container.querySelectorAll('article')
    expect(container.textContent).not.toContain('模型整理')
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label$="来源与引用"]')!.click())
    expect(container.textContent).toContain('模型整理')
    expect(a!.textContent).toContain('媒体甲')
    expect(a!.textContent).toContain('10-28')
    expect(a!.textContent).not.toMatch(/事实|缺少来源证据|2 源|推测|传闻/)
    expect(b!.textContent).toContain('含推测')
    expect(b!.textContent).toContain('缺少来源证据')
    expect(c!.textContent).toContain('传闻')
    await act(async () => a!.querySelector('button')!.click())
    expect([...a!.querySelectorAll('a')].map(link => link.href).sort()).toEqual(['https://example.com/a', 'https://example.com/a2'])
    expect(a!.textContent).toContain('原始标题0')
    expect(a!.textContent).toContain('原始标题1')
    expect(a!.textContent).not.toContain('2 源')
  })

  it('同名链接只匹配部分证据时，页头和正文都保留缺口提示', async () => {
    const brief = parseBrief('## 新闻\n- **甲** 正文 [甲](https://example.com/1) [甲](https://example.com/2)')
    const trace: BriefTracePayload = {
      version: 1, kind: 'model', candidates: 1, droppedAsBriefed: 0, filterOverridden: false,
      cited: [{
        url: 'https://example.com/1', urls: [], itemId: 'id-s0-i0', title: '原文',
        sourceName: '甲', tier: 2, publishedAt: 0, score: 1, alsoIn: []
      }]
    }
    await act(async () => root.render(<Harness brief={brief} trace={trace} />))
    expect(container.querySelector('.brief-source')?.textContent).toContain('部分链接缺少来源证据')
    expect(container.querySelector('article')?.textContent).toContain('部分链接缺少来源证据')
    expect(container.textContent).not.toContain('仅来自')
  })

  it('对话面板按钮上的按键不会操作后台条目', async () => {
    await key('g')
    const panel = document.createElement('section')
    panel.setAttribute('role', 'dialog')
    const action = panel.appendChild(document.createElement('button'))
    container.appendChild(panel)
    action.focus()
    await act(async () => {
      for (const key of ['s', 'h', 'o']) action.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    })
    expect(calls).toEqual([])
    expect(window.open).not.toHaveBeenCalled()
  })

  it('移动只改变选中项，组合键不移动，回车可展开选中条目', async () => {
    await key('j')
    await key('j')
    expect(container.querySelector('.brief-toggle')?.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('article [aria-expanded="true"]')).toBeNull()
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })) })
    await key('s')
    expect(calls).toEqual([['id-s0-i1', 'isSaved']])
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(container.querySelector('#item-s0-i1')!.textContent).toContain('乙的正文')
  })
})

describe('BriefView 键盘模型', () => {
  it('渲染出全部条目', () => {
    expect(container.querySelectorAll('article')).toHaveLength(3)
  })

  it('正文引用和速览综合说明分开统计', async () => {
    const button = container.querySelector<HTMLButtonElement>('button[aria-label$="来源与引用"]')!
    await act(async () => button.click())
    expect(container.textContent).toContain('正文引用覆盖 100% · 3/3 句')
    expect(container.textContent).toContain('速览 1 条，未逐条绑定来源')
  })

  it('尚未选择时不隐式操作第一条，首次 j 定位首条', async () => {
    for (const action of ['s', 'h', 'm', 'o']) await key(action)
    expect(calls).toEqual([])
    expect(window.open).not.toHaveBeenCalled()
    expect(container.querySelector('article[aria-current="true"]')).toBeNull()
    await key('j')
    expect(document.activeElement?.id).toBe('card-s0-i0')
    await key('s')
    expect(calls).toEqual([['id-s0-i0', 'isSaved']])
  })

  it('焦点离开正文后不再对旧选中条目执行操作，仍可用 j 导航回正文', async () => {
    await key('g')
    const menu = container.querySelector<HTMLButtonElement>('button[aria-label="简报详情与操作"]')!
    menu.focus()
    for (const action of ['s', 'h', 'm', 'o']) await key(action)
    expect(calls).toEqual([])
    expect(window.open).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(menu)
    await key('j')
    await key('m')
    expect(calls).toEqual([['id-s0-i1', 'isRead']])
  })

  it('快捷键帮助接管焦点，按 Esc 只关闭帮助并返回原来的页头按钮', async () => {
    // jsdom lacks the native modal focus cycle.
    let previous: HTMLElement | null
    HTMLDialogElement.prototype.showModal = function () {
      previous = document.activeElement as HTMLElement
      this.open = true
      this.querySelector('button')!.focus()
    }
    HTMLDialogElement.prototype.close = function () {
      this.open = false
      previous?.focus()
    }
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    })
    const render = (open: boolean) => root.render(<>
      <Harness />
      <ShortcutHelp open={open} onClose={() => render(false)} />
    </>)
    await act(async () => render(false))
    const menu = container.querySelector<HTMLButtonElement>('button[aria-label="简报详情与操作"]')!
    menu.focus()
    await act(async () => menu.click())
    await act(async () => render(true))
    expect(document.activeElement?.closest('dialog[open]')).toBeTruthy()
    await key('j')
    expect(container.querySelector('article[aria-current="true"]')).toBeNull()
    await key('Escape')
    expect(container.querySelector('dialog[open]')).toBeNull()
    expect(menu.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(menu)
  })

  it('j 移到下一条，s 操作的是下一条', async () => {
    await key('g')
    await key('j')
    await key('s')
    expect(calls).toEqual([['id-s0-i1', 'isSaved']])
  })

  it('k 在第一条上不越界', async () => {
    await key('g')
    await key('k')
    await key('s')
    expect(calls[0]![0]).toBe('id-s0-i0')
  })

  it('j 到最后一条后不再移动', async () => {
    // key 是「板块序号-板块内序号」：第三条是第二板块的第一条 → s1-i0
    for (let i = 0; i < 5; i += 1) await key('j')
    await key('s')
    expect(calls).toEqual([['id-s1-i0', 'isSaved']])
  })

  it('G 跳到末条、g 回到首条', async () => {
    await key('G')
    await key('s')
    await key('g')
    await key('s')
    expect(calls).toEqual([
      ['id-s1-i0', 'isSaved'],
      ['id-s0-i0', 'isSaved']
    ])
  })

  it('h 隐藏当前条目，再按一次恢复', async () => {
    await key('g')
    expect(container.querySelector('#item-s0-i0')).not.toBeNull()
    await key('h')
    expect(container.querySelector('#item-s0-i0')).toBeNull()
    await key('h')
    expect(container.querySelector('#item-s0-i0')).not.toBeNull()
  })

  it('o 打开原文并标记已读', async () => {
    await key('g')
    await key('o')
    expect(window.open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer')
    expect(calls).toEqual([['id-s0-i0', 'isRead']])
  })

  it('输入框聚焦时快捷键不生效（中文输入法要能正常打字）', async () => {
    await key('g')
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }))
    })
    expect(calls).toEqual([])
    input.remove()
  })
})
