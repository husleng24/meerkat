import { linkSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LATEST_VERSION } from '../../src/adapters/store-sqlite/schema'
import { PRODUCTS, productIds } from '../../src/core/domain/product'
import { fingerprint, freezeWeek, planSchema, readPlan, reviewWeek, scoreAudits, validateStudy } from './audit'
import { exists, load, localDirectory, readText, reserved, save, withIsolatedStore } from './audit-files'
import { reviewerSheet, reviewCode } from './reviewer-sheet'
import { code, date, sampleKind } from './score'
import { blankStudy } from './study'

type Ask = (prompt: string) => Promise<string>
type Show = (line: string) => void
class Cancelled extends Error {}
export class GuideError extends Error {}

function choices(home: string) {
  return withIsolatedStore(home, store => {
    const version = store.schemaVersion()
    if (version < 37 || version > LATEST_VERSION) throw new GuideError('无法读取此档案版本，未做迁移。')
    const statuses = { active: '跟踪中', paused: '已暂停', archived: '已归档' }
    const localName = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 100)
    const items = store.stories.list()
      .sort((a, b) => a.topicId.localeCompare(b.topicId, 'en') || a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en'))
      .flatMap(({ id, topicId, status, createdAt, updatedAt, productId }) => {
        if (!productId || !productIds.includes(productId)) return []
        const topic = store.topics.get(topicId)
        const name = localName(topic?.name || '主题已移除')
        const domain = localName(topic && store.domains.get(topic.domainId)?.name || '领域未知')
        const label = [PRODUCTS[productId].name, name, statuses[status], domain,
          '创建 ' + new Date(createdAt).toISOString(), '更新 ' + new Date(updatedAt).toISOString()].join(' · ')
        return [{ id, label }]
      })
    if (!items.length) throw new GuideError('副本没有可选的产品跟踪项。')
    return { items, version }
  })
}

function count(value: string) {
  if (!/^[1-9]\d{0,2}$/.test(value)) throw new GuideError('周数须为正整数。')
  return Number(value)
}

async function choosePlan(snapshot: ReturnType<typeof choices>, ask: Ask, show: Show) {
  const { items, version } = snapshot
  if (version < 38) show('旧版档案的检查历史不明，不能抽取或比较。')
  show('以下主题仅供主持人在本机选择，请勿转发。依次为产品、主题、当前状态、领域和时间（UTC）。')
  if (new Set(items.map(item => item.label)).size < items.length) show('有同名且时间相同的项，请按编号核实。无法区分时请取消。')
  const labels = items.map(({ label }, i) => (i + 1) + '  ' + label)
  labels.forEach(line => show(line))
  const selection = await ask('跟踪项编号（空格分隔，或输入「全部」）')
  const indices = selection === '全部' ? items.map((_, i) => i) :
    selection.split(/\s+/).map(n => /^[1-9]\d*$/.test(n) ? Number(n) - 1 : -1).sort((a, b) => a - b)
  if (indices.length > 500 || new Set(indices).size !== indices.length || indices.some(n => !items[n])) {
    throw new GuideError('请选择不重复的列表编号，最多 500 项。')
  }
  const sample = sampleKind.parse(await ask('样本类型（合成 / 真人实机 / 真人模拟）'))
  const scope = code.parse(await ask('范围代号（英文字母、数字、下划线或短横线，最多 32 位）'))
  const zone = await ask('当地时区（如 Asia/Shanghai）')
  try { new Intl.DateTimeFormat('sv-SE', { timeZone: zone }) } catch { throw new GuideError('无法识别该时区。') }
  const seed = code.parse(await ask('预先约定的种子（与范围代号格式相同）'))
  const first = date.parse(await ask('前期首个周一（YYYY-MM-DD）'))
  const early = count(await ask('前期周数'))
  const late = count(await ask('后期周数（连续，合计最多 104 周）'))
  if (early + late > 104 || new Date(first).getUTCDay() !== 1) throw new GuideError('请检查起始周一和前后期周数。')
  const replayAt = sample === '合成' ? await ask('合成时钟（UTC，如 2027-02-01T00:00:00Z，回车用当前时间）') : undefined
  const mapping = indices.map((n, i) => ({ id: items[n]!.id, code: String(i + 1).padStart(2, '0') }))
  const plan = planSchema.parse({
    sample, scope, zone, seed, replayAt: replayAt || undefined,
    items: mapping,
    weeks: Array.from({ length: early + late }, (_, i) => ({
      day: new Date(Date.parse(first) + i * 7 * 86400000).toISOString().slice(0, 10), period: i < early ? '前期' : '后期'
    }))
  })
  return { plan, selectionLabels: indices.map((n, i) => mapping[i]!.code + ' ← ' + labels[n]) }
}

