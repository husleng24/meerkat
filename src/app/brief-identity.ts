import type { Topic } from '../core/domain/types'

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

type FileTopic = Pick<Topic, 'id' | 'name'>

/** Keep readable names unless two topics share the same case-insensitive file stem. */
export function briefFileName(topic: FileTopic, topics: readonly FileTopic[], dateLabel: string, ext: string): string {
  const name = safePart(topic.name)
  const collision = topics.some((t) => t.id !== topic.id && safePart(t.name).toLowerCase() === name.toLowerCase())
  const date = safePart(dateLabel) || 'brief'
  const prefix = name ? `${name}-简报` : '简报'
  // Neither "~" nor the escaped ID can be confused with a sanitized name or a path separator.
  const suffix = collision
    ? '~' + topic.id.replace(/[^a-z0-9-]/g, (c) => '_' + c.charCodeAt(0).toString(16).padStart(4, '0'))
    : ''
  return `${prefix}${suffix}-${date}.${ext.replace(/^\./, '')}`
}
