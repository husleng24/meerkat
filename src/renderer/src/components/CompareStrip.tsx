import type { BriefComparison, CompareEntry } from '../lib/compareBriefs'

interface Props {
  comparison: BriefComparison
  previousDate: string
  /** Only entries in the current edition have a card to jump to. */
  onJump: (key: string) => void
}

const MAX_PER_GROUP = 8

function shortDate(date: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(date)
  return m ? `${m[1]}-${m[2]}` : date
}

export function CompareStrip({ comparison, previousDate, onJump }: Props): React.JSX.Element {
  const { added, carried, dropped, todayTotal, yesterdayTotal } = comparison

  return (
    <section className="card mt-2 mb-1 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <h2 className="text-[12px] font-semibold text-ink">与 {shortDate(previousDate)} 对比</h2>
        <Chip label="上期未列出" value={added.length} tone="accent" />
        <Chip label="再次提及" value={carried.length} tone="plain" />
        <Chip label="本期未列出" value={dropped.length} tone="muted" />
      </div>
      <div className="border-t border-rule px-4 py-3">
        <p className="mb-3 text-[12px] leading-relaxed text-ink-3">
          本期 {todayTotal} 条 · 上期 {yesterdayTotal} 条。按相同链接或相似标题匹配，仅对照两期清单。标题和链接都变更时可能漏配。
        </p>

        <Group title="上期未列出" entries={added} onJump={onJump} />
        <Group title="再次提及" entries={carried} onJump={onJump} previousOf={(e) => e.previousTitle} />
        <Group title="本期未列出" entries={dropped} tone="muted" />
      </div>
    </section>
  )
}

function Chip({
  label,
  value,
  tone
}: {
  label: string
  value: number
  tone: 'accent' | 'plain' | 'muted'
}): React.JSX.Element {
  const cls =
    tone === 'accent' && value > 0
      ? 'bg-accent-soft text-accent'
      : tone === 'muted'
        ? 'bg-cream text-ink-3'
        : 'bg-cream text-ink-2'
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${cls}`}>
      {label} {value}
    </span>
  )
}

function Group<T extends CompareEntry>({
  title,
  entries,
  onJump,
  previousOf,
  tone
}: {
  title: string
  entries: T[]
  onJump?: (key: string) => void
  previousOf?: (e: T) => string
  tone?: 'muted'
}): React.JSX.Element | null {
  if (entries.length === 0) return null
  return (
    <div className="mb-3 last:mb-0">
      <h3 className="mb-1 pl-2.5 text-[11px] font-semibold tracking-[0.08em] text-ink-3">{title}</h3>
      <ul>
        {entries.slice(0, MAX_PER_GROUP).map((e) => {
          const prevTitle = previousOf ? previousOf(e) : ''
          const body = (
            <>
              <span className={`block text-[12.5px] leading-[1.6] ${tone === 'muted' ? 'text-ink-3' : 'text-ink'}`}>
                {e.title}
              </span>
              {prevTitle && prevTitle !== e.title && (
                <span className="mt-0.5 block text-[11px] leading-[1.5] text-ink-3">上一期写的是「{prevTitle}」</span>
              )}
            </>
          )
          return (
            <li key={e.key}>
              {onJump ? (
                <button
                  type="button"
                  onClick={() => onJump(e.key)}
                  className="flex w-full items-baseline gap-2 rounded-lg px-2.5 py-1 text-left hover:bg-cream"
                >
                  <span className="shrink-0 text-[10px] text-ink-3">{e.section}</span>
                  <span className="min-w-0 flex-1">{body}</span>
                </button>
              ) : (
                <div className="flex items-baseline gap-2 px-2.5 py-1">
                  <span className="shrink-0 text-[10px] text-ink-3">{e.section}</span>
                  <span className="min-w-0 flex-1">{body}</span>
                </div>
              )}
            </li>
          )
        })}
        {entries.length > MAX_PER_GROUP && (
          <li className="px-2.5 py-1 text-[11px] text-ink-3">还有 {entries.length - MAX_PER_GROUP} 条没列</li>
        )}
      </ul>
    </div>
  )
}
