import { describe, expect, it } from 'vitest'
import type { StoryEvidence, StoryUpdate } from '../src/core/domain/types'
import { progressTracker, type ProgressContext, type ProgressHistory } from '../src/app/story-signal'

const evidence = (title: string, summary = ''): StoryEvidence => ({
  itemId: title, title, summary, url: 'https://example.org/' + encodeURIComponent(title), sourceName: '发布记录'
})
const story = { aliases: ['Orbit'], query: 'Orbit 计划支持自托管 SAML 登录' }
const condition = '自托管正式版支持 SAML'
const beta = evidence('Orbit 自托管版开放 SAML 测试')
const release = evidence('Orbit 3.8 自托管正式版已支持 SAML 登录')
const withdrawn = evidence('Orbit 3.8 官方撤回自托管正式版支持 SAML 的公告')
const evaluate = (item: StoryEvidence, options: Partial<ProgressContext & ProgressHistory> = {}) =>
  progressTracker({ targets: [story], watch: { mode: 'progress' }, ...options })
    .compare({ known: [evidence(story.query)], ...options })(item)?.signal

describe('本地跟踪的实质进展', () => {
  it.each([
    'Orbit 自托管 SAML 登录使用教程',
    'Orbit 自托管正式版 SAML 登录指南',
    'OrbitX 发布自托管 SAML 登录',
    'Orbit 自托管 SAML 将在未来发布',
    'Orbit 3.8 自托管 SAML 正式上线时间尚不明确',
    'Orbit 自托管 SAML 从未正式发布',
    '传闻 Orbit 自托管 SAML 正式上线',
    'Orbit 3.8 自托管 SAML 发布会回顾',
    'Orbit 自托管 SAML 公告并未撤回',
    'Orbit 官方宣布即将支持自托管 SAML',
    'Orbit 自托管 SAML 已发布？',
    'Orbit 自托管 SAML 暂未正式发布',
    'Orbit 云端版正式支持 SAML 登录',
    'Orbit 正式上线推理模型',
    'Orbit may launch SAML for self-hosted users',
    'Orbit has not released SAML for self-hosted users'
  ])('提及、计划、否定或无关事件保持安静 · %s', (title) => {
    expect(evaluate(evidence(title))).toBeUndefined()
  })

  it('已发布的标题可以附带未来计划，但摘要对发布本身的明确否定要保持静默', () => {
    expect(evaluate({ ...release, summary: '用户将获得新的管理选项。' })?.kind).toBe('progress')
    expect(evaluate({ ...release, summary: '消息未经确认，目前尚未正式发布。' })).toBeUndefined()
  })

  it('开放测试与正式版是不同进展，周回顾复用同一判定', () => {
    expect(evaluate(beta)).toMatchObject({ kind: 'progress', reason: expect.stringContaining('测试') })
    const progress = evaluate(release, { known: [beta] })
    expect(progress).toMatchObject({ kind: 'progress', reason: expect.stringContaining('正式') })
    expect(evaluate(release, { watch: { mode: 'weekly' }, known: [beta] })).toEqual(progress)
  })

  it('正式版之后迟到的同版本测试预告保持安静，新版本开放测试仍然有效', () => {
    const known = [release]
    expect(evaluate(evidence('Orbit 3.8 自托管版开放 SAML 测试'), { known })).toBeUndefined()
    expect(evaluate(evidence('Orbit 3.9 自托管版开放 SAML 测试'), { known })?.kind).toBe('progress')
  })

  it('同地址原地更新与新版本仍能构成进展，换来源和措辞的转载不重复提醒', () => {
    expect(evaluate({ ...beta, title: release.title }, { known: [beta] })?.kind).toBe('progress')
    const followup = evidence('Orbit 3.9 自托管正式版已支持 SAML 登录')
    expect(evaluate(followup, { known: [release] })?.kind).toBe('progress')
    const copy = evidence('快讯：Orbit 3.8 正式推出自托管 SAML 登录支持')
    expect(evaluate(copy, { known: [release] })).toBeUndefined()
    const syndicated = { ...copy, summary: '管理员可访问控制台进行配置，查看更详细的帮助文档。' }
    expect(evaluate(syndicated, { known: [release] })).toBeUndefined()
  })

  it('比较原地更新的摘要与上次已提醒的状态，避免重复提醒', () => {
    const a = evidence('Orbit 自托管 SAML 登录公告', '已开放测试')
    const b = { ...a, summary: '已正式上线' }
    const update = evaluate(b, { known: [a] })
    expect(update?.kind).toBe('progress')
    const last: StoryUpdate = { ...update!, storyId: 's', batchId: 99, at: 100, previous: a.title, evidence: b }
    expect(evaluate({ ...b, summary: '现已正式上线。' }, { known: [], history: [last] })).toBeUndefined()
  })

  it('同一公司另一项产品发布不触发原有事件', () => {
    const focus = { aliases: ['Acme', 'Orbit'], query: 'Acme unveils Orbit' }
    expect(evaluate(evidence('Acme launches Summer 1.0'), { targets: [focus] })).toBeUndefined()
    expect(evaluate(evidence('Acme launches Orbit 1.0'), { targets: [focus] })?.kind).toBe('progress')
    const company = { aliases: ['星云科技'], query: '星云科技计划发布山海模型' }
    expect(evaluate(evidence('星云科技发布流星浏览器'), { targets: [company] })).toBeUndefined()
    expect(evaluate(evidence('星云科技正式上线山海 2.0'), { targets: [company] })?.kind).toBe('progress')
  })

  it('同一产品发布整数大版本也算进展，补充了一段摘要的转载不算', () => {
    const initial = evidence('Acme releases AcmeTool v2')
    const focus = { aliases: ['AcmeTool'], query: initial.title }
    const options = { targets: [focus], known: [initial] }
    expect(evaluate(evidence('Acme releases AcmeTool v3'), options)?.kind).toBe('progress')
    const copy = evidence(initial.title, '来自上周开发者社区动态，今天一起来看看新特性。')
    expect(evaluate(copy, options)).toBeUndefined()
  })

  it('有关键词没有明确变动时，不凭“开源”或日期自动判断已发布', () => {
    const focus = { aliases: ['AcmeTool'], query: 'AcmeTool 计划开源' }
    expect(evaluate(evidence('AcmeTool 是一款开源软件'), { targets: [focus] })).toBeUndefined()
    expect(evaluate(evidence('AcmeTool 今日正式开源'), { targets: [focus] })?.kind).toBe('progress')
  })

  it('同一公司不同事件不能仅因通用变动词而关联', () => {
    const focus = { aliases: ['Acme', 'Orbit'], query: 'Acme 计划收购 Orbit' }
    expect(evaluate(evidence('Acme 完成收购 Summer'), { targets: [focus] })).toBeUndefined()
  })

  it('接受已完成的非产品事件，过滤关于该事件的计划和推测', () => {
    const focus = { aliases: ['Acme'], query: 'Acme 计划收购 Orbit' }
    expect(evaluate(evidence('Acme 已完成对 Orbit 的收购'), { targets: [focus] })?.kind).toBe('progress')
    expect(evaluate(evidence('Acme 有望完成对 Orbit 的收购'), { targets: [focus] })).toBeUndefined()
  })
})

