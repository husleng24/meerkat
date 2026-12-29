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
  const reading = current === 'today'
  return (
    <div className={[
      'relative flex shrink-0 flex-col items-center',
      reading ? 'w-[clamp(116px,10vw,150px)] gap-2 pb-[5vh] max-[900px]:w-[78px]' : 'w-[64px] gap-1 bg-white pb-4',
      isMac ? 'pt-10' : reading ? 'pt-[2.5vh]' : 'pt-3'
    ].join(' ')}>
      {/* The macOS traffic lights span both columns. Start the rule below them. */}
      {!reading && <span aria-hidden="true" className={`absolute bottom-0 right-0 w-px bg-rule ${isMac ? 'top-10' : 'top-0'}`} />}
      <nav aria-label="全局导航" className={reading ? 'flex w-full flex-1 flex-col justify-start gap-[1vh]' : 'flex flex-col gap-1'}>
        {ITEMS.map(({ id, label, icon }) => {
          const status = id === 'stories' ? tracking : undefined
          const title = status
            ? `跟踪 · ${status.active} 个进行中 · ${status.pendingCount} 条进展待看`
            : id === 'today' ? '今日简报' : label
          return (
            <div key={id} className={reading && id === 'settings' ? 'relative mt-auto' : 'relative'}>
              <button
                type="button" onClick={() => onNavigate(id)}
                aria-label={label} aria-current={current === id ? 'page' : undefined} title={title}
                className={reading
                  ? 'flex h-[clamp(40px,5vh,54px)] w-full items-center pl-[41%] text-[clamp(16px,1.36vw,20px)] text-ink underline-offset-4 hover:text-accent hover:underline max-[900px]:pl-5 max-[900px]:text-[14px]'
                  : [
                      'flex h-[54px] w-[52px] flex-col items-center justify-center gap-1 rounded-lg text-[11px] transition-colors',
                      current === id ? 'bg-accent-soft font-semibold text-accent' : 'text-ink-2 hover:bg-cream hover:text-ink'
                    ].join(' ')}
              >
                {!reading && icon}
                {reading && current === id && (
                  <span aria-hidden="true" className="absolute left-[27%] size-2 rounded-full bg-[#b86246] max-[900px]:left-1.5 max-[900px]:size-1.5" />
                )}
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
      <div className={reading ? 'contents' : 'mt-auto flex flex-col items-center gap-3 pt-3'}>
        <RailPanels chat={chat} reading={reading} />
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

/** Only one panel is open at a time. Keep the chat mounted when its launcher moves. */
export function RailPanels({ chat, reading = false }: { chat?: ChatContext; reading?: boolean }) {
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
  const logo = reading ? <img src="./icon-meerkat-64.png" alt="" className="size-[clamp(24px,2vw,30px)]" /> : null
  return (
    <>
      <UpdateNotice open={panel === 'update'} setOpen={showUpdate} />
      <div className={reading ? 'order-first mb-[3.5vh] grid size-[clamp(36px,3vw,46px)] place-items-center' : 'contents'}>
        {chat ? <ChatWidget {...chat} launcher={logo} open={panel === 'chat'} setOpen={showChat} /> : logo}
      </div>
    </>
  )
}
