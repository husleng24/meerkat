import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { blankStudy, scoreStudy } from '../scripts/trial/study'

const sample = () => JSON.parse(readFileSync('scripts/trial/study-example.json', 'utf8'))

describe('首批十人轮换与第 15 天的取舍', () => {
  it('六位核心、两位产品和两位读者分别汇总。三项目标恰好过线，合成只显示演练', () => {
    const report = scoreStudy(sample())
    expect(report.用户价值).toBe('用户价值待验证')
    expect(report.样本).toBe('合成')
    expect(report.首轮分配).toEqual({ A甲: 2, A乙: 2, A丙: 2, B甲: 2, B乙: 2, B丙: 2, C甲: 2, C乙: 2, C丙: 2 })
    expect(report.第15天).toMatchObject({
      真实任务: { 分子: 4, 分母: 6, 缺失: 1, 原因: { 未展示: 1, 未记录: 1 } },
      合并阅读: { 分子: 4, 分母: 6, 缺失: 2, 原因: { A零耗时: 1, B工具故障: 1 } },
      个人条件: { 分子: 3, 分母: 6, 缺失: 2, 原因: { 没有改变: 1, 未核实: 1, 未记录: 1 } },
      首个未过线项: '三项均过线'
    })
    expect(report.分组.map(group => [group.角色, group.A.分母])).toEqual([['核心', 6], ['产品', 2], ['读者', 2]])
    expect(report.分组[0]).toMatchObject({
      A: { 已记录总秒数: 1720, 四项全对: 6, 五分钟内全对: 2 },
      B: { 已记录总秒数: 1170, 四项全对: 4, 五分钟内全对: 4, 误读记录: { 测试当正式: 1 } },
      C: { 已记录总秒数: 991, 四项全对: 5, 五分钟内全对: 3, 其中配置秒数: 35, 其中纠错秒数: 15,
        未成功原因: { 超时: 1, 零耗时: 1, 退出: 1 } }
    })
  })

  it('只差一人时须区分三个取舍，前项不足时仍报告后项数字', () => {
    const data = sample()
    const fewerTasks = sample()
    fewerTasks.pilot[3].recent = '未展示'
    expect(scoreStudy(fewerTasks).第15天?.首个未过线项).toBe('人群')
    const fewerFaster = sample()
    fewerFaster.pilot[3].B.seconds = [300, 0, 0]
    expect(scoreStudy(fewerFaster).第15天?.首个未过线项).toBe('合并阅读')
    data.pilot[2].change = '仅喜欢'
    expect(scoreStudy(data).第15天?.首个未过线项).toBe('个人条件')
    data.pilot[3].B.seconds = [300, 0, 0]
    expect(scoreStudy(data).第15天?.首个未过线项).toBe('合并阅读')
    data.pilot[3].recent = '未展示'
    expect(scoreStudy(data).第15天).toMatchObject({
      真实任务: { 分子: 3 }, 合并阅读: { 分子: 3 }, 个人条件: { 分子: 2 }, 首个未过线项: '人群'
    })
  })

  it('明确区分过期展示、未核实改变、缺失和非具体变化', () => {
    const data = sample()
    data.pilot[0].recent = '2026-12-07'
    data.pilot[1].change = '仅填写'
    data.pilot[2].change = '仅省时'
    data.pilot[3].B.correct[2] = false
    expect(scoreStudy(data).第15天).toMatchObject({
      真实任务: { 分子: 3, 原因: { 超出四周: 1 } },
      合并阅读: { 分子: 3, 原因: { B未全对: 1 } },
      个人条件: { 分子: 1, 原因: { 仅填写: 1, 仅省时: 1 } }
    })
  })

  it('缺人、错配、错序、重复编号、日期或样本冲突、凭空核实均被拒绝', () => {
    const invalid: Array<(d: ReturnType<typeof sample>) => void> = [
      d => { d.pilot.pop() },
      d => { d.pilot[6].role = '核心' },
      d => { d.pilot[0].order = 'BCA' },
      d => { d.pilot[0].A.task = '乙'; d.pilot[0].B.task = '甲' },
      d => { d.followup[0].id = '06' },
      d => { d.followup[1].sample = '真人实机' },
      d => { d.audits[2].sample = '真人模拟' },
      d => { d.pilot[0].recent = '2027-01-05' },
      d => { d.pilot[0].installed = '2027-01-11' },
      d => { d.pilot[0].first = '2027-04-03' },
      d => { d.pilot[0].exit = '2027-01-09' },
      d => { d.pilot[0].A.seconds = [1e308, 1e308, 1e308] },
      d => { d.pilot[0].C = { task: '丙', missing: '退出' } },
      d => { d.pilot[0].actions[0].day = d.asOf },
      d => { d.audits[0].day = d.audits[1].day },
      d => { d.followup[0].actions[0].day = '2027-02-31' }
    ]
    for (const alter of invalid) {
      const data = sample()
      alter(data)
      expect(() => scoreStudy(data)).toThrow()
    }
  })

  it('空白表保留分配位。没有数据、日期未到与模拟样本均不生成真实价值结论', () => {
    const empty = blankStudy('真人实机', '2027-01-04', '2027-04-03')
    expect(empty.pilot).toHaveLength(10)
    const blank = scoreStudy(empty)
    expect(blank).toMatchObject({ 第15天: null, 第90天: null, 用户价值: '用户价值待验证' })
    expect(blank.分组[0]?.A.五分钟内全对).toBeNull()
    expect(blank.待收证据).toContain('实机配对计时和准确性')
    const uncontacted = structuredClone(empty)
    Object.assign(uncontacted.pilot[0]!, { actions: [{ day: '2027-01-08', kind: '继续等', evidence: 'x' }] })
    expect(() => scoreStudy(uncontacted)).toThrow('首查')
    const data = sample()
    data.pilot = []
    expect(scoreStudy(data).第15天).toBeNull()
    for (const name of ['真人实机', '真人模拟']) {
      const trial = blankStudy(name, '2027-01-04', '2027-01-05')
      expect(scoreStudy(trial).用户价值).toBe('用户价值待验证')
    }
  })

  it('分开观察首轮和第 90 天，观察期未满时不提前判断。模拟题不能替代实机', () => {
    const data = sample()
    data.followup = []
    data.audits = []
    data.asOf = '2027-01-17'
    expect(scoreStudy(data)).toMatchObject({ 第15天: null, 第90天: null })
    data.asOf = '2027-01-18'
    expect(scoreStudy(data)).toMatchObject({ 第15天: { 首个未过线项: '三项均过线' }, 第90天: null })
    data.asOf = '2027-04-02'
    expect(scoreStudy(data).第90天).toBeNull()
    data.sample = '真人模拟'
    for (const p of data.pilot) p.sample = data.sample
    expect(scoreStudy(data).用户价值).toBe('用户价值待验证')
  })
})

