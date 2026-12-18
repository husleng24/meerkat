import { describe, expect, it } from 'vitest'
import type { StoryEvidence, StoryWatch } from '../src/core/domain/types'
import { progressTracker, type ProgressContext, type ProgressHistory } from '../src/app/story-signal'
import { conflictingChanges } from '../src/core/pipeline/change'
import { inspect, watchConditionError, watchConditionHint, watchJudgmentHint } from '../src/app/story-claim'

const evidence = (title: string, summary = ''): StoryEvidence => ({
  itemId: title, title, summary, url: 'https://example.org', sourceName: '公告'
})
const story = { query: 'Orbit 计划支持自托管 SAML 登录', aliases: ['Orbit'] }
const target = { mode: 'condition', condition: '自托管正式版支持 SAML' } as const
const release = 'Orbit 3.8 自托管正式版已支持 SAML 登录'
const beta = 'Orbit 自托管版开放 SAML 测试'
const retraction = 'Orbit 3.8 官方撤回自托管正式版支持 SAML 的公告'
const evaluate = (title: string | StoryEvidence, watch: StoryWatch, options: Partial<ProgressContext & ProgressHistory> = {}) =>
  progressTracker({ targets: [story], watch, ...options })
    .compare({ known: [], ...options })(typeof title === 'string' ? evidence(title) : title)?.signal

describe('按当前事实判断阶段', () => {
  it.each([
    ['官方撤回本公告', true],
    ['官方宣布撤回本文。', true],
    ['官方撤回另一篇公告', false],
    ['撤回支持 SAML 的公告', false]
  ])('明确指向本篇报道的撤回可用于原址关联 · %s', (summary, self) => {
    expect(inspect(evidence('Orbit 自托管 SAML 登录公告', summary))).toMatchObject({
      phase: 'correction', retractsThisReport: self
    })
  })

  it('仅限内测仍属于测试，其他版本的内测不改写标题', () => {
    expect(inspect(evidence(release, '但仅限内测。'))?.phase).toBe('trial')
    expect(inspect(evidence(release, '此前仅限内测。'))?.phase).toBe('release')
    expect(inspect(evidence(release, '云端版仅限内测。'))?.phase).toBe('release')
    expect(inspect(evidence(release, 'LDAP 仍然仅限内测。'))?.phase).toBe('release')
    expect(inspect(evidence('Orbit now supports SAML, but only in beta'))?.phase).toBe('trial')
  })

  it.each([
    ['已正式发布', 'release', false],
    ['官方撤回自托管 SAML 正式发布公告', 'correction', false],
    ['已重新正式上线', 'release', true]
  ])('以同标题下的最新正文为准 · %s', (summary, phase, restored) => {
    expect(inspect(evidence('Orbit 3.8 自托管 SAML 登录公告', summary))).toMatchObject({ phase, restored })
  })

  it('恢复发布也要从同一报道的明确支持措辞中提取对象', () => {
    const fact = inspect(evidence('Orbit 3.8 自托管正式版重新发布，已支持 SAML 登录'))
    expect(fact?.restored).toBe(true)
    expect(fact?.terms.has('saml')).toBe(true)
  })

  it('正式发布后附加支持详情时，允许当前事实、排除无关厂商', () => {
    const title = 'Orbit 3.8 正式发布'
    const fact = inspect(evidence(title, '自托管版已支持 SAML 登录。'))
    expect(inspect(evidence(title, '已支持 SAML'))?.action).toBe('support')
    expect(fact?.terms.has('saml')).toBe(true)
    expect(inspect(evidence(title, 'Nova 自托管版已支持 SAML 登录。'))?.terms.has('saml')).toBe(false)
  })

  it.each(['暂缓发布', '不支持', '重新发布'])('采集去重保留不同状态的证据 · %s', (phase) => {
    expect(conflictingChanges(release, 'Orbit 3.8 自托管正式版' + phase + ' SAML 登录')).toBe(true)
  })

  it.each([
    'Orbit 3.8 自托管 SAML 暂缓发布',
    'Orbit 3.8 自托管 SAML 发布延期',
    'Orbit 3.8 自托管 SAML 未正式发布',
    'Orbit 3.8 自托管版未对外发布 SAML',
    'Orbit 3.8 自托管 SAML 发布计划公布',
    'Orbit 3.8 自托管正式版发布，SAML 支持计划下月推出',
    'Orbit 3.8 自托管 SAML 预计下月正式发布',
    'Orbit 3.8 自托管 SAML 尚未重新正式发布',
    'Orbit 3.8 自托管 SAML 发布支持时间表',
    'Orbit 3.8 自托管正式版发布，SAML 仍在开发中',
    'Orbit 3.8 自托管正式版发布，SAML 支持延期'
  ])('非上线消息保持安静且不掩盖后来的真实发布 · %s', (title) => {
    expect(evaluate(title, target)).toBeUndefined()
    expect(evaluate(release, target, { known: [evidence(title)] })?.kind).toBe('condition')
  })

  it.each(['此前仅在测试版开放。', '已经完成验证。', '下一步将完善审计。', '下一步将支持 LDAP。'])('补充说明不改写标题结论 · %s', (summary) => {
    const item = evidence(release, summary)
    expect(evaluate(item, target)?.kind).toBe('condition')
    expect(evaluate(item, { mode: 'progress' })?.reason).toContain('正式')
  })

  it('标题中计划和当前事实分开判断', () => {
    expect(evaluate(release + '，下一步将完善审计', target)?.kind).toBe('condition')
  })

  it('同一篇文章中对标题的撤回不能继续当作正式发布', () => {
    const revised = evidence(release, '官方已撤回上述公告。')
    expect(evaluate(revised, target)).toBeUndefined()
    expect(evaluate(revised, { mode: 'progress' })?.kind).toBe('correction')
  })

  it.each(['Nova 不支持 SAML 登录', '云端版不支持 SAML 登录', 'Orbit 尚未支持 LDAP', 'Orbit 3.7 不支持 SAML 登录'])(
    '其他主体、范围或版本的否定不会推翻标题结论 · %s', (summary) => {
      expect(evaluate(evidence(release, summary), target)?.kind).toBe('condition')
    })

  it.each(['Orbit 未完成收购 Atlas', 'Orbit 收购 Atlas 未获批准'])('否定不能推进事件 · %s', (title) => {
    const story = { query: 'Orbit 计划收购 Atlas', aliases: ['Orbit'] }
    const input = { targets: [story] }
    expect(evaluate(title, { mode: 'progress' }, input)).toBeUndefined()
    expect(evaluate('Orbit 完成收购 Atlas', { mode: 'progress' }, input)?.kind).toBe('progress')
  })
})

