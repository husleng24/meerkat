const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { createHash } = require('node:crypto')
const Database = require('better-sqlite3')
const { _electron } = require('playwright-core')
const { profile, developmentElectron } = require('../trial/run.cjs')
require('tsx/cjs')
const { createStore } = require('../../src/adapters/store-sqlite/store')
const { seedSources } = require('../../src/app/seed-sources')
const { parseTopicPresets, seedTopicPresets } = require('../../src/app/topic-presets')
const { seedDefaultMembership } = require('../../src/app/topics')
const { markOnboardingComplete } = require('../../src/app/onboarding')
const { seedSelection, NOW } = require('./fixtures.ts')
const { seedHistory } = require('./history-fixture.ts')

if (!process.argv[2]) throw Error('请指定新的截图目录')
const output = resolve(process.argv[2])
fs.mkdirSync(output)
const fixture = profile()
const now = NOW
const file = join(fixture.home, 'meerkat.db')
const report = {
  sample: '隔离合成数据库，真实 Electron 窗口，固定时钟，外部接口为替身',
  node: process.version, platform: process.platform, arch: process.arch, at: now, sessions: []
}
let app, page, db, before, session

function seed() {
  const store = createStore(file)
  try {
    seedSources(store, require('../../resources/sources.json'))
    seedDefaultMembership(store)
    seedTopicPresets(store, parseTopicPresets(require('../../resources/topic-presets.json')))
    seedSelection(store, now)
    seedHistory(store)
    const topic = store.topics.get('ai')
    store.topics.upsert({ ...topic, id: 'empty', name: '无来源主题' })
    store.topics.upsert({ ...topic, id: 'quiet', name: '一小时窗口', selectionPolicy: { ...topic.selectionPolicy, windowHours: 1 } })
    store.topics.setSources('quiet', ['s1'])
    for (const topic of store.topics.list()) store.topics.upsert({ ...topic, enabled: false })
    markOnboardingComplete(store, { skipped: true })
    store.settings.set('update.lastCheckedAt', now)
    store.settings.set('update.lastSuccessAt', now)
  } finally { store.close() }
}

function state() {
  const tables = db.pragma('table_list')
    .filter(t => t.schema === 'main' && t.type === 'table' && !t.name.startsWith('sqlite_'))
    .map(t => t.name).sort()
  return Object.fromEntries(tables.map(name => {
    const rows = db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all()
    return [name, createHash('sha256').update(JSON.stringify(rows)).digest('hex')]
  }))
}

const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const modal = () => page.getByRole('dialog', { name: '试算选材' })
const trigger = () => button('试算选材')
const limit = () => modal().getByLabel('试算上限')
const draft = () => page.getByLabel('候选上限', { exact: true })
const focused = target => target.evaluate(el => document.activeElement === el)

async function launch(width, height) {
  const { home, env } = fixture
  app = await _electron.launch({
    executablePath: developmentElectron(), cwd: process.cwd(), env: { ...env, TZ: 'Asia/Shanghai', CHECK_TIME: String(now) },
    args: [join(__dirname, 'desktop.cjs'), '--user-data-dir=' + home, '--use-mock-keychain', '--force-device-scale-factor=1',
      '--password-store=basic', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND']
  })
  for (const key of ['userData', 'sessionData', 'home', 'documents']) {
    assert.equal(await app.evaluate(({ app }, key) => app.getPath(key), key), home)
  }
  page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  await page.waitForFunction(() => document.visibilityState === 'visible')
  await app.evaluate(({ BrowserWindow, screen }, size) => {
    const { x, y } = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0].setContentBounds({ x, y, ...size })
  }, { width, height })
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height])
  await page.clock.setFixedTime(now)
  report.electron = await app.evaluate(() => process.versions.electron)
  await page.evaluate(() => {
    window.copies = window.notices = 0
    window.meerkat.stories.onNotice(rows => { window.notices += rows.length })
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText() { window.copies++ } } })
  })
  await page.locator('button[title^="设置"]').first().click()
  const navigation = page.getByRole('navigation', { name: '设置分类' })
  await navigation.waitFor()
  const category = navigation.getByRole('combobox', { name: '设置分类' })
  if (await category.isVisible()) {
    await category.selectOption({ label: '选材策略' })
    await category.focus()
  } else {
    await navigation.getByRole('button', { name: '选材策略' }).click()
  }
  await page.getByRole('heading', { name: '选材策略' }).waitFor()
  await trigger().waitFor()
  assert.equal(await draft().inputValue(), '10')
  assert.equal(await modal().count(), 0)
  db = new Database(file, { readonly: true })
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  const audit = await app.evaluate(() => {
    global.monitorReplay = true
    return global.selectionAudit
  })
  assert.ok(audit.writes > 0 && audit.queries > 0, '启动时应观察到读写')
  before = { tables: state(), version: db.pragma('data_version', { simple: true }), audit }
  if (report.tables) assert.deepEqual(report.tables, Object.keys(before.tables))
  else report.tables = Object.keys(before.tables)
  session = { width, height, checks: [], captures: [] }
  report.sessions.push(session)
}

