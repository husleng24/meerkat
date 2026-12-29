const groups = [
  {
    name: '常用',
    pages: [
      ['topics', '主题与领域'],
      ['sources', '本主题订阅'],
      ['all-sources', '管理全部事实源'],
      ['schedule', '每日排程'],
      ['model-keys', '模型与密钥']
    ]
  },
  {
    name: '更多设置',
    pages: [
      ['selection', '选材策略'],
      ['style', '简报风格'],
      ['run', '运行与导出'],
      ['delivery-settings', '每日推送'],
      ['account', '账号']
    ]
  },
  {
    name: '帮助',
    pages: [
      ['about', '关于与反馈'],
      ['diagnostics', '排查问题']
    ]
  }
] as const

export type SettingsSection = (typeof groups)[number]['pages'][number][0]

export function SettingsNavigation({
  active, onSelect
}: {
  active: SettingsSection
  onSelect: (section: SettingsSection) => void
}): React.JSX.Element {
  const mac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
  return (
    <nav aria-label="设置分类" className={[
      'flex shrink-0 items-center gap-4 border-rule bg-white px-6 pb-3 max-[880px]:border-b',
      'min-[880px]:w-[190px] min-[880px]:flex-col min-[880px]:items-stretch min-[880px]:gap-0 min-[880px]:border-r min-[880px]:px-3 min-[880px]:pb-0',
      mac ? 'pt-10' : 'pt-5'
    ].join(' ')}>
      <h1 className="text-[19px] font-bold tracking-tight min-[880px]:px-3">设置</h1>
      <select aria-label="设置分类" value={active} onChange={e => onSelect(e.target.value as SettingsSection)}
        className="rounded-lg border border-rule bg-white px-3 py-1.5 text-[13px] min-[880px]:hidden">
        {groups.map(group => (
          <optgroup label={group.name} key={group.name}>
            {group.pages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </optgroup>
        ))}
      </select>
      <div className="min-h-0 overflow-y-auto pb-5 max-[880px]:hidden">
        {groups.map(group => (
          <div key={group.name} className="mt-5 space-y-0.5">
            <div className="mb-1 px-3 text-[11.5px] font-medium text-ink-3">{group.name}</div>
            {group.pages.map(([id, label]) => (
              <button key={id} type="button" aria-current={id === active ? 'page' : undefined}
                onClick={() => onSelect(id)}
                className={[
                  'block w-full rounded-lg px-3 py-2 text-left text-[13px] outline-offset-[-2px]',
                  id === active ? 'bg-accent-soft font-semibold text-accent' : 'text-ink-2 hover:bg-cream hover:text-ink'
                ].join(' ')}>
                {label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </nav>
  )
}