describe('等待条件保留动作方向', () => {
  it.each(['???', '请提醒我', '自托管版尚未支持 SAML', '自托管和云端正式版', 'SAML 暂缓发布'])('不可执行的条件无法通过校验 · %s', (condition) => {
    const watch = { ...target, condition }
    expect(watchConditionError(watch)).toBeTruthy()
    expect(watchConditionHint(watch)).toBeUndefined()
  })

  it('预览报告可识别的动作，判断方向不明时解释范围', () => {
    const watch = { ...target, condition: '撤回' }
    expect(watchConditionError(watch)).toBeUndefined()
    expect(watchConditionHint(watch)).toContain('撤回')
    expect(watchJudgmentHint('值得长期看好')).toContain('支持')
    expect(watchJudgmentHint('Orbit 计划支持 SAML')).toContain('支持')
    expect(watchJudgmentHint('Orbit 可能支持 SAML')).toContain('支持')
    expect(watchJudgmentHint('Orbit 自托管版不支持 SAML')).toBeUndefined()
  })

  it.each(['不再支持 SAML', '撤回 SAML 支持', '撤回'])('撤回条件只在对应变化时触发 · %s', (condition) => {
    const watch = { mode: 'condition', condition } as const
    expect(evaluate(release, watch)).toBeUndefined()
    expect(evaluate(beta, watch)).toBeUndefined()
    expect(evaluate(retraction, watch)?.kind).toBe('condition')
  })

  it('停止支持与正式支持分开判断', () => {
    const title = 'Orbit 自托管版不再支持 SAML 登录'
    expect(evaluate(title, target)).toBeUndefined()
    expect(evaluate(title, { ...target, condition: '停止支持 SAML' })?.kind).toBe('condition')
  })

  it.each(['未撤回', '尚未撤回', '计划撤回', '不会撤回'])('未发生的撤回不按撤回处理 · %s', (action) => {
    const title = 'Orbit 自托管版' + action + ' SAML 支持'
    expect(evaluate(title, { ...target, condition: '撤回' })).toBeUndefined()
  })

  it('等待恢复支持时只接收明确恢复的报道', () => {
    const watch = { ...target, condition: '恢复支持 SAML' }
    expect(evaluate(release, watch)).toBeUndefined()
    expect(evaluate('Orbit 自托管版已恢复支持 SAML 登录', watch)?.kind).toBe('condition')
    expect(watchConditionHint(watch)).toContain('恢复')
  })

  it('等待支持某功能时要核对发布对象，工具发布和功能开放不同', () => {
    expect(evaluate('Orbit 自托管版发布 SAML 迁移工具', target)).toBeUndefined()
    expect(evaluate('Orbit 自托管版正式上线 SAML 登录', target)?.kind).toBe('condition')
  })
})

