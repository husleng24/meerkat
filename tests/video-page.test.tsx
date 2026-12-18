// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { VideoPage } from '../src/renderer/src/components/VideoPage'
import type { VideoReportPayload } from '../src/renderer/src/lib/ipc-types'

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

function report(): VideoReportPayload {
  return {
    id: 'r1',
    creatorId: 'c1',
    videoId: 'v1',
    title: '视频一',
    url: 'https://youtube.com/watch?v=v1',
    transcriptMd: '完整字幕',
    summaryMd: '## 总结\n\n这是生成后的解读。',
    model: 'test',
    createdAt: 1,
    updatedAt: 1
  }
}

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function listing(creatorId: string, title: string) {
  return {
    ok: true, creator: { id: creatorId },
    videos: [{ creatorId, videoId: creatorId + '001', title, url: 'https://youtube.com/watch?v=' + creatorId + '001', hasReport: false }]
  }
}

async function switcher() {
  const requests: Array<ReturnType<typeof Promise.withResolvers<ReturnType<typeof listing>>>> = []
  const generate = vi.fn(async () => ({ ok: false, error: '测试停止' }))
  const list = vi.fn(() => {
    const request = Promise.withResolvers<ReturnType<typeof listing>>()
    requests.push(request)
    return request.promise
  })
  vi.stubGlobal('meerkat', { videos: {
    creators: async () => [{ id: 'ca', name: '博主甲' }, { id: 'cb', name: '博主乙' }],
    list, generate, getReport: async () => null
  } })
  const el = await render(<VideoPage />)
  const click = async (name: string) => {
    const target = [...el.querySelectorAll('button')].find(b => b.textContent?.includes(name))
    expect(target, name).toBeDefined()
    await act(async () => target!.click())
  }
  return { generate, requests, click, el }
}

describe('视频列表按请求与博主隔离', () => {
  it('乙先返回时丢弃甲的迟到响应，提交只包含所选视频的身份', async () => {
    const { requests, click, el, generate } = await switcher()
    await click('博主乙')
    await act(async () => requests[1]!.resolve(listing('cb', '视频乙')))
    await act(async () => requests[0]!.resolve(listing('ca', '视频甲')))
    expect(el.textContent).not.toContain('视频甲')
    await click('视频乙')
    expect(generate).toHaveBeenCalledWith({ creatorId: 'cb', videoId: 'cb001' })
  })

  it('切换后立即移除旧列表，读取期间不能点到旧视频', async () => {
    const { requests, click, el } = await switcher()
    await act(async () => requests[0]!.resolve(listing('ca', '视频甲')))
    expect(el.textContent).toContain('视频甲')
    await click('博主乙')
    expect(el.textContent).toContain('读取中')
    expect(el.textContent).not.toContain('视频甲')
    await act(async () => requests[1]!.resolve(listing('cb', '视频乙')))
    expect(el.textContent).toContain('视频乙')
  })

  it('甲乙甲连续切换时，即使第一次甲最后成功也不能覆盖新列表', async () => {
    const { requests, click, el } = await switcher()
    await click('博主乙')
    await click('博主甲')
    await act(async () => requests[2]!.resolve(listing('ca', '新视频甲')))
    await act(async () => requests[1]!.resolve(listing('cb', '视频乙')))
    await act(async () => requests[0]!.resolve(listing('ca', '旧视频甲')))
    expect(el.textContent).toContain('新视频甲')
    expect(el.textContent).not.toContain('旧视频甲')
    expect(el.textContent).not.toContain('视频乙')
  })

  it('结果标注的归属与当前博主不一致时拒绝展示', async () => {
    const { requests, el } = await switcher()
    await act(async () => requests[0]!.resolve(listing('cb', '视频乙')))
    expect(el.textContent).not.toContain('视频乙')
    expect(el.textContent).toContain('归属')
  })
})

describe('视频解读的生成状态', () => {
  it('点击后先显示生成中，完成后才换成报告', async () => {
    let finish!: (value: { ok: boolean; report: VideoReportPayload }) => void
    const generate = vi.fn(
      () =>
        new Promise<{ ok: boolean; report: VideoReportPayload }>((resolve) => {
          finish = resolve
        })
    )
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      videos: {
        creators: async () => [
          { id: 'c1', channelId: 'ch1', name: '测试博主', createdAt: 1, updatedAt: 1 }
        ],
        addCreator: vi.fn(),
        removeCreator: vi.fn(),
        list: async () => ({
          ok: true,
          videos: [
            { creatorId: 'c1', videoId: 'v1', title: '视频一', url: 'https://youtube.com/watch?v=v1', hasReport: false }
          ]
        }),
        getReport: async () => null,
        generate,
        export: vi.fn(),
        removeReport: vi.fn()
      }
    }

    const el = await render(<VideoPage />)
    await act(async () => new Promise((r) => setTimeout(r, 0)))
    const item = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('视频一'))!
    await act(async () => item.click())

    expect(el.textContent).toContain('正在生成这期视频的解读')
    expect(el.textContent).toContain('生成中…')
    expect(el.textContent).not.toContain('这是生成后的解读')

    await act(async () => finish({ ok: true, report: report() }))
    await act(async () => new Promise((r) => setTimeout(r, 0)))
    expect(el.textContent).toContain('这是生成后的解读')
    expect(el.textContent).not.toContain('正在生成这期视频的解读')
  })
})
