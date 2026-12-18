import { describe, it, expect } from 'vitest'
import { classifyIntent, hasAgentMention, stripMention } from '../src/app/agent-intent'

describe('@agent 意图', () => {
  it('直接请求有实质进展再提醒，识别为持续跟踪', () => {
    expect(classifyIntent('@agent 有实质进展再告诉我')).toBe('track')
    expect(classifyIntent('@agent 有进展再提醒我')).toBe('track')
    expect(classifyIntent('@agent 这件事有实质进展吗？')).toBe('ask')
  })

  it('明确说跟踪才落库', () => {
    expect(classifyIntent('@agent 帮我盯着这件事')).toBe('track')
    expect(classifyIntent('@agent 帮我盯着这件事：Orbit 本周会发布吗？')).toBe('track')
    expect(classifyIntent('@agent 持续关注英伟达')).toBe('track')
  })

  it('停止跟踪优先于跟踪', () => {
    expect(classifyIntent('@agent 别再跟踪了')).toBe('untrack')
    expect(classifyIntent('@agent 取消跟踪')).toBe('untrack')
  })

  it.each([
    '请取消“有实质进展再告诉我”',
    '别再帮我跟踪',
    '请不要启用有实质进展再告诉我',
    '停止「有进展再提醒我」',
    '不要再有实质进展再通知我',
    '不用再跟进了',
    '请关闭 "有实质进展再告诉我"'
  ])('停止命令覆盖完整的跟踪动作 · %s', (text) => {
    expect(classifyIntent('@agent ' + text)).toBe('untrack')
  })

  it.each([
    '“有实质进展再告诉我”是什么意思？',
    '怎么取消有进展再提醒我',
    '可以不要再跟踪了吗？',
    '如何开启“有实质进展再告诉我”',
    '请解释「有实质进展再告诉我」',
    '“取消跟踪”',
    '不要取消跟踪',
    '他建议有实质进展再告诉我',
    '这个事件引发了广泛关注',
    '有实质进展再告诉我是什么功能',
    '有实质进展再告诉我是什么意思',
    '我看到有人说 "有实质进展再告诉我"'
  ])('提问、引用或否定取消不会修改跟踪 · %s', (text) => {
    expect(classifyIntent('@agent ' + text)).toBe('ask')
  })

  it('明确开启引用的功能时仍然创建跟踪', () => {
    expect(classifyIntent('@agent 请开启“有实质进展再告诉我”')).toBe('track')
  })

  it.each([
    '有实质进展再告诉我能不能用',
    '有实质进展再告诉我可以关闭么',
    '关注度增加的原因',
    '取消跟踪会删除记录么',
    '取消跟踪能否撤销',
    '取消跟踪的后果',
    '跟踪这件事，算了，别跟踪了',
    '跟踪这个事件行不行',
    '跟踪一下，先不要提醒我',
    '关闭「有实质进展再告诉我」之后呢',
    '请取消跟踪再开启',
    '跟踪“这句话的含义”'
  ])('只有完整明确的操作才会改变订阅 · %s', (text) => {
    expect(classifyIntent('@agent ' + text)).toBe('ask')
  })

  it.each([
    '这个事件有实质进展再告诉我',
    '帮我持续跟踪这个事件',
    '请留意这条新闻。',
    '有实质进展再告诉我！',
    '请帮我跟踪一下这件事'
  ])('完整命令允许礼貌用语和句末标点 · %s', (text) => {
    expect(classifyIntent('@agent ' + text)).toBe('track')
  })

  it('整理时间线但不持续跟踪', () => {
    expect(classifyIntent('@agent 整理一下时间线')).toBe('timeline')
    expect(classifyIntent('@agent 梳理来龙去脉')).toBe('timeline')
  })

  it('问句走问答，不建 story', () => {
    expect(classifyIntent('@agent 这件事是真的吗？')).toBe('ask')
    expect(classifyIntent('@agent 英伟达回应了吗')).toBe('ask')
  })

  it('mention 识别与剥离', () => {
    expect(hasAgentMention('@agent 你好')).toBe(true)
    expect(hasAgentMention('@Agent 你好')).toBe(true)
    expect(stripMention('@agent 这件事是真的吗？')).toBe('这件事是真的吗？')
    expect(stripMention('@meerkat 整理')).toBe('整理')
  })
})
