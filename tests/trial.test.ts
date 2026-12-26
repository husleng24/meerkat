import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { productHistory } from '../src/app/product-watch'
import { recheckEvidence } from '../src/app/product-recheck'
import { defaultPreference } from '../src/core/domain/recheck'
import { handout, taskCard } from '../scripts/trial/cards'
import { prepareTrial } from '../scripts/trial/seed'
import { score } from '../scripts/trial/score'

const { profile } = createRequire(import.meta.url)('../scripts/trial/run.cjs')
const example = () => JSON.parse(readFileSync('scripts/trial/example.json', 'utf8'))

describe('三题材料与生产合并结果', () => {
  it.each([
    ['甲', ['v2.1.349', 'v2.1.350', 'v2.1.351']],
    ['乙', ['rust-v0.179.0']],
    ['丙', ['v2.1.352', 'v2.1.353']]
  ] as const)('%s 仅交付三张题内材料，B/C 均从相同未读批次开始', (key, expected) => {
    const card = taskCard(key)
    const raw = handout(card)
    expect(raw.match(/^## /gm)).toHaveLength(3)
    expect(raw).not.toMatch(/评分|参考处置|继续等|团队继续|唯一正式版/)
    if (key === '甲') expect(raw).toContain('opt-in beta on Pro, Max and Ultra')
    if (key === '乙') expect(raw.match(/· 预发布/g)).toHaveLength(2)
    if (key === '丙') expect(card.records.filter(r => r.publishedAt! < card.previous).map(r => r.tag)).toEqual(['v2.1.347'])
    const store = createMemoryStore()
    onTestFinished(() => store.close())
    const id = prepareTrial(store, card)
    const history = productHistory(store, id, 0).entries
    expect(history).toHaveLength(3)
    for (const row of store.stories.releaseHistory(card.productId)) {
      expect(raw).toContain(row.url)
      expect(raw).toContain(row.summary)
      expect(history.map(h => h.url)).toContain(row.url)
      expect(row.publishedAt).toBeLessThanOrEqual(card.cutoff)
    }
    const story = store.stories.summaries()[0]!
    expect(story).toMatchObject({ createdAt: card.previous, check: { verifiedAt: card.cutoff }, pendingCount: 1 })
    expect(story.pending[0]!.evidence.releaseBatch!.map(r => r.tag).sort()).toEqual(expected)
    expect(recheckEvidence(store, id)?.preference).toEqual(defaultPreference)
    expect(() => prepareTrial(store, card)).toThrow('空白')
  })

  it('拒绝无效题号，独立目录不继承调用者资料或凭据，允许重复清理', () => {
    expect(() => taskCard('__proto__')).toThrow('请选择')
    const a = profile()
    const b = profile()
    onTestFinished(() => { a.dispose(); b.dispose() })
    expect(a.home).not.toBe(b.home)
    for (const key of ['HOME', 'USERPROFILE', 'TMPDIR', 'APPDATA', 'XDG_CONFIG_HOME']) expect(a.env[key]).toBe(a.home)
    expect(Object.keys(a.env).join(',')).not.toMatch(/TOKEN|SECRET|KEY|PROXY|NODE_OPTIONS|ELECTRON_RUN_AS_NODE/)
    a.dispose()
    a.dispose()
    expect(existsSync(a.home)).toBe(false)
    expect(existsSync(b.home)).toBe(true)
  })
})

describe('离线合成统计', () => {
  it('按人配对，保留超时、错误、零耗时和缺失。300 秒含配置与纠错刚好通过，301 秒未通过', () => {
    const [core, product] = score(example()).分组
    expect(core?.A).toMatchObject({ 分母: 4, 已记录总秒数: 980, 四项全对: 2, 五分钟内全对: 1,
      未成功原因: { 超时: 1, 未全对: 1, 零耗时: 1 } })
    expect(core?.B).toMatchObject({ 分母: 4, 已记录总秒数: 480, 四项全对: 2, 五分钟内全对: 2,
      未成功原因: { 退出: 1, 工具故障: 1 } })
    expect(core?.C).toEqual({ 分母: 4, 有评分: 3, 四项全对: 3, 五分钟内全对: 2,
      已记录总秒数: 781, 其中配置秒数: 75, 其中纠错秒数: 35, 未成功原因: { 超时: 1, 资料不足: 1 } })
    expect(core?.B相对A).toMatchObject({ 有效配对: 2, 缺失: 2, 前者全对: 1, 后者全对: 2, 更快且全对: 2, 降幅中位数: 0.3 })
    expect(core?.C相对B).toMatchObject({ 有效配对: 2, 缺失: 2, 前者全对: 2, 后者全对: 2, 更快且全对: 1, 降幅中位数: 0 })
    expect(product?.B相对A).toMatchObject({ 有效配对: 0, 缺失: 1, 降幅中位数: null, 缺失原因: { A零耗时: 1 } })
  })

  it('按当地周一分界，周日与次日可复用，同证据跨周、重复处置和演练不计，满四周保留退出者', () => {
    const [core, product] = score(example()).分组
    expect(core?.复用).toEqual({ 未首查: 0, 未满四周: 0, 满四周: 4, 其中退出: 1, 有事件: 2, 无事件: 1, 未知: 1, 两周复用: 1 })
    expect(product?.复用).toMatchObject({ 未满四周: 1, 满四周: 0, 两周复用: 0 })
    const data = example()
    const p = data.people[0]
    p.actions[2].day = '2027-02-01'
    expect(score(data).分组[0]?.复用.两周复用).toBe(0)
    p.actions[2].day = '2027-01-04'
    expect(score(data).分组[0]?.复用.两周复用).toBe(0)
    p.actions[2].day = '2027-01-11'
    p.actions.reverse()
    expect(score(data).分组[0]?.复用.两周复用).toBe(1)
  })

  it('拒绝重复编号、无效日期、负时间、额外隐私字段与退出后处置', () => {
    const data = example()
    const p = data.people[0]
    for (const patch of [
      { id: '02' }, { first: '2027-01-32' }, { A: { ...p.A, seconds: [-1, 0, 1] } },
      { email: '自填字段' }, { exit: '2027-01-05' }, { opportunity: '无事件' }
    ]) {
      expect(() => score({ ...data, people: [{ ...p, ...patch }, data.people[1]] })).toThrow()
    }
    p.id = 'participant_example'
    expect(JSON.stringify(score(data))).not.toContain(p.id)
  })
})