// The global source list in Settings includes all sources, even off screen.
// Check every result in the dialog and any sentinel visible in the viewport.
async function checkPrivacy() {
  assert.ok(await page.evaluate(() => {
    const marker = /合成私密|异域私密材料|其他主题私密来源/
    if (marker.test(document.querySelector('dialog')?.textContent ?? '')) return false
    const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (text.nextNode()) {
      if (!marker.test(text.currentNode.textContent)) continue
      const box = text.currentNode.parentElement.getBoundingClientRect()
      if (box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth) return false
    }
    return true
  }), '发现跨主题或超过七期的隐私标记')
}

async function check(name) {
  const { effects, audit } = await app.evaluate(() => ({ effects: global.effects, audit: global.selectionAudit }))
  const { copies, notices } = await page.evaluate(() => ({ copies: window.copies, notices: window.notices }))
  assert.deepEqual(state(), before.tables, '业务表发生变化')
  assert.equal(db.pragma('data_version', { simple: true }), before.version, '有其他连接提交了写入')
  const observed = {
    writes: audit.writes - before.audit.writes, blocked: effects.blocked, external: effects.links.length,
    scans: effects.scans.length, mail: audit.mail, notifications: effects.notifications + notices, clipboard: copies + audit.clipboard,
    leaks: audit.leaks
  }
  assert.ok(Object.values(observed).every(n => n === 0), JSON.stringify(observed))
  await checkPrivacy()
  session.checks.push(name)
  session.writesAndEffects = observed
  session.reads = audit.queries - before.audit.queries
  session.calls = audit.channels.reduce((counts, channel) => {
    counts[channel] = (counts[channel] || 0) + 1
    return counts
  }, {})
}

async function capture(name) {
  await page.evaluate(() => document.fonts.ready)
  const bounds = await modal().evaluate(el => {
    const r = el.getBoundingClientRect()
    const overflow = [el, ...el.querySelectorAll('div, article, section')].filter(n =>
      n.clientWidth && n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'auto')
      .map(n => [n.className, n.scrollWidth, n.clientWidth])
    return { overflow, fits: r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 &&
      r.bottom <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth }
  })
  await checkPrivacy()
  await page.screenshot({ path: join(output, name + '.png'), scale: 'css', animations: 'disabled' })
  assert.deepEqual(bounds, { overflow: [], fits: true }, '弹窗溢出或出现横向滚动')
  session.captures.push(name + '.png')
}

async function inView(target) {
  return target.evaluate(el => new Promise(resolve => {
    const observer = new IntersectionObserver(([entry]) => {
      observer.disconnect()
      resolve(entry.intersectionRatio > 0.99)
    })
    observer.observe(el)
  }))
}

async function close() {
  assert.ok(session.reads > 0, '试算应读取本地数据库')
  assert.ok(session.calls['selectionReplay:open'] > 0)
  const navigation = new Set(['prompts:list', 'prompts:evaluations', 'schedule:get', 'sources:recommend',
    'sources:list', 'topics:sourceIds', 'brief:latest'])
  const other = Object.keys(session.calls).filter(channel =>
    !/^selectionReplay:(open|materials|history|close)$/.test(channel) && !navigation.has(channel))
  assert.deepEqual(other, [], '试算期间触发了其他接口')
  db.close()
  db = undefined
  await app.close()
  app = undefined
  const logs = fs.readdirSync(join(fixture.home, 'logs')).filter(f => f.endsWith('.log'))
  assert.ok(logs.length > 0, '未找到应用日志')
  for (const entry of logs) {
    assert.doesNotMatch(fs.readFileSync(join(fixture.home, 'logs', entry), 'utf8'), /合成私密|异域私密材料|其他主题私密来源/)
  }
}

async function tabTo(target) {
  await target.waitFor()
  for (let i = 0; i < 45; i++) {
    if (await focused(target)) return
    await page.keyboard.press('Tab')
  }
  throw Error('按 Tab 无法到达目标控件 ' + target)
}

async function activate(target, keyboard) {
  if (!keyboard) return target.click()
  await tabTo(target)
  await page.keyboard.press('Enter')
}

