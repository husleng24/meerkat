// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Onboarding } from '../src/renderer/src/components/Onboarding'
import type { RunNowPayload, RunProgressPayload } from '../src/renderer/src/lib/ipc-types'

const okPayload: RunNowPayload = {
  ok: true,
  nKept: 24,
  nOk: 34,
  nSources: 35,
  degraded: false,
  noChange: false,
  linkGood: 23,
  linkTotal: 24
}

function baseProps(
  over: Partial<React.ComponentProps<typeof Onboarding>> = {}
): React.ComponentProps<typeof Onboarding> {
  return {
    mode: 'first-run',
    sourcePreviews: {
      ai: { count: 35, examples: ['OpenAI', 'Anthropic'] },
      chip: { count: 6, examples: ['Ars Technica AI', 'MIT Tech Review'] }
    },
    onPickTopic: vi.fn(),
    startRun: vi.fn().mockResolvedValue(okPayload),
    complete: vi.fn().mockResolvedValue(true),
    onDone: vi.fn(),
    ...over
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

async function render(el: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => {
    root!.render(el)
  })
  return host
}

function buttonByText(el: HTMLElement, text: string): HTMLButtonElement {
  const hit = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text))
  if (!hit) throw new Error(`找不到按钮：${text}`)
  return hit as HTMLButtonElement
}

async function click(el: HTMLElement, text: string): Promise<void> {
  await act(async () => {
    buttonByText(el, text).click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  delete (window as unknown as { meerkat?: unknown }).meerkat
  vi.restoreAllMocks()
})

describe('首启引导：选方向', () => {
  it('展开本地示例再收起，保留选择，不采集、不写完成标记', async () => {
    const props = baseProps()
    const el = await render(<Onboarding {...props} />)
    await click(el, '芯片与算力')
    expect(el.textContent).toContain('无需密钥')
    expect(el.textContent).toContain('自定义主题')
    const preview = el.querySelector('details[aria-label="本地示例"]')!
    await act(async () => preview.querySelector('summary')!.click())
    expect(preview.hasAttribute('open')).toBe(true)
    expect(preview.textContent).toContain('离线编辑')
    expect(preview.textContent).toContain('我的判断')
    await act(async () => preview.querySelector('summary')!.click())
    expect(preview.hasAttribute('open')).toBe(false)
    expect(buttonByText(el, '芯片与算力').getAttribute('aria-pressed')).toBe('true')
    expect(props.complete).not.toHaveBeenCalled()
    expect(props.startRun).not.toHaveBeenCalled()
    expect(props.onPickTopic).not.toHaveBeenCalled()
    expect(props.onDone).not.toHaveBeenCalled()
  })
  it('AI 综合默认选中，已有主题显示真实源数', async () => {
    const el = await render(<Onboarding {...baseProps()} />)
    const ai = buttonByText(el, 'AI 综合')
    expect(ai.getAttribute('aria-pressed')).toBe('true')
    expect(el.textContent).toContain('35 个源')
    expect(buttonByText(el, '芯片与算力').textContent).toContain('6 个源')
    expect(buttonByText(el, '芯片与算力').textContent).toContain('Ars Technica AI')
    expect(buttonByText(el, '芯片与算力').textContent).toContain('MIT Tech Review')
    expect(el.textContent).not.toContain('推荐约')
    expect(el.textContent).toContain('生成第一份简报')
    expect(el.textContent).toContain('自动将候选素材交给外部模型')
    expect(el.textContent).toContain('~/.dsh/.credentials.yaml')
    expect(el.textContent).toContain('该事件的个人判断')
    expect(el.textContent).toContain('30 分钟')
  })

  it('零源时禁用生成，可改选方向或直接跳到添加源', async () => {
    const props = baseProps({ sourcePreviews: {
      ai: { count: 0, examples: [] }, chip: { count: 1, examples: ['MIT Tech Review'] }
    } })
    const el = await render(<Onboarding {...props} />)
    const generate = buttonByText(el, '生成第一份简报')
    const hint = () => document.getElementById(generate.getAttribute('aria-describedby') ?? '')?.textContent
    expect(generate.disabled).toBe(true)
    expect(hint()).toContain('该方向没有可用源')
    await click(el, '芯片与算力')
    expect(buttonByText(el, '生成第一份简报').disabled).toBe(false)
    expect(hint()).toContain('已有排程将恢复运行')
    await click(el, 'AI 综合')
    await click(el, '跳过，去添加源')
    expect(props.startRun).not.toHaveBeenCalled()
    expect(props.complete).toHaveBeenCalledWith({ skipped: true })
    expect(props.onDone).toHaveBeenCalledWith('sources')
  })

  it('直接改选芯片后只运行该方向，读简报时切到对应主题', async () => {
    const props = baseProps()
    const el = await render(<Onboarding {...props} />)

    await click(el, '芯片与算力')
    expect(buttonByText(el, 'AI 综合').getAttribute('aria-pressed')).toBe('false')
    await click(el, '生成第一份简报')

    expect(props.startRun).toHaveBeenCalledTimes(1)
    expect(props.onPickTopic).toHaveBeenCalledWith('chip')
    expect(props.startRun).toHaveBeenCalledWith('chip')
    expect(el.textContent).toContain('第一份简报好了')
  })

  it('成功页显示任务返回的简报日期，不取设备日期', async () => {
    const props = baseProps({ startRun: vi.fn().mockResolvedValue({ ...okPayload, date: '2026-11-02' }) })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.textContent).toContain('2026-11-02')
  })

  it.each([
    ['preview', '仅供本地预览'],
    ['short', '本地简讯'],
    ['incomplete', '检查不完整'],
    ['aggregate', '仅聚合']
  ])('首跑 %s 按实际保存类型说明结果', async (briefKind, label) => {
    const props = baseProps({ startRun: vi.fn().mockResolvedValue({ ...okPayload, briefKind }) })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.querySelector('h1')?.textContent).toContain(label)
  })

  it('没有新条目时只说明本期简报的结果', async () => {
    const result = { ...okPayload, nOk: 35, nKept: 0, noChange: true }
    const props = baseProps({ startRun: vi.fn().mockResolvedValue(result) })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.querySelector('h1')?.textContent).toBe('本期简报没有新条目')
    expect(el.textContent).not.toContain('报头')
    await click(el, '查看采集结果')
    expect(props.onDone).toHaveBeenCalled()
  })

  it('成功页以主进程的实际说明为准', async () => {
    const notice = '覆盖不全，请稍后重试'
    const props = baseProps({
      startRun: vi.fn().mockResolvedValue({ ...okPayload, degraded: true, noChange: true, notice })
    })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.textContent).toContain(notice)
    expect(el.textContent).not.toContain('没接模型')
    expect(el.textContent).not.toContain('没有值得')
    expect(el.textContent).not.toContain('本期简报没有新条目')
  })
})

