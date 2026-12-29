import { useCallback, useState } from 'react'
import { ChatWidget, type ChatContext } from './ChatWidget'
import { UpdateNotice } from './UpdateNotice'

interface Props {
  chat?: ChatContext
  active: string
  attentionSources: number
  tracking?: { active: number; quiet: number; pendingCount: number }
  onNavigate: (id: string) => void
}

interface RailItem {
  id: string
  label: string
  icon: React.JSX.Element
}

const iconProps = {
  width: 17,
  height: 17,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.35,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true
}

function HomeIcon(): React.JSX.Element {
  return (
    <svg {...iconProps}>
      <path d="M2.4 7.2 8 2.5l5.6 4.7v5.4a.9.9 0 0 1-.9.9H3.3a.9.9 0 0 1-.9-.9V7.2Z" />
      <path d="M6.2 13.5V9.8h3.6v3.7" />
    </svg>
  )
}
function TrackingIcon(): React.JSX.Element {
  return (
    <svg {...iconProps}>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" />
      <path d="M8 2.5v2M13.5 8h-2" />
    </svg>
  )
}
function LayersIcon(): React.JSX.Element {
  return (
    <svg {...iconProps}>
      <path d="m8 2.3 5.2 2.8L8 7.9 2.8 5.1 8 2.3Z" />
      <path d="m3 8 5 2.7L13 8M3 10.7l5 2.7 5-2.7" />
    </svg>
  )
}
function ReviewIcon(): React.JSX.Element {
  return (
    <svg {...iconProps}>
      <rect x="3" y="2.4" width="10" height="11.2" rx="1.6" />
      <path d="M5.4 5.6h5.2M5.4 8h5.2M5.4 10.4h3.2" />
    </svg>
  )
}
function GearIcon(): React.JSX.Element {
  return (
    <svg {...iconProps}>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.9v1.4M8 12.7v1.4M14.1 8h-1.4M3.3 8H1.9M12.3 3.7l-1 1M4.7 11.3l-1 1M12.3 12.3l-1-1M4.7 4.7l-1-1" />
    </svg>
  )
}

const LIBRARY = [
  ['search', '搜索'], ['timeline', '历史简报'], ['videos', '视频解读'], ['entities', '实体']
] as const

export function isLibrary(id: string): boolean {
  return LIBRARY.some(([page]) => page === id)
}

export function LibraryNavigation({ active, onNavigate }: Pick<Props, 'active' | 'onNavigate'>): React.JSX.Element {
  return (
    <nav aria-label="资料库" className="flex gap-1">
      {LIBRARY.map(([id, label]) => (
        <button key={id} type="button" onClick={() => onNavigate(id)}
          aria-current={active === id ? 'page' : undefined}
          className={['rounded-lg px-3 py-1.5 text-[13px]',
            active === id ? 'bg-accent-soft font-semibold text-accent' : 'text-ink-2 hover:bg-white hover:text-ink'
          ].join(' ')}>
          {label}
        </button>
      ))}
    </nav>
  )
}

const ITEMS: RailItem[] = [
  { id: 'today', label: '今日', icon: <HomeIcon /> },
  { id: 'stories', label: '跟踪', icon: <TrackingIcon /> },
  { id: 'review', label: '周回顾', icon: <ReviewIcon /> },
  { id: 'search', label: '资料库', icon: <LayersIcon /> },
  { id: 'settings', label: '设置', icon: <GearIcon /> }
]

export function NavRail({ active, attentionSources, tracking, onNavigate, chat }: Props): React.JSX.Element {
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
  const current = isLibrary(active) ? 'search' : active === 'sources' ? 'settings' : active
  return (
    <div
      className={`relative flex w-[64px] shrink-0 flex-col items-center gap-1 bg-white pb-4 ${isMac ? 'pt-10' : 'pt-3'}`}
    >
      {/* The macOS traffic lights span both columns. Start the rule below them. */}
      <span aria-hidden="true" className={`absolute bottom-0 right-0 w-px bg-rule ${isMac ? 'top-10' : 'top-0'}`} />
      <nav aria-label="全局导航" className="flex flex-col gap-1">
        {ITEMS.map(({ id, label, icon }) => {
          const status = id === 'stories' ? tracking : undefined
          const title = status
            ? `跟踪 · ${status.active} 个进行中 · ${status.pendingCount} 条进展待看`
            : id === 'today' ? '今日简报' : label
          return (
            <div key={id} className="relative">
              <button
                type="button" onClick={() => onNavigate(id)}
                aria-label={label} aria-current={current === id ? 'page' : undefined} title={title}
                className={[
                  'flex h-[54px] w-[52px] flex-col items-center justify-center gap-1 rounded-lg text-[11px] transition-colors',
                  current === id ? 'bg-accent-soft font-semibold text-accent' : 'text-ink-2 hover:bg-cream hover:text-ink'
                ].join(' ')}
              >
                {icon}
                {label}
                {status && status.quiet > 0 && (
                  <span aria-label={`${status.quiet} 个跟踪很久没有新进展`}
                    className="absolute left-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-alert ring-2 ring-white" />
                )}
                {status && status.pendingCount > 0 && (
                  <span aria-label={`${status.pendingCount} 条进展待看`} className="absolute right-0 top-0 min-w-[15px] rounded-full bg-accent px-1 text-[10px] leading-[15px] text-white">
                    {status.pendingCount > 9 ? '9+' : status.pendingCount}
                  </span>
                )}
              </button>
              {id === 'settings' && attentionSources > 0 && (
                <button type="button" onClick={() => onNavigate('sources')}
                  aria-label={`${attentionSources} 个事实源需关注`} title={`检查 ${attentionSources} 个需关注的事实源`}
                  className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full hover:bg-alert/10">
                  <span className="h-2 w-2 rounded-full bg-alert ring-2 ring-white" />
                </button>
              )}
            </div>
          )
        })}
      </nav>
      <div className="mt-auto flex flex-col items-center gap-3 pt-3">
        <RailPanels chat={chat} />
      </div>
    </div>
  )
}

const chatPreference = 'meerkat.chat.open'
type Panel = 'chat' | 'update' | null

function initialPanel(): Panel {
  try {
    return localStorage.getItem(chatPreference) === '1' ? 'chat' : null
  } catch {
    return null
  }
}

/** Both launchers share the same space. Keep their drafts mounted when switching panels. */
export function RailPanels({ chat }: { chat?: ChatContext }) {
  const [panel, setPanel] = useState(initialPanel)
  const show = useCallback((next: Panel) => {
    setPanel(next)
    try {
      localStorage.setItem(chatPreference, next === 'chat' ? '1' : '0')
    } catch {
      // The current window can still switch panels without persistent preferences.
    }
  }, [])
  const showChat = useCallback((open: boolean) => show(open ? 'chat' : null), [show])
  const showUpdate = useCallback((open: boolean) => show(open ? 'update' : null), [show])
  return (
    <>
      <UpdateNotice open={panel === 'update'} setOpen={showUpdate} />
      {chat && <ChatWidget {...chat} open={panel === 'chat'} setOpen={showChat} />}
    </>
  )
}
