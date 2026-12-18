const BEIJING_OFFSET = 8 * 3_600_000
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** Editions use Beijing time (UTC+8) independently of the machine's local schedule. */
export function briefDay(ms: number) {
  const beijing = new Date(ms + BEIJING_OFFSET)
  const iso = beijing.toISOString()
  return {
    date: iso.slice(0, 10),
    time: iso.slice(11, 16),
    weekday: WEEKDAYS[beijing.getUTCDay()]!,
    start: beijing.setUTCHours(0, 0, 0, 0) - BEIJING_OFFSET
  }
}

/** The topic and edition determine both the H1 and notification title. */
export function briefTitle(topicName: string, dateLabel: string, weekday: string): string {
  return `${topicName} 简报 · ${dateLabel}（${weekday}）`
}

function safePart(s: string): string {
  return (s ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^\w\u4e00-\u9fff.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^\.+|\.+$/g, '')
}

export function briefFileName(topicName: string, dateLabel: string, ext: string): string {
  const topic = safePart(topicName)
  const date = safePart(dateLabel) || 'brief'
  const prefix = topic ? `${topic}-简报` : '简报'
  return `${prefix}-${date}.${ext.replace(/^\./, '')}`
}
