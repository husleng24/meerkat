// Run in a disposable build directory. See docs/verification/evidence-trial/desktop/README.md.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const Database = require('better-sqlite3')
const { _electron } = require('playwright-core')
const { profile, developmentElectron } = require('./trial/run.cjs')
const { seed, marker, commit } = require('./evidence-trial/seed.cjs')

if (!process.argv[2]) throw Error('请指定新的截图目录')
const output = resolve(process.argv[2])
fs.mkdirSync(output)
const { home, env, dispose } = profile()
const report = { fixture: '隔离演练，修订、故障、长文与历史交付均为模拟材料', commit, steps: [] }
let app, page

function snapshot(version = 38) {
  const db = new Database(join(home, 'meerkat.db'), { readonly: true })
  try {
    assert.equal(db.pragma('user_version', { simple: true }), version)
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
    assert.deepEqual(db.pragma('foreign_key_check'), [])
    const all = table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()
    return { actions: all('product_actions'), preferences: all('product_preferences'),
      deliveries: all('deliveries'), updates: all('story_updates') }
  } finally { db.close() }
}

const button = name => page.getByRole('button', { name, exact: true }).first()
const nav = title => page.locator('button[title^="' + title + '"]').first().click()
const region = () => page.getByRole('region', { name: '公开依据' })
const query = () => region().getByRole('searchbox', { name: '查找版本或原文' })
const choice = tag => region().getByRole('checkbox', { name: '选择 ' + tag, exact: true })
const preview = () => region().getByLabel('选中依据预览')
const copy = () => button('复制选中依据')
const effects = async () => ({ ...await app.evaluate(() => global.effects), inApp: await page.evaluate(() => window.notices) })
const clipboard = () => page.evaluate(() => window.attempts)
const state = async () => ({ db: snapshot(), effects: await effects() })

async function record(step, before) {
  const after = await state()
  if (before) assert.deepEqual(after, before, '查找、预览或复制意外改变了数据或引发其他副作用')
  const { actions, preferences, deliveries, updates } = after.db
  const row = { step, preferences: preferences.length, actions: actions.length,
    pending: updates.filter(u => u.pending).length, corrections: updates.filter(u => JSON.parse(u.detail_json).kind === 'correction').length,
    deliveries: deliveries.map(d => d.state), notifications: after.effects.notifications, inApp: after.effects.inApp, scans: after.effects.scans.length,
    clipboardCalls: (await clipboard()).length }
  assert.equal(row.pending, 4 + row.corrections)
  assert.equal(row.pending, updates.length)
  report.steps.push(row)
  console.log(step, '待看', row.pending, '通知请求', row.notifications, '站内提醒', row.inApp, '剪贴板调用', row.clipboardCalls)
  return after
}

async function resize(width, height) {
  await app.evaluate(({ BrowserWindow, screen }, dimensions) => {
    const { x, y } = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0].setContentBounds({ x, y, ...dimensions })
  }, { width, height })
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height])
}

async function capture(name, position) {
  if (position) await position.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: join(output, name + '.png'), scale: 'css', animations: 'disabled' })
}

async function launch(phase) {
  app = await _electron.launch({
    cwd: process.cwd(), executablePath: developmentElectron(), env: { ...env, CHECK_PHASE: phase },
    args: [join(__dirname, 'evidence-trial/desktop.cjs'), '--user-data-dir=' + home, '--use-mock-keychain', '--force-device-scale-factor=1',
      '--password-store=basic', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND']
  })
  for (const name of ['userData', 'sessionData', 'home', 'documents']) {
    assert.equal(await app.evaluate(({ app }, key) => app.getPath(key), name), home)
  }
  page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  await page.waitForFunction(() => document.visibilityState === 'visible')
  await page.evaluate(() => {
    window.attempts = []
    window.notices = 0
    window.meerkat.stories.onNotice(rows => { window.notices += rows.length })
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text) {
        window.attempts.push(text)
        if (window.rejectNext) {
          window.rejectNext = false
          throw Error('合成私密 · 拒绝')
        }
      }
    } })
  })
  await resize(1160, 825)
}

async function select(tag, term = tag) {
  await query().fill(term)
  await choice(tag).check()
  await page.waitForFunction(value => document.querySelector('[aria-label="选中依据预览"]')?.value.includes(value), tag)
}

async function write(fail = false) {
  const text = await preview().inputValue()
  assert.ok(!text.includes(marker))
  const count = (await clipboard()).length
  if (fail) await page.evaluate(() => { window.rejectNext = true })
  await copy().click()
  await region().getByText(fail ? '复制失败，请重试' : '已复制选中依据').waitFor()
  assert.ok(!(await region().innerText()).includes(marker))
  const attempts = await clipboard()
  assert.equal(attempts.length, count + 1)
  assert.equal(attempts.at(-1), text)
  return text
}

