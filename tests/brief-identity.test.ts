import { describe, it, expect } from 'vitest'
import { briefDay, briefFileName, briefTitle } from '../src/app/brief-identity'

function singleTopicFileName(name: string, date: string, ext: string): string {
  const topic = { id: 'test', name }
  return briefFileName(topic, [topic], date, ext)
}

it('北京时间跨年时日期、星期和零点一致', () => {
  expect(briefDay(Date.parse('2026-10-30T04:00:00Z')).weekday).toBe('周五')
  const nextYear = Date.parse('2026-12-31T16:00:00Z')
  expect(briefDay(nextYear - 1)).toMatchObject({ date: '2026-12-31', weekday: '周四', start: nextYear - 86_400_000 })
  expect(briefDay(nextYear)).toMatchObject({ date: '2027-01-01', weekday: '周五', start: nextYear })
})

describe('简报标题', () => {
  it('带上主题名，多主题下才能分辨归属', () => {
    expect(briefTitle('芯片与算力', '2026-11-12', '周四')).toBe('芯片与算力 简报 · 2026-11-12（周四）')
  })

  it('默认主题也走同一规则，不再特殊对待「AI」', () => {
    expect(briefTitle('AI 综合', '2026-11-12', '周四')).toBe('AI 综合 简报 · 2026-11-12（周四）')
  })
})

describe('导出文件名', () => {
  it('冲突后备标识区分大小写与路径分隔符，顺序不影响结果', () => {
    const topics = ['a', 'A', '/', '_002f'].map((id) => ({ id, name: 'AI' }))
    const files = topics.map((t) => briefFileName(t, topics, '2026-11-12', 'md'))
    expect(new Set(files.map((file) => file.toLowerCase())).size).toBe(topics.length)
    expect(files.join('')).not.toMatch(/[\\/]/)
    expect(topics.map((t) => briefFileName(t, [...topics].reverse(), '2026-11-12', 'md'))).toEqual(files)
  })

  it('文件名带主题与日期，两个主题同一天不会互相覆盖', () => {
    expect(singleTopicFileName('芯片与算力', '2026-11-12', 'md')).toBe('芯片与算力-简报-2026-11-12.md')
    expect(singleTopicFileName('政策与安全', '2026-11-12', 'md')).toBe('政策与安全-简报-2026-11-12.md')
    expect(singleTopicFileName('芯片与算力', '2026-11-12', 'md')).not.toBe(
      singleTopicFileName('政策与安全', '2026-11-12', 'md')
    )
  })

  it('去掉空白、把路径分隔符等非法字符换成 -', () => {
    expect(singleTopicFileName('AI 综合', '2026-11-12', 'pdf')).toBe('AI综合-简报-2026-11-12.pdf')
    expect(singleTopicFileName('AI/安全', '2026-11-12', 'html')).toBe('AI-安全-简报-2026-11-12.html')
    expect(singleTopicFileName(' ..  ', '2026-11-12', 'md')).toBe('简报-2026-11-12.md')
  })

  it('主题为空时只留「简报」，日期为空时兜底 brief，避免生成空文件名', () => {
    expect(singleTopicFileName('', '2026-11-12', 'md')).toBe('简报-2026-11-12.md')
    expect(singleTopicFileName('芯片', '', 'md')).toBe('芯片-简报-brief.md')
  })

  it('扩展名前带不带点都能工作', () => {
    expect(singleTopicFileName('芯片', '2026-11-12', '.md')).toBe('芯片-简报-2026-11-12.md')
  })
})