describe('首启引导：运行 / 完成 / 失败', () => {
  it('完成后显示源数、条数和链接校验', async () => {
    const props = baseProps()
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')

    expect(el.textContent).toContain('第一份简报好了')
    expect(el.textContent).toContain('34/35')
    expect(el.textContent).toContain('24')
    expect(el.textContent).toContain('23/24')
  })

  it('运行态显示逐源进度，而不是只转圈', async () => {
    let resolveRun!: (value: RunNowPayload) => void
    const startRun = vi.fn(
      () => new Promise<RunNowPayload>((resolve) => {
        resolveRun = resolve
      })
    )
    let progressCb: ((p: RunProgressPayload) => void) | null = null
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      onRunProgress: (cb: (p: RunProgressPayload) => void) => {
        progressCb = cb
        return () => {
          progressCb = null
        }
      },
      cancelRun: vi.fn().mockResolvedValue({ ok: true, cancelled: true })
    }

    const props = baseProps({ startRun })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.textContent).toContain('正在生成第一份简报')

    await act(async () => {
      progressCb?.({ topicId: 'ai', done: 12, total: 35, name: 'OpenAI', ok: true, n: 3 })
    })
    expect(el.textContent).toContain('12/35')
    expect(el.textContent).toContain('OpenAI')

    await act(async () => {
      resolveRun(okPayload)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  })

  it('降级时明确标出仅聚合', async () => {
    const props = baseProps({
      startRun: vi.fn().mockResolvedValue({ ...okPayload, degraded: true })
    })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.textContent).toContain('仅聚合')
    expect(el.textContent).toContain('这次没接模型')
  })

  it('失败时给可读原因和重试入口', async () => {
    const props = baseProps({
      startRun: vi.fn().mockResolvedValue({ ok: false, error: '网络连接失败' })
    })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.textContent).toContain('这次没跑完')
    expect(el.textContent).toContain('网络连接失败')
    expect(el.textContent).toContain('重试')
    expect(el.textContent).toContain('跳过，先进入')
    await click(el, '改选方向')
    expect(el.textContent).toContain('先盯哪个方向')
  })

  it('取消后回到选方向，并调用 cancelRun', async () => {
    let resolveRun!: (value: RunNowPayload) => void
    const startRun = vi.fn(
      () => new Promise<RunNowPayload>((resolve) => {
        resolveRun = resolve
      })
    )
    const cancelRun = vi.fn().mockResolvedValue({ ok: true, cancelled: true })
    ;(window as unknown as { meerkat: unknown }).meerkat = { cancelRun }

    const props = baseProps({ startRun })
    const el = await render(<Onboarding {...props} />)
    await click(el, '生成第一份简报')
    expect(el.textContent).toContain('正在生成第一份简报')

    await click(el, '取消')
    expect(cancelRun).toHaveBeenCalled()

    await act(async () => {
      resolveRun({ ok: false, error: '已取消' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(el.textContent).toContain('先盯哪个方向？')
  })

  it('跳过只写完成标记，不跑采集', async () => {
    const props = baseProps()
    const el = await render(<Onboarding {...props} />)
    await click(el, '跳过，先进入')

    expect(props.complete).toHaveBeenCalledWith({ skipped: true })
    expect(props.startRun).not.toHaveBeenCalled()
    expect(props.onDone).toHaveBeenCalled()
  })
})

describe('首启引导：回看模式', () => {
  it('回看不写状态、不建主题、不跑采集', async () => {
    const props = baseProps({ mode: 'replay' })
    const el = await render(<Onboarding {...props} />)
    expect(el.textContent).toContain('这是引导预览')
    expect(el.textContent).toContain('关闭预览')
    expect(el.textContent).not.toContain('自定义主题')
    expect(el.querySelector('details[aria-label="本地示例"]')).not.toBeNull()

    await click(el, '关闭预览')
    expect(props.onDone).toHaveBeenCalled()
    expect(props.startRun).not.toHaveBeenCalled()
    expect(props.complete).not.toHaveBeenCalled()
  })

  it('浏览器预览里源数显示示例，不冒充真实数据', async () => {
    const props = baseProps({ sourcePreviews: null, mode: 'replay' })
    const el = await render(<Onboarding {...props} />)
    expect(el.textContent).toContain('示例')
    expect(el.textContent).not.toContain('35 个源')
  })
})