async function scan(phase) {
  const readTime = () => page.evaluate(async () => (await window.meerkat.stories.list())[0].check.at)
  const before = await readTime()
  const calls = (await clipboard()).length
  await app.evaluate((_, name) => global.setPhase(name), phase)
  await button('重新检查主题').click()
  await page.waitForFunction(async at => (await window.meerkat.stories.list())[0].check.at > at, before)
  await button('重新检查主题').waitFor()
  if (await button('关闭进展提示').isVisible()) await button('关闭进展提示').click()
  assert.equal((await clipboard()).length, calls)
  return page.evaluate(async () => {
    const api = window.meerkat.stories
    const [story] = await api.list()
    return api.recheck({ id: story.id })
  })
}

async function run() {
  seed(home, resolve(process.argv[3] || '.'))
  const original = snapshot(37)
  assert.deepEqual(original.actions.map(r => JSON.parse(r.snapshot).disposition), ['wait', 'retest'])
  assert.deepEqual(original.deliveries.map(r => r.state), ['failed', 'accepted'])
  assert.equal(original.preferences.length, 1)
  assert.equal(original.updates.length, 4)
  await launch('start')
  await nav('今日')
  await page.getByText('AI 综合').first().click()
  await button('查看跟踪').waitFor()
  await capture('today')
  const opened = await record('旧库重开')
  assert.deepEqual(opened.db, original)
  const backups = join(home, 'meerkat.db.backups')
  const files = fs.readdirSync(backups)
  assert.equal(files.length, 1)
  const saved = new Database(join(backups, files[0]), { readonly: true })
  try {
    assert.equal(saved.pragma('user_version', { simple: true }), 37)
    assert.equal(saved.pragma('integrity_check', { simple: true }), 'ok')
    assert.deepEqual(saved.pragma('foreign_key_check'), [])
    assert.deepEqual(saved.prepare('SELECT * FROM product_actions ORDER BY rowid').all(), original.actions)
  } finally { saved.close() }
  await button('查看跟踪').click()
  await button('收起复核').waitFor()
  const toggle = button('查找与复制依据')
  await toggle.focus()
  await page.keyboard.press('Enter')
  await query().waitFor()
  assert.ok(await query().evaluate(el => el === document.activeElement))
  await region().getByRole('button', { name: '下一页' }).waitFor()
  assert.equal(await region().getByRole('checkbox').count(), 10)
  assert.equal(await choice('v2.0.100').count(), 0)
  await region().getByRole('button', { name: '下一页' }).click()
  await choice('v2.0.100').waitFor()
  assert.equal(await region().getByRole('checkbox').count(), 9)
  await query().fill('查无此项')
  await region().getByText(/本地未找到/).first().waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await toggle.evaluate(el => el === document.activeElement))
  await page.keyboard.press('Enter')
  await query().fill('离线同步')
  const long = choice('v2.0.100')
  await long.waitFor()
  for (let i = 0; i < 8 && !(await long.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab')
  }
  assert.ok(await long.evaluate(el => el === document.activeElement))
  await page.keyboard.press('Space')
  await preview().waitFor()
  assert.match(await preview().inputValue(), /节选[\s\S]*仅限测试环境。\n离线同步尚未开放。\n请勿用于生产。/)
  await write()
  await capture('long', region())
  assert.ok(await region().locator('mark').evaluate(mark => {
    const hit = mark.getBoundingClientRect()
    const panel = mark.parentElement.getBoundingClientRect()
    const line = parseFloat(getComputedStyle(mark).lineHeight)
    return mark.textContent === '离线同步' && hit.top >= panel.top + line && hit.bottom <= panel.bottom - line
  }), '命中行与上下两行须在同一可视区域')
  await button('清空选择').click()
  await preview().waitFor({ state: 'hidden' })
  assert.equal(await copy().count(), 0)
  await record('跨页、键盘、长文复制、清空', opened)
  await select('v2.1.349', 'EVENTS')
  await select('v2.1.353', 'generally')
  const two = await preview().inputValue()
  assert.match(two, /349[\s\S]*opt-in beta[\s\S]*353[\s\S]*generally available/)
  await capture('pair', region())
  await resize(720, 520)
  await write(true)
  await capture('narrow', region())
  assert.equal(await write(), two)
  await resize(1160, 825)
  await record('跨批选择、清空、剪贴板拒绝后重试', opened)
  const gap = await scan('gap')
  assert.ok(gap.gap)
  assert.equal(gap.verifiedAt, Date.UTC(2026, 11, 19, 0, 30))
  const missing = await record('模拟 503')
  await region().getByText(/检查有缺口.*08:30/).waitFor()
  await page.waitForFunction(() => document.querySelector('[aria-label="选中依据预览"]')?.value.includes('检查存在缺口'))
  assert.match(await write(), /检查存在缺口/)
  await preview().evaluate(el => { el.scrollTop = el.scrollHeight })
  await capture('gap', region())
  await record('缺口状态复制历史记录', missing)
  assert.ok(!(await scan('recovery')).gap)
  assert.equal((await scan('edit')).changes[0].kind, 'edited')
  await region().getByRole('alert').filter({ hasText: /所选原文已变化/ }).waitFor()
  assert.equal(await preview().count(), 0)
  const edited = await record('补写后原选择失效')
  await button('清空选择').click()
  await select('v2.1.349')
  assert.match(await preview().inputValue(), /See setup instructions/)
  await record('重新选择已补写说明', edited)
  const corrected = await scan('correction')
  assert.ok(corrected.changes.some(change => change.kind === 'corrected'))
  await region().getByText(/已更正/).first().waitFor()
  assert.equal(await preview().count(), 0)
  assert.ok(!await copy().count() || await copy().isDisabled())
  assert.equal(await choice('v2.1.349').count(), 0)
  await region().getByText(/此前记录.*已失效/).click()
  assert.match(await region().innerText(), /See setup instructions/)
  await capture('corrected', region())
  const updated = await record('更正后旧预览失效')
  await button('清空选择').click()
  await select('v2.1.353')
  const current = await write()
  assert.match(current, /353[\s\S]*generally available/)
  assert.doesNotMatch(current, /349|beta/)
  await capture('fresh', region())
  await record('重新核对并复制 353', updated)
  const withdrawn = await scan('withdrawal')
  assert.ok(withdrawn.changes.some(change => change.kind === 'withdrawn'))
  await region().getByText(/已撤回/).first().waitFor()
  assert.equal(await preview().count(), 0)
  assert.equal(await choice('v2.1.353').count(), 0)
  await capture('withdrawn', region())
  const final = await record('撤回后不可重新选择')
  await scan('repeat')
  const repeated = await record('重复采集')
  assert.equal(repeated.effects.notifications + repeated.effects.inApp, final.effects.notifications + final.effects.inApp)
  assert.deepEqual(repeated.db, final.db)
  assert.deepEqual(final.db.preferences, original.preferences)
  assert.deepEqual(final.db.actions, original.actions)
  assert.deepEqual(final.db.deliveries, original.deliveries)
  assert.deepEqual(final.db.updates.slice(0, 4), original.updates)
  assert.equal(final.db.updates.length, 6)
  assert.equal(final.effects.notifications + final.effects.inApp, 2)
  assert.equal(final.effects.links, 0)
  assert.deepEqual(repeated.effects.scans, ['gap', 'recovery', 'edit', 'correction', 'withdrawal', 'repeat'])
  report.effects = repeated.effects
  report.clipboard = await clipboard()
  assert.equal(report.clipboard.length, 5)
  await app.close()
  await launch('repeat')
  await nav('周回顾')
  await page.getByText(/官方已撤回/).first().waitFor()
  const weekly = await page.locator('body').innerText()
  for (const term of ['opt-in beta', 'generally available', '官方已更正', '等补充使用范围', '安排隔离重测']) assert.ok(weekly.includes(term), term)
  await capture('weekly')
  await button('查看跟踪').click()
  await button('收起复核').waitFor()
  await button('查找与复制依据').click()
  assert.equal(await query().inputValue(), '')
  assert.equal(await preview().count(), 0)
  const restarted = await record('重启回查，选择已清空')
  assert.deepEqual(restarted.db, final.db)
  assert.deepEqual(fs.readdirSync(backups), files)
  assert.equal(restarted.effects.notifications + restarted.effects.inApp, 0)
  await app.close()
  app = undefined
  for (const file of fs.readdirSync(join(home, 'logs')).filter(f => f.endsWith('.log'))) {
    assert.ok(!fs.readFileSync(join(home, 'logs', file), 'utf8').includes(marker))
  }
  fs.writeFileSync(join(output, 'flow.json'), JSON.stringify(report, null, 2) + '\n')
}

run().catch(async error => {
  console.error(error)
  if (page && !page.isClosed()) {
    await capture('failure').catch(() => {})
    console.error((await page.locator('body').innerText()).slice(-1000))
  }
  process.exitCode = 1
}).finally(async () => {
  try { if (app) await app.close() } finally { dispose() }
})
