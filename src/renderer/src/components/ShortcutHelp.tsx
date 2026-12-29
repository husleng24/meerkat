import { useLayoutEffect, useRef } from 'react'

export const SHORTCUTS: Array<{ keys: string[]; what: string }> = [
  { keys: ['j', 'k'], what: '下一条 / 上一条' },
  { keys: ['g', '⇧G'], what: '跳到首条 / 末条' },
  { keys: ['s'], what: '收藏' },
  { keys: ['o'], what: '打开原文' },
  { keys: ['m'], what: '标记已读' },
  { keys: ['h'], what: '隐藏 / 取消隐藏' },
  { keys: ['Ctrl/⌘', 'K'], what: '搜索' },
  { keys: ['?'], what: '打开这个面板' },
  { keys: ['Esc'], what: '关闭' }
]

interface Props {
  open: boolean
  onClose: () => void
}

export function ShortcutHelp({ open, onClose }: Props): React.JSX.Element | null {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])

  if (!open) return null

  function close() {
    // Let the browser restore the opener's focus before React unmounts the dialog.
    dialog.current?.close()
    onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="m-auto w-[420px] max-w-[calc(100vw-48px)] rounded-2xl bg-transparent text-ink backdrop:bg-ink/25 backdrop:backdrop-blur-[2px]"
      onClick={event => { if (event.target === event.currentTarget) close() }}
      onCancel={close}
      onKeyDown={event => {
        event.stopPropagation()
        if (!event.nativeEvent.isComposing && (event.key === 'Escape' || event.key === '?')) {
          event.preventDefault()
          close()
        }
      }}
      aria-label="快捷键"
    >
      <div className="card px-6 py-5">
        <div className="mb-3.5 flex items-baseline justify-between">
          <h2 className="text-[14px] font-bold tracking-[-0.01em] text-ink">快捷键</h2>
          <button
            onClick={close}
            aria-label="关闭"
            title="关闭 (Esc)"
            className="grid h-6 w-6 place-items-center rounded-md text-[13px] text-ink-3 transition-colors hover:bg-cream hover:text-ink"
          >
            ✕
          </button>
        </div>

        <ul className="space-y-1">
          {SHORTCUTS.map((s) => (
            <li key={s.what} className="flex items-center justify-between rounded-lg px-1.5 py-1.5">
              <span className="text-[12.5px] text-ink-2">{s.what}</span>
              <span className="flex items-center gap-1">
                {s.keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>

        <p className="mt-3 border-t border-rule pt-2.5 text-[12px] leading-relaxed text-ink-3">
          未选中条目时，按 j 从第一条开始。s、o、m、h 只操作选中条目。输入时阅读快捷键不生效。
        </p>
      </div>
    </dialog>
  )
}

function Kbd({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <kbd className="min-w-[22px] rounded border border-rule bg-cream px-1.5 py-0.5 text-center font-mono text-[10.5px] text-ink-2">
      {children}
    </kbd>
  )
}