describe('第 90 天的三个独立判断', () => {
  it('合成样例的效率、复用、首查流失、抽查均与手算一致，漏报增加优先于手查减少', () => {
    const report = scoreStudy(sample())
    expect(report.第90天).toMatchObject({
      效率: '过线', 复用: '过线', 无提醒: '漏报增加',
      前期: { 样本: 2, 手查: 2, 漏报: 0, 无进展: 2 },
      后期: { 样本: 2, 手查: 1, 漏报: 1, 无进展: 1 }
    })
    expect(report.分组[0]).toMatchObject({
      B相对A: { 有效配对: 4, 缺失: 2, 前者全对: 4, 后者全对: 4, 降幅中位数: 0.3 },
      C相对B: { 有效配对: 4, 缺失: 2, 前者全对: 4, 后者全对: 4, 降幅中位数: -0.0625 },
      首查: { 接触: 23, 安装: 22, 首查: 21, 安装后未首查: 1, 配置秒数: 660, 未首查原因: { 检查失败: 1, 未安装: 1 } },
      复用: { 满四周: 20, 有事件: 10, 无事件: 9, 未知: 1, 两周复用: 8, 其中退出: 1, 未满四周: 1 }
    })
  })

  it('低于 30% 的降幅不能因展示舍入而过线，准确性下降也应拦截，无配对待验证', () => {
    const data = sample()
    for (const p of data.pilot.slice(1, 6)) p.A.seconds = [0, 0, 0]
    const p = data.pilot[0]
    p.A.seconds = [1000, 0, 0]
    p.B.seconds = [700.0000000001, 0, 0]
    expect(scoreStudy(data).第90天?.效率).toBe('未过线')
    expect(scoreStudy(data).分组[0]?.B相对A.降幅中位数).toBe(0.3)
    p.B.seconds = [700, 0, 0]
    expect(scoreStudy(data).第90天?.效率).toBe('过线')
    p.B.correct[2] = false
    expect(scoreStudy(data).第90天?.效率).toBe('未过线')
    p.A.seconds = [0, 0, 0]
    expect(scoreStudy(data).第90天?.效率).toBe('待验证')
  })

  it('一快一慢的两个比例相差较大时，中位数恰为 30% 也应通过，不能加宽容差', () => {
    const data = sample()
    const [a, b, c, d] = data.pilot
    a.A.seconds = b.A.seconds = [100, 0, 0]
    a.B.seconds = [6, 0, 0]
    b.B.seconds = [134, 0, 0]
    c.A.seconds = d.A.seconds = [0, 0, 0]
    expect(scoreStudy(data).第90天?.效率).toBe('过线')
    b.B.seconds = [134, 1e-15, 0]
    expect(scoreStudy(data).第90天?.效率).toBe('未过线')
    a.C.seconds = [300, 0, 1e-15]
    expect(scoreStudy(data).分组[0]?.C.五分钟内全对).toBe(2)
  })

  it('自然观察人群不强行配题，退出保留在到期分母，8/19 与 7/20 均不过线', () => {
    const data = sample()
    data.followup.splice(10, 1)
    expect(scoreStudy(data).第90天?.复用).toBe('待验证')
    const fewer = sample()
    fewer.followup[1].actions.pop()
    expect(scoreStudy(fewer).第90天?.复用).toBe('未过线')
    fewer.followup[1].actions.push({ day: '2027-02-08', evidence: 'claimA', kind: '无需处理' })
    expect(scoreStudy(fewer).分组[0]?.复用.两周复用).toBe(7)
    fewer.followup[1].actions[1].evidence = 'new_claim'
    fewer.followup[1].actions.reverse()
    expect(scoreStudy(fewer).分组[0]?.复用.两周复用).toBe(8)
  })

  it('后续另行做过配对的人进入效率分母，但不能改写前六人的成绩', () => {
    const data = sample()
    const { A, B, C } = data.pilot[0]
    data.followup[0].comparison = { A, B, C }
    const report = scoreStudy(data)
    expect(report.分组[0]).toMatchObject({ A: { 分母: 7 }, B相对A: { 有效配对: 5 } })
    expect(report.第15天?.合并阅读).toMatchObject({ 分母: 6, 分子: 4 })
    data.followup[0].comparison.C = A
    expect(() => scoreStudy(data)).toThrow('后续对照题目')
  })

  it('没有抽查、缺周、核实不足、范围不可比或机会不足时，省心结论均待验证', () => {
    const a = sample()
    for (const audits of [[], a.audits.slice(2), a.audits.filter((_: unknown, i: number) => i !== 1)]) {
      expect(scoreStudy({ ...a, audits }).第90天?.无提醒).toBe('待验证')
    }
    for (const patch of [{ independent: false }, { result: '源缺失' }, { scope: 'other' }, { manual: null }]) {
      const data = sample()
      Object.assign(data.audits[0], patch)
      expect(scoreStudy(data).第90天?.无提醒).toBe('待验证')
    }
    a.audits[3].result = '无进展'
    expect(scoreStudy(a).第90天?.无提醒).toBe('手查减少且漏报未增加')
    for (const person of a.followup.slice(0, 4)) {
      person.opportunity = '无事件'
      person.actions = []
    }
    expect(scoreStudy(a).第90天).toMatchObject({ 复用: '待验证', 无提醒: '待验证' })
  })

  it('汇总与校验错误均不回显参与者资料，入口在本地离线复算', () => {
    const data = sample()
    data.followup[0].id = 'private_participant'
    expect(JSON.stringify(scoreStudy(data))).not.toMatch(/private_participant|claimA|step1|poolA|audit1|2027-/)
    data.pilot[0].secret = 'private text'
    expect(() => scoreStudy(data)).toThrow(/^请检查/)
    const dir = mkdtempSync(join(tmpdir(), 'meerkat-study-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'private_participant.json')
    writeFileSync(file, JSON.stringify(data))
    const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/trial/score.cjs', ...args], { encoding: 'utf8' })
    const result = run(file)
    expect(result.status).toBe(1)
    expect(result.stdout + result.stderr).not.toMatch(/private_participant|2027-|private text|secret/)
    const blank = run('--template', '合成', '2027-01-04', '2027-04-03')
    expect(blank.status).toBe(0)
    writeFileSync(file, blank.stdout)
    expect(JSON.parse(run(file).stdout)).toMatchObject({ 用户价值: '用户价值待验证', 第15天: null, 第90天: null })
    expect(JSON.parse(run('--study-example').stdout)).toEqual(scoreStudy(sample()))
    expect(run('--example').stdout).toEqual(readFileSync('docs/verification/next/trial/score.json', 'utf8').replace(/\r/g, ''))
  })
})