async function open(keyboard) {
  await activate(trigger(), keyboard)
  await limit().waitFor()
  assert.ok(await focused(limit()))
  assert.equal(await limit().inputValue(), '10')
}
async function leave(keyboard, original = '58') {
  if (keyboard) await page.keyboard.press('Escape')
  else await button('关闭试算', modal()).click()
  await modal().waitFor({ state: 'detached' })
  assert.ok(await focused(trigger()), '关闭时焦点未返回试算入口')
  assert.equal(await draft().inputValue(), original, '试算覆盖了选材草稿')
}
async function search(query, keyboard, history = false) {
  const field = modal().getByLabel(history ? '查找历史引用' : '查找本地材料')
  if (keyboard) {
    await tabTo(field)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(query)
    await page.keyboard.press('Enter')
  } else {
    await field.fill(query)
    await button('查找', modal()).click()
  }
}
async function see(pattern) {
  await modal().getByText(pattern).first().waitFor()
}

async function walkthrough(keyboard) {
  await draft().fill('58')
  await open(keyboard)
  if (keyboard) {
    await capture('focus')
    await page.keyboard.insertText('12')
    await page.keyboard.press('Enter')
  } else {
    for (const bad of ['9', '201', '11.5']) {
      await limit().fill(bad)
      assert.equal(await button('开始试算', modal()).isDisabled(), true)
      await page.keyboard.press('Enter')
      await modal().getByRole('alert').waitFor()
      assert.match(await modal().getByRole('alert').innerText(), /整数/)
    }
    await check('越界及小数上限')
    await limit().fill('12')
    await button('开始试算', modal()).click()
  }

  await see(/新增\s*2/)
  assert.match(await modal().innerText(), /移除\s*0/)
  assert.match(await modal().innerText(), /保留\s*10/)
  await modal().locator('summary').first().waitFor()
  assert.deepEqual(await modal().locator('table tbody tr').evaluateAll(rows =>
    rows.map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent))),
    [['1', '1', '1', '2', '10'], ['1', '1', '1', '0', '12']])
  for (const part of ['开发工具', '已保存 · 上限 10', '试算 · 上限 12', '新增 2', '移除 0', '保留 10', '2026/12/25']) {
    const label = modal().getByText(part, { exact: part === '开发工具' }).first()
    assert.ok(await inView(label), '首屏不可见 ' + part)
  }
  await capture(keyboard ? 'compare-narrow' : 'compare')
  await check('同批上限 10 → 12')
  await search('撤回', keyboard)
  const article = modal().locator('[data-material="v12"]')
  await activate(article.locator('summary'), keyboard)
  await see(/新平台已暂停开放/)
  assert.match(await article.innerText(), /超出上限/)
  assert.match(await article.innerText(), /第 12 名 · 20 分/)
  assert.equal(await article.getByRole('link').getAttribute('href'), 'https://example.org/changelog#v12')
  await capture(keyboard ? 'withdrawal-narrow' : 'withdrawal')
  await check('按标题查到撤回摘录和未入选原因')

  await activate(button('查这条的引用', modal()), keyboard)
  await see(/撤回前的开放公告/)
  assert.doesNotMatch(await modal().innerText(), /开发者公告|窗口外旧版/)
  assert.equal(await modal().getByRole('link').first().getAttribute('href'), 'https://example.org/changelog#v12')
  await see(/记录不足/)
  const evidence = await modal().innerText()
  for (const pattern of [/最近 7 期/, /仅预览/, /可读记录中未找到/, /来源失败 1 个/, /仅复用本地 2 个来源/]) {
    assert.match(evidence, pattern)
  }
  await capture(keyboard ? 'history-narrow' : 'history')
  if (keyboard) {
    await tabTo(modal().getByRole('link').first())
    await page.keyboard.press('End')
    const last = modal().getByText(/仅复用本地 2 个来源/)
    for (let i = 0; i < 20 && !await inView(last); i++) await page.keyboard.press('ArrowDown')
    assert.ok(await inView(last), '键盘未能查看最后一期')
    await capture('history-end')
  }
  await check('精确查回第 12 版的旧标题，排除相邻版本与其他主题')
  await activate(button('查找全部引用', modal()), keyboard)
  await see(/开发者公告/)
  await search('窗口外旧版', keyboard, true)
  await modal().getByRole('link', { name: /#old/ }).waitFor()
  await modal().getByRole('link', { name: /#v12/ }).waitFor({ state: 'detached' })
  await see(/窗口外旧版/)
  assert.doesNotMatch(await modal().innerText(), /撤回前的开放公告/)
  await check('在当前窗口外按历史标题查证')
  await activate(button('清空', modal()), keyboard)
  await see(/开发者公告/)
  if (!keyboard) {
    await button('本次试算', modal()).click()
    await article.waitFor()
    await search('s2', false)
    await see(/共 2 条/)
    assert.deepEqual((await modal().locator('details').evaluateAll(rows => rows.map(row => row.dataset.material))).sort(), ['v02', 'v11'])
    await button('清空', modal()).click()
    await see(/共 15 条/)
    await button('下一页', modal()).click()
    await see(/第 11–15 条/)
    await button('上一页', modal()).click()
    await see(/第 1–10 条/)
    await check('按来源过滤并返回完整分页')
    await search('本地无匹配词', false)
    await see(/没有匹配的材料/)
    await check('空匹配不等于没有变化')
    await button('清空', modal()).click()
    await modal().getByLabel('材料去向').selectOption('merged')
    const merged = modal().locator('[data-material="v02"]')
    await merged.locator('summary').click()
    await see(/因原文地址相同/)
    assert.match(await merged.innerText(), /仅有标题，缺少摘录/)
    await check('查合并项与标题缺口')
    for (const [filter, item, reason] of [['previous', 'prev', /过去 90 天/], ['excluded', 'otherbucket', /本次仅选/]]) {
      await modal().getByLabel('材料去向').selectOption(filter)
      const row = modal().locator('[data-material="' + item + '"]')
      await row.locator('summary').click()
      assert.match(await row.innerText(), reason)
    }
    await check('查此前已引用与板块未选')
  }
  await leave(keyboard)
  await check('退出并保留草稿及入口焦点')
}

async function interruption() {
  await open(false)
  await app.evaluate(() => { global.rejectNext = 'selectionReplay:open' })
  await button('开始试算', modal()).click()
  await modal().getByRole('alert').waitFor()
  await check('模拟 IPC 中断后显示错误')
  await button('开始试算', modal()).click()
  await see(/新增\s*0/)
  await check('同上限重试，无新增')
  await limit().fill('11')
  assert.equal(await modal().locator('table').count(), 0, '输入变化后旧结果仍然显示')
  await button('开始试算', modal()).click()
  await see(/新增\s*1/)
  await check('修改输入立即移除旧结果，可重新计算')
  await leave(true)

  await open(false)
  await app.evaluate(() => { global.holdNext = 'selectionReplay:open' })
  await limit().fill('12')
  await button('开始试算', modal()).click()
  for (let i = 0; i < 100 && !await app.evaluate(() => global.selectionAudit.holding); i++) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.ok(await app.evaluate(() => global.selectionAudit.holding))
  await leave(true)
  await open(false)
  await limit().fill('11')
  await button('开始试算', modal()).click()
  await see(/新增\s*1/)
  await app.evaluate(() => { global.releaseResponse() })
  await search('撤回', false)
  await see(/撤回新平台试用资格/)
  assert.doesNotMatch(await modal().innerText(), /新增\s*2/)
  await leave(true)
  await check('取消旧请求，关闭重开后晚到响应不覆盖新结果')
}

async function switchTopics() {
  const pick = async (name, id) => {
    await page.getByRole('combobox', { name: '当前主题' }).selectOption({ label: name })
    await page.waitForFunction(id => localStorage.getItem('meerkat.topic') === id, id)
    assert.equal(await modal().count(), 0)
    assert.equal(await draft().inputValue(), '10')
  }
  await pick('无来源主题', 'empty')
  await open(false)
  await button('开始试算', modal()).click()
  await see(/本主题没有关联来源/)
  await button('历史引用', modal()).click()
  await see(/本主题尚无已保存的简报/)
  await leave(true, '10')
  await check('切换主题，无来源且没有简报')
  await pick('一小时窗口', 'quiet')
  await open(false)
  await button('开始试算', modal()).click()
  await see(/此时间范围内没有本地材料/)
  await leave(true, '10')
  await pick('开发工具', 'ai')
  await check('有来源但窗口内无本地材料，返回原主题')
}

async function main() {
  try {
    seed()
    await launch(1160, 825)
    await walkthrough(false)
    await interruption()
    assert.ok(Object.keys(session.calls).every(channel => channel.startsWith('selectionReplay:')))
    await switchTopics()
    const saved = before.tables
    await close()
    await launch(720, 520)
    assert.deepEqual(before.tables, saved, '重启后业务数据有变化')
    await check('重启，草稿与上轮结果均未恢复')
    await walkthrough(true)
    await close()
    fs.writeFileSync(join(output, 'flow.json'), JSON.stringify(report, null, 2) + '\n')
    console.log('桌面回放通过，窗口会话', report.sessions.length, '业务表', report.tables.length)
  } finally {
    if (db) db.close()
    if (app) await app.close()
    fixture.dispose()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
