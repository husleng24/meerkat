interface Props {
  onOpenSettings: () => void
  onDismiss: () => void
}

/** Keep the setup action on the latest edition, separate from its permanent publication label. */
export function ModelPrompt({ onOpenSettings, onDismiss }: Props): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-rule bg-white px-4 py-3">
      <p className="min-w-0 flex-auto text-xs leading-[1.65] text-ink-2">
        本期仅聚合标题、来源和链接。接入模型后可生成三句话速览。
      </p>
      <button
        type="button"
        onClick={onOpenSettings}
        className="text-[11.5px] font-medium text-accent hover:underline"
      >
        去设置接模型
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="text-[11.5px] text-ink-3 transition-colors hover:text-ink"
      >
        以后再说
      </button>
    </div>
  )
}