describe('同一命题的双向反证', () => {
  const watch = { mode: 'counter' } as const
  const yes = 'Orbit 自托管版已经支持 SAML 登录'
  const no = 'Orbit 自托管版还不支持 SAML'
  it('判断中省略主体时，否定词不充当主体', () => {
    expect(evaluate(release, watch, { judgment: '还不支持 SAML' })?.kind).toBe('counter')
  })
  it('判断本身的参与方向也必须和报道一致', () => {
    const targets = [{ query: 'Acme 计划收购 Orbit', aliases: [] }]
    expect(evaluate('Acme 完成收购 Orbit', watch, { targets, judgment: 'Orbit 未完成收购 Acme' })).toBeUndefined()
    expect(evaluate('Acme 完成收购 Orbit', watch, { targets, judgment: 'Acme 未完成收购 Orbit' })?.kind).toBe('counter')
  })
  it('摘要明确否定标题中的命题，也能提醒复核', () => {
    const item = evidence('Orbit 3.8 自托管 SAML 登录公告', '官方确认不支持 SAML 登录。')
    expect(evaluate(item, watch, { judgment: yes })?.kind).toBe('counter')
    expect(evaluate(item, watch, { judgment: no })).toBeUndefined()
  })
  it.each([
    ['Orbit 已完成自托管 SAML 需求调研', undefined, undefined],
    ['Orbit 自托管 SAML 已完成内部评审', undefined, undefined],
    ['Orbit 自托管 SAML 支持已完成需求调研', undefined, undefined],
    ['Orbit 官方否认自托管版支持 SAML 登录', 'counter', undefined],
    [beta, undefined, undefined],
    [release, undefined, 'counter'],
    ['Orbit 官方确认自托管版本不支持 SAML 登录', 'counter', undefined],
    ['Orbit 自托管测试版不支持 SAML 登录', undefined, undefined],
    ['Orbit 还未正式支持自托管 SAML 登录', 'counter', undefined],
    ['Orbit 自托管版并未恢复支持 SAML 登录', 'counter', undefined],
    [retraction, 'counter', undefined],
    ['Orbit 官方确认云端版本不支持 SAML 登录', undefined, undefined]
  ])('对象、范围、谓词和方向都要核对 · %s', (title, againstYes, againstNo) => {
    expect(evaluate(title, watch, { judgment: yes })?.kind).toBe(againstYes)
    expect(evaluate(title, watch, { judgment: no })?.kind).toBe(againstNo)
  })
})

describe('分开匹配事件主体、历史基线和目标', () => {
  it.each([
    'Orbit 云端版已支持 SAML 登录',
    'Orbit 自托管 SAML 进入公测',
    'Orbit 计划支持自托管 SAML 登录，预计明年上线'
  ])('目标可覆盖原范围和阶段 · %s', (query) => {
    const seed = { ...story, query }
    expect(evaluate(release, target, { targets: [seed] })?.kind).toBe('condition')
    expect(evaluate('Orbit 3.8 正式发布，自托管版新增 SAML 登录', target, { targets: [seed] })?.kind).toBe('condition')
    expect(evaluate('Orbit 云端版已支持 SAML 登录', target, { targets: [seed] })).toBeUndefined()
  })

  it('未设置跨范围目标时保留原范围', () => {
    const seed = { ...story, query: 'Orbit 云端版已支持 SAML 登录' }
    expect(evaluate(release, { mode: 'progress' }, { targets: [seed] })).toBeUndefined()
  })

  it.each(['Orbit', '星图'])('同名产品不能替代厂商 · %s', (vendor) => {
    const seed = { query: vendor + ' 计划发布 Atlas SDK', aliases: [vendor, 'Atlas SDK', '计划'] }
    expect(evaluate('Nova 发布 Atlas SDK', { mode: 'progress' }, { targets: [seed] })).toBeUndefined()
    expect(evaluate(vendor + ' 发布 Atlas SDK', { mode: 'progress' }, { targets: [seed] })?.kind).toBe('progress')
  })

  it('已声明的实体别名可替代厂商，不能替换收购对象', () => {
    const seed = { query: '英伟达计划收购 Atlas', aliases: ['英伟达', 'NVIDIA'] }
    expect(evaluate('NVIDIA 完成收购 Atlas', { mode: 'progress' }, { targets: [seed] })?.kind).toBe('progress')
    expect(evaluate('NVIDIA 完成收购 Orbit', { mode: 'progress' }, { targets: [seed] })).toBeUndefined()
  })

  it('出现在他人产品兼容列表中的名字不能成为发布主体', () => {
    const seed = { query: 'Orbit 计划发布 Atlas SDK', aliases: ['Orbit'] }
    const title = 'Nova 发布 Atlas SDK，已支持 Orbit 登录'
    expect(evaluate(title, { mode: 'progress' }, { targets: [seed] })).toBeUndefined()
  })

  it('后半句明确指定的功能属于目标，不能代替主体', () => {
    const seed = { query: 'Orbit 计划上线，支持单点登录', aliases: ['Orbit', '支持单点登录'] }
    const progress = (title: string) => evaluate(title, { mode: 'progress' }, { targets: [seed] })
    expect(progress('Nova 官网正式上线单点登录')).toBeUndefined()
    expect(progress('Orbit 正式上线邮件客户端')).toBeUndefined()
    expect(progress('Orbit 正式上线单点登录')?.kind).toBe('progress')
  })
})