async function prepare(home: string, ask: Ask, show: Show) {
  if (!exists(join(home, 'isolated.db'))) throw new GuideError('缺少已关闭的独立试用副本，请按手册准备。')
  const snapshot = choices(home)
  const { plan, selectionLabels } = await choosePlan(snapshot, ask, show)
  const { sample, scope, zone, seed, replayAt } = plan
  const studyFile = join(home, 'study.json')
  const create = !exists(studyFile)
  const study = create ? blankStudy(sample, await ask('试用开始日（YYYY-MM-DD）'), await ask('观察截止日（不含当日）')) : load(studyFile)
  let header
  try { header = validateStudy(study, plan) } catch {
    throw new GuideError('请确认评分表的样本一致、抽查为空、日期覆盖全部计划周。')
  }
  show('每个已结束的自然周从无提醒项中抽取一项。确认后固定范围、周次和种子。')
  show([sample, scope, zone, '种子 ' + seed, replayAt || '当前时间'].join(' · '))
  show((create ? '新建空白表' : '沿用评分表') + ' ' + header.start + ' 至 ' + header.asOf + '（不含）')
  selectionLabels.forEach(line => show(line))
  show(plan.weeks.map(w => w.period + ' ' + w.day).join(' / '))
  await confirm(ask, '固定本次计划')
  reserved(home, temp => {
    if (fingerprint(choices(home)) !== fingerprint(snapshot) || readdirSync(home).some(n => date.safeParse(n).success) ||
        (!create && fingerprint(load(studyFile)) !== fingerprint(study))) throw new GuideError('试用内容有变化，请重新预览。')
    const files = ['plan.check', 'plan.json']
    if (create) {
      files.unshift('study.json')
      save(join(temp, 'study.json'), study)
    }
    save(join(temp, 'plan.check'), fingerprint(plan))
    save(join(temp, 'plan.json'), plan)
    const published: string[] = []
    try {
      for (const name of files) {
        linkSync(join(temp, name), join(home, name))
        published.push(name)
      }
    } catch (error) {
      for (const name of published) rmSync(join(home, name))
      throw error
    }
  })
  show('计划已固定。再次运行本命令可冻结已结束的周。')
}

async function confirm(ask: Ask, action: string) {
  const choice = await ask(action + '？输入「确认」继续，回车取消')
  if (!choice) throw new Cancelled()
  if (choice !== '确认') throw new GuideError('未收到确认，未写入。')
}

async function handoff(home: string, day: string, key: string, ask: Ask, show: Show) {
  const read = () => reviewWeek(home, day, key)
  const { folder, entry, material } = read()
  const sheet = reviewerSheet(material, entry.proof)
  const name = '核对单.txt'
  const file = join(folder, name)
  show(sheet)
  await confirm(ask, '只在周目录保存核对单，不会发送')
  reserved(folder, temp => {
    if (read().entry.proof !== entry.proof) throw new GuideError('材料已变化，请重新预览。')
    if (exists(file)) {
      if (readText(file) !== sheet) throw new GuideError('同名文件内容不同，未覆盖。')
      return
    }
    writeFileSync(join(temp, name), sheet, { flag: 'wx', mode: 0o600 })
    linkSync(join(temp, name), file)
  })
  show('周目录已有核对单.txt。获准后只交接此文件，另请核对者核实官方记录。')
}

