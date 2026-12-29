import { useEffect, useRef, useState } from 'react'
import type { UpdateCheckPayload } from '../lib/ipc-types'

/**
 * Sidebar update entry.
 *
 * Quiet 36px icon + dot: only visible when a newer release exists. The card
 * links directly to the installer matching this device; it never installs or
 * replaces the app itself.
 */

function installHint(download: UpdateCheckPayload['download']): string {
  const name = download?.name.toLowerCase() ?? ''
  if (name.endsWith('.dmg')) {
    return 'macOS 包已签名并公证。下载后退出 Meerkat，打开 dmg 把应用拖进「应用程序」，再重新打开；数据会自动保留。'
  }
  if (name.endsWith('.exe')) {
    return 'Windows 安装包未签名；SmartScreen 选「更多信息 → 仍要运行」。安装前先退出托盘里的 Meerkat，数据会自动保留。'
  }
  return '未找到匹配当前设备的安装包，请打开 Release 页选择。安装前先退出 Meerkat，数据会自动保留。'
}

export function UpdateNotice({ open, setOpen }: {
  open: boolean
  setOpen: (open: boolean) => void
}): React.JSX.Element | null {
  const [info, setInfo] = useState<UpdateCheckPayload | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)

  const close = (): void => {
    setOpen(false)
    trigger.current?.focus()
  }

  useEffect(() => {
    const api = window.meerkat?.update
    if (!api) return
    let current = true
    void api.latest().then(v => { if (current && v) setInfo(v) })
    const off = api.onAvailable(v => {
      current = false
      setInfo(v)
    })
    return () => { current = false; off() }
  }, [])

  useEffect(() => {
    if (!open) return
    if (!info?.hasUpdate || !info.url) {
      setOpen(false)
      return
    }
    closeButton.current?.focus()
    const onPointerDown = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, info, setOpen])

  if (!info?.hasUpdate || !info.url) return null

  const openUrl = (url: string): void => {
    void window.meerkat?.update?.open(url)
    close()
  }
  const download = info.download
  const primaryUrl = download?.url ?? info.url
  const notes = info.notes?.replace(/\r\n/g, '\n').trim() ?? ''
  const notesPreview = notes
    .split('\n')
    .map((line) => line.replace(/^#{1,6}\s*/, '').replace(/^[-*]\s+/, '· ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 700)

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        ref={trigger}
        onClick={() => setOpen(!open)}
        aria-label={`有新版本 ${info.latest}，查看更新`}
        aria-expanded={open}
        title={`当前 v${info.current}，有新版本 ${info.latest}`}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-accent/30 bg-accent-soft text-accent transition-colors hover:bg-accent-soft/70"
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2.2v7.1M5.2 6.5 8 9.3l2.8-2.8M3 12.7h10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-alert ring-2 ring-white" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="软件更新"
          className="absolute bottom-full left-0 z-40 mb-2 max-h-[calc(100vh-132px)] w-[300px] overflow-y-auto rounded-xl border border-rule bg-white p-3.5 shadow-xl"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-bold text-ink">发现新版本 {info.latest}</p>
              <p className="mt-0.5 text-[10.5px] text-ink-3">当前 v{info.current}</p>
            </div>
            <button ref={closeButton} onClick={close} aria-label="关闭" className="text-[14px] leading-none text-ink-3 hover:text-ink">
              ×
            </button>
          </div>

          {notes && (
            <p className="mt-2.5 max-h-[120px] overflow-y-auto whitespace-pre-wrap rounded-lg bg-cream/60 px-2.5 py-2 text-[10.5px] leading-5 text-ink-2">
              {notesPreview}
            </p>
          )}

          {download && (
            <p className="mt-2 break-all text-[10px] leading-4 text-ink-3">已匹配此设备：{download.name}</p>
          )}
          <p className="mt-1 text-[10px] leading-4 text-ink-3">{installHint(download)}</p>

          <div className="mt-2.5 flex items-center gap-2">
            <button onClick={() => openUrl(primaryUrl)} className="rounded-lg bg-ink px-2.5 py-1.5 text-[10.5px] font-medium text-paper">
              {download ? '下载安装包' : '打开 Release 页'}
            </button>
            {download && (
              <button onClick={() => openUrl(info.url!)} className="rounded-lg border border-cream px-2.5 py-1.5 text-[10.5px] text-ink-2 hover:border-accent">
                查看完整说明
              </button>
            )}
            <button onClick={close} className="ml-auto text-[10.5px] text-ink-3 hover:text-ink">
              稍后
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
