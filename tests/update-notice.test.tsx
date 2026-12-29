// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { RailPanels } from '../src/renderer/src/components/NavRail'
import type { UpdateCheckPayload } from '../src/renderer/src/lib/ipc-types'

let root: Root | null = null
let host: HTMLDivElement | null = null

const info: UpdateCheckPayload = {
  ok: true,
  current: '0.1.3',
  latest: 'v0.2.0',
  hasUpdate: true,
  url: 'https://github.com/husleng24/meerkat/releases/tag/v0.2.0',
  notes: '## 新版本\n\n- 侧栏升级入口',
  download: {
    name: 'Meerkat-0.2.0-arm64.dmg',
    url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-arm64.dmg'
  }
}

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

function button(el: ParentNode, text: string): HTMLButtonElement {
  return [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement
}

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  vi.restoreAllMocks()
})

describe('Sidebar update notice', () => {
  it('shows a compact icon and opens the update card', async () => {
    const open = vi.fn()
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: { latest: async () => info, onAvailable: () => () => {}, open }
    }
    const el = await render(<RailPanels />)
    const icon = el.querySelector('button') as HTMLButtonElement
    expect(icon.getAttribute('aria-label')).toContain('有新版本 v0.2.0')
    expect(el.querySelector('svg')).not.toBeNull()
    expect(el.textContent).not.toContain('发现新版本')

    await act(async () => icon.click())
    expect(el.textContent).toContain('发现新版本 v0.2.0')
    expect(el.textContent).toContain('已匹配此设备：Meerkat-0.2.0-arm64.dmg')
    expect(el.textContent).toContain('macOS 包已签名并公证')
    expect(el.textContent).toContain('下载安装包')
    expect(el.textContent).toContain('查看完整说明')
  })

  it('downloads the selected installer and links the release notes separately', async () => {
    const open = vi.fn()
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: { latest: async () => info, onAvailable: () => () => {}, open }
    }
    const el = await render(<RailPanels />)
    const icon = el.querySelector('button') as HTMLButtonElement

    await act(async () => icon.click())
    await act(async () => button(el, '下载安装包').click())
    expect(open).toHaveBeenLastCalledWith(info.download!.url)

    await act(async () => icon.click())
    await act(async () => button(el, '查看完整说明').click())
    expect(open).toHaveBeenLastCalledWith(info.url)
  })

  it('shows the Windows unsigned warning for an exe installer', async () => {
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: {
        latest: async () => ({
          ...info,
          download: {
            name: 'Meerkat-0.2.0-x64.exe',
            url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-x64.exe'
          }
        }),
        onAvailable: () => () => {},
        open: vi.fn()
      }
    }
    const el = await render(<RailPanels />)
    await act(async () => (el.querySelector('button') as HTMLButtonElement).click())
    expect(el.textContent).toContain('Windows 安装包未签名')
    expect(el.textContent).not.toContain('macOS 包已签名并公证')
  })

  it('falls back to the release page without a matching asset', async () => {
    const open = vi.fn()
    const withoutAsset = { ...info, download: undefined }
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: { latest: async () => withoutAsset, onAvailable: () => () => {}, open }
    }
    const fallback = await render(<RailPanels />)
    await act(async () => (fallback.querySelector('button') as HTMLButtonElement).click())
    expect(fallback.textContent).toContain('未找到匹配当前设备的安装包')
    expect(fallback.textContent).toContain('打开 Release 页')
    expect(fallback.textContent).not.toContain('查看完整说明')
    await act(async () => button(fallback, '打开 Release 页').click())
    expect(open).toHaveBeenLastCalledWith(info.url)
  })

  it('a successful check without an update clears an old notice', async () => {
    let push: ((v: UpdateCheckPayload) => void) | undefined
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: {
        latest: async () => info,
        onAvailable: (cb: (v: UpdateCheckPayload) => void) => {
          push = cb
          return () => {}
        },
        open: vi.fn()
      }
    }
    const el = await render(<RailPanels />)
    expect(el.querySelector('button')).not.toBeNull()
    await act(async () => el.querySelector('button')!.click())
    expect(el.querySelector('[role="dialog"]')).not.toBeNull()
    await act(async () => push!({ ...info, current: '0.2.0', hasUpdate: false, download: undefined }))
    expect(el.querySelector('button')).toBeNull()
    await act(async () => push!(info))
    expect(el.querySelector('button')?.getAttribute('aria-expanded')).toBe('false')
  })

  it('a late initial read cannot reopen a notice cleared by a newer check', async () => {
    const initial = Promise.withResolvers<UpdateCheckPayload>()
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: {
        latest: () => initial.promise,
        onAvailable: (notify: (v: UpdateCheckPayload) => void) => {
          notify({ ...info, hasUpdate: false })
          return () => {}
        }
      }
    }
    const el = await render(<RailPanels />)
    await act(async () => initial.resolve(info))
    expect(el.querySelector('button')).toBeNull()
  })

  it('renders nothing without an update', async () => {
    ;(window as unknown as { meerkat: unknown }).meerkat = {
      update: { latest: async () => ({ ...info, hasUpdate: false }), onAvailable: () => () => {}, open: vi.fn() }
    }
    const el = await render(<RailPanels />)
    expect(el.textContent).toBe('')
  })
})