async function record(home: string, day: string, key: string, ask: Ask, show: Show) {
  const read = () => reviewWeek(home, day, key)
  const { folder, entry } = read()
  if (await ask('请输入核对者带回的核对代号') !== reviewCode(entry.proof)) throw new GuideError('代号不符，请核对样本和周次。')
  show('只按实际回答记录。回车保留原值，输入 0 设为未知。')
  const label = (v: string | boolean | null) => v === null ? '未知' : typeof v === 'string' ? v : v ? '是' : '否'
  const changes: string[] = []
  async function field<T extends string | boolean>(title: string, old: T | null, options: T[]) {
    const choices = [null, ...options]
    const input = await ask(title + '（原值 ' + label(old) + '） ' + choices.map((v, i) => i + ' ' + label(v)).join(' / '))
    if (input && (!/^\d$/.test(input) || Number(input) >= choices.length)) throw new GuideError('请输入列出的选项。')
    const value = input ? choices[Number(input)] ?? null : old
    changes.push(title + '  ' + label(old) + ' → ' + label(value))
    return value
  }
  const next = { ...entry,
    result: await field('核实结论', entry.result, ['无进展', '漏报', '源缺失'] as const),
    independent: await field('另一人已独立核实', entry.independent, [true, false]),
    manual: await field('参与者另行手查', entry.manual, [true, false])
  }
  changes.forEach(line => show(line))
  await confirm(ask, '保存本周回答')
  reserved(folder, temp => {
    if (fingerprint(read().entry) !== fingerprint(entry)) throw new GuideError('回答已变化，请重开后再核对。')
    if (fingerprint(next) === fingerprint(entry)) return
    save(join(temp, 'review.json'), next)
    renameSync(join(temp, 'review.json'), join(folder, 'review.json'))
  })
  show('本周回答已核对。同一周只计一次，未核实的回答不能用于比较。')
}

function report(home: string, show: Show) {
  const { 样本, 用户价值, 第15天, 第90天, 抽查周数 } = scoreAudits(home)
  show(样本 + ' · ' + 用户价值)
  show('抽查周数  ' + Object.entries(抽查周数).map(([name, count]) => name + ' ' + count).join(' / '))
  show('第 15 天  ' + (第15天?.首个未过线项 ?? '待验证'))
  if (!第90天) return show('第 90 天  待验证')
  show('第 90 天  效率' + 第90天.效率 + ' · 复用' + 第90天.复用)
  for (const period of ['前期', '后期'] as const) {
    const row = 第90天[period]
    show(period + '  ' + Object.entries(row).map(([name, count]) => name + ' ' + count).join(' / '))
  }
  show('无提醒抽查  ' + 第90天.无提醒)
}

/** Each invocation performs one explicitly confirmed action. EOF never supplies a default answer. */
export async function guide(directory: string, input: (prompt: string) => Promise<string | undefined>, show: Show) {
  const home = localDirectory(directory)
  const ask = async (prompt: string) => {
    const value = (await input(prompt))?.trim()
    if (value === undefined) throw new GuideError('输入中断，未保存。')
    if (value === '取消') throw new Cancelled()
    return value
  }
  show('无提醒周抽查 · 输入「取消」可退出')
  try {
    if (!exists(join(home, 'plan.json'))) return await prepare(home, ask, show)
    const action = await ask('1 冻结一周   2 预览并保存核对单   3 补录或纠错   4 匿名复算')
    if (action === '4') return report(home, show)
    if (!['1', '2', '3'].includes(action)) throw new GuideError('请选择 1 至 4。')
    const plan = readPlan(home)
    const key = fingerprint(plan)
    show(plan.sample + ' · ' + plan.zone)
    for (const w of plan.weeks) show(w.day + ' ' + w.period + (exists(join(home, w.day)) ? ' 已有记录' : ' 未冻结'))
    const day = await ask('输入计划中的周一（YYYY-MM-DD）')
    const week = plan.weeks.find(w => w.day === day)
    if (!week) throw new GuideError('该周不在计划中。')
    show(plan.sample + ' · ' + week.period + ' · ' + day)
    if (action === '2') return await handoff(home, day, key, ask, show)
    if (action === '3') return await record(home, day, key, ask, show)
    if (exists(join(home, day))) throw new GuideError('该周已有记录，不能重抽。')
    await confirm(ask, '冻结此周，之后不能重抽')
    show(JSON.stringify(freezeWeek(home, day, key)))
  } catch (error) {
    if (!(error instanceof Cancelled)) throw error
    show('已取消，未写入。')
  }
}