describe('等待条件与核对判断', () => {
  const watch = { mode: 'condition', condition } as const
  it.each([
    beta, evidence('Orbit 云端版正式支持 SAML'), evidence('Orbit 自托管正式版支持 LDAP 登录'),
    evidence('Orbit 自托管正式版尚不支持 SAML'), evidence('Orbit 自托管版预计下月正式支持 SAML'),
    evidence('Orbit 自托管正式版发布，SAML 仅在云端可用')
  ])('等待条件需要关键范围和阶段同时成立 · $title', (item) => {
    expect(evaluate(item, { watch })).toBeUndefined()
  })

  it('允许明确的中英文表达，未设条件时不报命中', () => {
    expect(evaluate(release, { watch })?.kind).toBe('condition')
    expect(evaluate(evidence('Orbit releases self-hosted SAML support in version 3.8'), { watch })?.kind).toBe('condition')
    expect(evaluate(evidence('Orbit 3.8 正式版说明', '自托管版新增 SAML 单点登录。'), { watch })?.kind).toBe('condition')
    expect(evaluate(release, { watch: { mode: 'condition' } })).toBeUndefined()
  })

  it('原文补入此前未满足的条件也要提醒，之后同义改写不再打扰', () => {
    const prior = evidence('Orbit 3.8 正式发布', '自托管支持 LDAP 登录')
    const updated = { ...prior, summary: '自托管支持 SAML 登录' }
    expect(evaluate(updated, { known: [prior] })?.kind).toBe('progress')
    expect(evaluate(updated, { watch, known: [prior] })?.kind).toBe('condition')
    expect(evaluate({ ...updated, summary: '自托管已支持 SAML 登录' }, { watch, known: [updated] })).toBeUndefined()
  })

  it('同版本补充具体功能后可命中条件，条件可收紧其他模式', () => {
    const known = [evidence('Orbit 3.8 正式发布')]
    expect(evaluate(release, { watch, known })?.kind).toBe('condition')
    expect(evaluate(beta, { watch: { mode: 'weekly', condition } })).toBeUndefined()
    expect(evaluate(release, { watch: { mode: 'progress', condition: 'LDAP' } })).toBeUndefined()
    const waiting = { mode: 'condition', condition: '等自托管正式版支持 SAML 单点登录后提醒我' } as const
    expect(evaluate(release, { watch: waiting })).toBeUndefined()
    expect(evaluate(evidence('Orbit 自托管正式版支持 SAML 单点登录'), { watch: waiting })?.kind).toBe('condition')
    expect(evaluate(release, { watch: { mode: 'condition', condition: '自托管版尚未支持 SAML' } })).toBeUndefined()
  })

  it('撤回已提醒的进展时给出更正，重复撤回和无关更正保持安静', () => {
    const last = { ...evaluate(release, { watch })!, storyId: 's', batchId: 99, at: 100, previous: story.query, evidence: release }
    const input = { watch, history: [last], known: [release] }
    expect(evaluate(withdrawn, input)?.kind).toBe('correction')
    const correction = { ...release, title: 'Orbit 3.8 自托管 SAML 更正公告', summary: '尚未正式上线，仍限测试。' }
    expect(evaluate(correction, input)?.kind).toBe('correction')
    expect(evaluate(withdrawn, { ...input, known: [withdrawn, release] })).toBeUndefined()
    expect(evaluate(evidence('Orbit 官方更正产品定价'), input)).toBeUndefined()
    expect(evaluate(evidence('Orbit 官方撤回云端 SAML 登录的公告'), input)).toBeUndefined()
    expect(evaluate(evidence('Orbit 3.1 官方撤回自托管正式版支持 SAML 的公告'), input)).toBeUndefined()
  })

  it.each(['仍不支持', '尚不支持', '暂不支持', '还没支持', '尚未支持'])('反证识别日常判断的否定写法 · %s', (negative) => {
    const judgment = 'Orbit 自托管版' + negative + ' SAML'
    expect(evaluate(release, { watch: { mode: 'counter' }, judgment })?.kind).toBe('counter')
  })

  it('反证只提示复核方向相反的证据，不替用户判定真伪', () => {
    const counter = { mode: 'counter' } as const
    const judgment = 'Orbit 自托管版还不支持 SAML'
    const result = evaluate(release, { watch: counter, judgment })
    expect(result).toMatchObject({ kind: 'counter', reason: expect.stringMatching(/核对|复核/) })
    expect(evaluate(beta, { watch: counter, judgment })).toBeUndefined()
    expect(evaluate(release, { watch: counter, judgment: 'Orbit 自托管版支持 SAML' })).toBeUndefined()
    expect(evaluate(release, { watch: counter, judgment: 'Orbit 不支持手机登录' })).toBeUndefined()
    expect(evaluate(release, { watch: counter, judgment: '不会' })).toBeUndefined()
    expect(evaluate(release, { watch: counter, judgment: 'Orbit 3.7 自托管还不支持 SAML' })).toBeUndefined()
    expect(evaluate(release, { watch: counter })).toBeUndefined()
    expect(evaluate(withdrawn, { watch: counter, judgment: 'Orbit 已支持自托管 SAML' })?.kind).toBe('counter')
    expect(evaluate(release, { judgment, watch: { mode: 'counter', condition: 'LDAP' } })).toBeUndefined()
  })
})
