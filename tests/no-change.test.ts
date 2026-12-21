import { describe, expect, it } from 'vitest'
import { extractBriefSummary } from '../src/app/brief-summary'
import { allSourcesFailed, NO_CHANGE_MIN_ITEMS, renderNoChangeBrief, shouldSkipBrief } from '../src/app/no-change'

describe('没有新条目的简报', () => {
  it('候选不足阈值时跳过成稿', () => {
    expect(shouldSkipBrief({ length: 0 })).toBe(true)
    expect(shouldSkipBrief({ length: NO_CHANGE_MIN_ITEMS - 1 })).toBe(true)
    expect(shouldSkipBrief({ length: NO_CHANGE_MIN_ITEMS })).toBe(false)
  })

  it('只说明本期简报没有新条目，并给出检查范围', () => {
    const md = renderNoChangeBrief({
      topicName: 'AI 创业公司',
      dateLabel: '2026-11-16',
      weekday: '周一',
      windowHours: 48,
      sourceCount: 8,
      failedSources: 0,
      droppedAsBriefed: 5
    })
    expect(md).toContain('AI 创业公司')
    expect(md).toContain('## 本期简报没有新条目')
    expect(md).not.toMatch(/改变判断|明天再看/)
    expect(md).toContain('8 个信息源')
    expect(md).toContain('0 条新候选')
    expect(md).toContain('另有 5 条已被往期简报收录')
    expect(md).not.toContain('## 模型与产品')
  })

  it('全部源失败时不能下「没有变化」的结论', () => {
    expect(allSourcesFailed([{ ok: false }, { ok: false }])).toBe(true)
    expect(allSourcesFailed([{ ok: true }, { ok: false }])).toBe(false)
    expect(allSourcesFailed([])).toBe(false)
  })

  it('部分源失败时明确提示可能是抓取问题', () => {
    const md = renderNoChangeBrief({
      topicName: 'AI 综合',
      dateLabel: '2026-11-16',
      weekday: '周一',
      windowHours: 48,
      sourceCount: 8,
      failedSources: 2,
      droppedAsBriefed: 0
    })
    expect(md).toContain('2 个信息源抓取失败')
    expect(md).toContain('覆盖不全')
    expect(extractBriefSummary(md)).toContain('2 个信息源抓取失败')
    expect(md).not.toContain('本期简报没有新条目')
    expect(md).not.toContain('这不是抓取失败')
  })

  it('部分源失败且已有旧闻时，两个事实都保留', () => {
    const md = renderNoChangeBrief({
      topicName: 'AI 综合',
      dateLabel: '2026-11-16',
      weekday: '周一',
      windowHours: 48,
      sourceCount: 8,
      failedSources: 2,
      droppedAsBriefed: 5
    })
    expect(md).toContain('2 个信息源抓取失败')
    expect(md).toContain('5 条已被往期简报收录')
  })

  it('没有旧闻时只报告本次抓取情况，不推断外界没有新事实', () => {
    const md = renderNoChangeBrief({
      topicName: 'AI 综合',
      dateLabel: '2026-11-16',
      weekday: '周一',
      windowHours: 48,
      sourceCount: 3,
      failedSources: 0,
      droppedAsBriefed: 0
    })
    expect(md).toContain('本次采集未报告抓取失败')
    expect(md).not.toMatch(/改变判断|明天再看/)
  })
})
