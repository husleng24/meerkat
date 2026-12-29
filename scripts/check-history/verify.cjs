// Use only in a disposable build with a development runtime.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const Database = require('better-sqlite3')
const { _electron } = require('playwright-core')
const { profile, developmentElectron } = require('../trial/run.cjs')
require('tsx/cjs')
const { createStore } = require('../../src/adapters/store-sqlite/store')
const { seedSources } = require('../../src/app/seed-sources')
const { parseTopicPresets, seedTopicPresets } = require('../../src/app/topic-presets')
const { seedDefaultMembership } = require('../../src/app/topics')
const { markOnboardingComplete } = require('../../src/app/onboarding')
const { PRODUCTS } = require('../../src/core/domain/product')

if (!process.argv[2]) throw Error('请指定新的截图目录')
const output = resolve(process.argv[2])
fs.mkdirSync(output)
const baseline = process.argv[3] === '--baseline'
const zone = 'Asia/Shanghai'
const time = (day, hour = 8, minute = 30) => Date.UTC(2027, 0, day, hour - 8, minute)
const primary = 'ai'
const other = 'control'
const ids = {}
let app, page, fixture, product, file
const week = '2027-01-04'
const report = { sample: '合成材料，真实桌面操作，来源、时钟和系统接口为替身', zone, schema: baseline ? 37 : 38,
  node: process.version, platform: process.platform, arch: process.arch, steps: [], sessions: [] }

// No watch, source membership, release data, brief or user decision is preloaded.
function fresh() {
  fixture = profile()
  file = join(fixture.home, 'meerkat.db')
  const store = createStore(file)
  try {
    seedSources(store, require('../../resources/sources.json'))
    seedDefaultMembership(store)
    seedTopicPresets(store, parseTopicPresets(require('../../resources/topic-presets.json')))
    store.topics.upsert({ ...store.topics.get(primary), id: other, name: '跨主题对照' })
    for (const t of store.topics.list()) {
      store.topics.upsert({ ...t, enabled: false })
      store.topics.setSources(t.id, [])
    }
    markOnboardingComplete(store, { skipped: true })
    assert.equal(store.stories.list().length, 0)
    for (const key of Object.keys(PRODUCTS)) assert.equal(store.stories.releaseHistory(key).length, 0)
  } finally { store.close() }
}

const button = (name, parent = page) => parent.getByRole('button', { name, exact: true }).first()
const card = (topic = primary) => page.locator('#story-' + ids[topic])
const panel = (name, topic = primary) => card(topic).getByRole('region', { name, exact: true })
const clipboard = () => page.evaluate(() => window.attempts)
const effects = async () => ({ ...await app.evaluate(() => global.effects), inApp: await page.evaluate(() => window.notices) })
const stories = () => page.evaluate(() => window.meerkat.stories.list())
const story = async (topic = primary) => (await stories()).find(s => s.id === ids[topic])
const history = (topic = primary) => page.evaluate(request => window.meerkat.stories.checkHistory(request),
  { id: ids[topic], zone, day: week })
const focused = target => target.evaluate(el => el === document.activeElement)

async function enter(target) {
  await target.focus()
  assert.ok(await focused(target))
  await page.keyboard.press('Enter')
}

async function resize(width, height) {
  await app.evaluate(({ BrowserWindow, screen }, size) => {
    const { x, y } = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0].setContentBounds({ x, y, ...size })
  }, { width, height })
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height])
}

async function launch(at) {
  const { home, env } = fixture
  app = await _electron.launch({
    executablePath: developmentElectron(), cwd: process.cwd(), env: { ...env, TZ: zone, CHECK_TIME: String(at) },
    args: [join(__dirname, 'desktop.cjs'), '--user-data-dir=' + home, '--use-mock-keychain', '--force-device-scale-factor=1',
      '--password-store=basic', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND']
  })
  for (const key of ['userData', 'sessionData', 'home', 'documents']) {
    assert.equal(await app.evaluate(({ app }, key) => app.getPath(key), key), home)
  }
  page = await app.firstWindow()
  report.electron = await app.evaluate(() => process.versions.electron)
  page.setDefaultTimeout(8500)
  await page.waitForFunction(() => document.visibilityState === 'visible')
  await page.clock.setFixedTime(at)
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), zone)
  await page.evaluate(() => {
    window.attempts = []
    window.notices = 0
    window.meerkat.stories.onNotice(rows => { window.notices += rows.length })
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { window.attempts.push(text) } } })
  })
  await resize(1160, 825)
  await page.locator('button[title^="跟踪"]').first().click()
  await button('跟踪产品').waitFor()
}

async function close() {
  const counters = await effects()
  assert.equal(counters.blocked, counters.updateChecks)
  assert.equal(counters.notifications, 0)
  report.sessions.push({ product, ...counters, clipboardLengths: (await clipboard()).map(t => t.length) })
  await app.close()
  app = undefined
  for (const entry of fs.readdirSync(join(fixture.home, 'logs')).filter(f => f.endsWith('.log'))) {
    assert.ok(!fs.readFileSync(join(fixture.home, 'logs', entry), 'utf8').includes('合成私密'))
  }
}

async function capture(name, target = card()) {
  await target.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.doesNotMatch(await page.locator('body').innerText(), /合成私密/)
  await page.screenshot({ path: join(output, name + '.png'), scale: 'css', animations: 'disabled' })
}

function snapshot() {
  const db = new Database(file, { readonly: true })
  try {
    const schema = db.pragma('user_version', { simple: true })
    assert.equal(schema, report.schema)
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
    assert.deepEqual(db.pragma('foreign_key_check'), [])
    const tables = ['stories', 'story_updates', 'release_scans', 'release_observations', 'topic_sources',
      'product_preferences', 'product_actions', 'deliveries']
    if (!baseline) tables.push('product_check_events')
    return Object.fromEntries(tables.map(name => [name, db.prepare('SELECT * FROM ' + name).all()]))
  } finally { db.close() }
}

async function step(name) {
  const db = snapshot()
  const counters = await effects()
  const rows = await stories()
  const views = rows.map(s => {
    const record = db.stories.find(r => r.id === s.id)
    const pending = db.story_updates.filter(r => r.story_id === s.id && r.pending).length
    assert.equal(pending, s.pendingCount)
    assert.deepEqual(s.check ?? null, JSON.parse(record.check_json))
    return { topic: s.topicId, attempted: s.check?.at, verified: s.check?.verifiedAt, outcome: s.check?.outcome,
      covered: s.check?.covered, gap: !!s.coverageWarning, pending }
  })
  const row = { product, name, views, observed: db.release_scans[0]?.observed_at, subscriptions: db.topic_sources.length,
    observations: db.release_observations.length, events: db.product_check_events?.length,
    updates: db.story_updates.length,
    actions: db.product_actions.length, preferences: db.product_preferences.length, deliveries: db.deliveries.length,
    scans: counters.scans.length, inApp: counters.inApp, notifications: counters.notifications, copies: (await clipboard()).length }
  assert.deepEqual([row.actions, row.preferences, row.deliveries], [0, 0, 0])
  assert.equal(row.notifications, 0)
  assert.doesNotMatch(JSON.stringify(rows), /合成私密/)
  report.steps.push(row)
  console.log(product, name, '检查请求', row.scans, '进展', row.updates, '提醒', row.inApp + row.notifications)
  return db
}

async function readAll(count) {
  const before = snapshot()
  const calls = await effects()
  for (let n = count; n > 0; n--) {
    await card().getByText(n + ' 条待看', { exact: true }).waitFor()
    await button('标为已看', card()).click()
    await page.waitForFunction(async ({ id, n }) =>
      (await window.meerkat.stories.list()).find(s => s.id === id).pendingCount === n - 1, { id: ids[primary], n })
  }
  await button('标为已看', card()).waitFor({ state: 'hidden' })
  const after = await step('已看 · ' + count + ' 条')
  assert.equal(after.story_updates.length, before.story_updates.length)
  assert.equal(after.story_updates.filter(u => u.pending).length, 0)
  assert.deepEqual(before.product_check_events, after.product_check_events)
  assert.deepEqual(await effects(), calls)
}

async function create(topic = primary) {
  const before = snapshot()
  await button('跟踪产品').click()
  const form = page.getByRole('region', { name: '跟踪产品' })
  await form.getByLabel('跟踪产品', { exact: true }).selectOption(product)
  await form.getByLabel('跟踪主题').selectOption(topic)
  await form.getByText('本地预览').waitFor()
  assert.deepEqual(snapshot(), before)
  assert.equal((await effects()).scans.length, 0)
  await enter(form.getByRole('button', { name: /确认变更并开启|确认开启跟踪/ }))
  await form.waitFor({ state: 'hidden' })
  const newStory = (await stories()).find(s => s.topicId === topic)
  assert.equal(newStory.productId, product)
  ids[topic] = newStory.id
  await button('重新检查主题', card(topic)).waitFor()
  assert.equal(newStory.check, undefined)
  assert.equal((await effects()).scans.length, 0)
  if (!baseline) {
    const state = panel('检查状态', topic)
    await state.getByText(/等待首次检查/).waitFor()
    assert.equal(await state.getByRole('link').getAttribute('href'), 'https://github.com/' + PRODUCTS[product].repo + '/releases')
    assert.match(await state.innerText(), topic === primary ? /AI 综合/ : /跨主题对照/)
    assert.match(await state.innerText(), /尚无完整检查/)
    assert.equal((await history(topic)).checks.length, 0)
  }
  const created = await step('开启 · ' + topic)
  assert.equal(created.topic_sources.length, before.topic_sources.length + 1)
}

function release(id, tag, at, body = '', prerelease = false) {
  const published = new Date(at).toISOString()
  return { id, tag_name: tag, name: tag, draft: false, prerelease, html_url: 'https://github.com/' + PRODUCTS[product].repo +
    '/releases/tag/' + tag, body, published_at: published, updated_at: published }
}

async function runCheck(name, at, rows, topic = primary, missing) {
  const last = await story(topic)
  const calls = (await clipboard()).length
  await app.evaluate((_, step) => global.setStep(step), { name, at, rows, repo: PRODUCTS[product].repo, missing })
  await page.clock.setFixedTime(at)
  await button('重新检查主题', card(topic)).click()
  await page.waitForFunction(async ({ id, at }) => (await window.meerkat.stories.list()).find(s => s.id === id)?.check?.at === at,
    { id: last.id, at })
  await button('重新检查主题', card(topic)).waitFor()
  if (await button('关闭进展提示').isVisible()) await button('关闭进展提示').click()
  assert.equal((await clipboard()).length, calls)
  const checked = await story(topic)
  assert.equal(checked.check.verifiedAt, !rows || missing ? last.check?.verifiedAt : at)
  assert.equal(!!checked.coverageWarning, !rows || !!missing)
  if (!baseline) {
    const state = panel('检查状态', topic)
    const data = await history(topic)
    const current = data.latest
    assert.equal(data.known, true)
    assert.equal(data.closed, false)
    assert.deepEqual(current, data.checks[0])
    assert.equal(current.at, at)
    assert.equal(current.complete, !checked.coverageWarning)
    assert.equal(current.verifiedAt, checked.check.verifiedAt)
    assert.equal(current.since, last.check?.verifiedAt ?? last.createdAt)
    assert.equal(current.gap || '', checked.coverageWarning || '')
    const releases = current.releases.map(r => r.tag).sort()
    assert.deepEqual(releases, (rows ?? []).map(r => r.tag_name).sort())
    assert.doesNotMatch(JSON.stringify(data), /合成私密/)
    await state.getByText(current.complete ? '检查完整' : '检查有缺口', { exact: true }).waitFor()
    const content = await state.innerText()
    assert.ok(content.includes(current.reason))
    assert.ok(content.includes(current.verifiedAt ? '最近完整检查' : '尚无完整检查'))
    if (current.gap) assert.ok(content.includes(current.gap))
    for (const tag of releases) assert.ok(content.includes('核对 ' + tag))
    assert.equal(await state.getByRole('link', { name: /官方原文/ }).count(), releases.length)
    const events = snapshot().product_check_events.filter(e => e.story_id === ids[topic] && e.snapshot)
    assert.equal(events.length, data.checks.length)
    assert.equal(events.at(-1).at, current.at)
    assert.equal(events.at(-1).batch_id, current.batchId)
    assert.equal(events.at(-1).delivery ?? undefined, current.delivery)
    assert.doesNotMatch(JSON.stringify(events), /合成私密|离线同步|合成记录|合成发布/)
    assert.equal(data.reminders, (await effects()).inApp)
    assert.equal(current.delivery, current.reminded ? 'inApp' : undefined)
  }
  await step(name)
  return checked
}

// Navigate from the displayed result. Direct API reads above only cross-check the UI.
async function inspect(target, row) {
  await enter(button('核对 ' + row.tag_name, target))
  const region = panel('公开依据')
  const input = region.getByRole('searchbox', { name: '查找版本或原文' })
  await input.waitFor()
  assert.ok(await focused(input))
  assert.equal(await input.inputValue(), row.tag_name)
  const link = region.getByRole('link')
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), row.html_url)
  return { region, input, link }
}

async function copyFromResult(row) {
  const db = snapshot()
  const calls = await effects()
  const { region, input, link } = await inspect(panel('检查状态'), row)
  await enter(link)
  const url = await app.evaluate(() => Promise.race([
    global.linkOpened.promise, new Promise(r => setTimeout(r, 2500))
  ]))
  assert.equal(url, row.html_url)
  const long = !!row.body
  if (long) {
    await input.fill('离线同步')
    await region.locator('mark').waitFor()
    assert.ok(await region.locator('mark').evaluate(hit => {
      const line = parseFloat(getComputedStyle(hit).lineHeight)
      const box = hit.parentElement.getBoundingClientRect()
      const rect = hit.getBoundingClientRect()
      return hit.textContent === '离线同步' && rect.top >= box.top + line && rect.bottom <= box.bottom - line
    }))
  } else {
    assert.match(await region.innerText(), /没有功能正文/)
    assert.doesNotMatch(await region.innerText(), /0\.180\.0/)
  }
  await input.focus()
  const choice = region.getByRole('checkbox', { name: '选择 ' + row.tag_name, exact: true })
  for (let i = 0; i < 8 && !(await focused(choice)); i++) await page.keyboard.press('Tab')
  assert.ok(await focused(choice))
  await page.keyboard.press('Space')
  const preview = region.getByLabel('选中依据预览')
  await preview.waitFor()
  const expected = await preview.inputValue()
  assert.ok(expected.includes(url))
  assert.match(expected, long ? /节选[\s\S]*仅限测试环境。\n离线同步尚未开放。\n请勿用于生产。/ : /没有功能正文/)
  assert.doesNotMatch(expected, /合成私密/)
  await enter(button('复制选中依据', region))
  await region.getByText('已复制选中依据').waitFor()
  assert.ok(await focused(button('复制选中依据', region)))
  assert.deepEqual(await clipboard(), [expected])
  await capture(long ? 'long' : 'no-body', region)
  await resize(720, 520)
  await capture(long ? 'long-narrow' : 'no-body-narrow', region)
  assert.ok(await focused(button('复制选中依据', region)))
  await page.keyboard.press('Escape')
  assert.ok(await focused(button('查找与复制依据', card())))
  await resize(1160, 825)
  assert.deepEqual(await effects(), { ...calls, links: [url] })
  assert.deepEqual(await step('回查、打开官方原文并复制'), db)
}

async function previous(topic = primary) {
  await enter(button('检查历史', card(topic)))
  const region = panel('检查历史', topic)
  await region.getByText(/本周尚未结束/).waitFor()
  assert.ok(await focused(region))
  await enter(button('上一周', region))
  await region.getByText('2027-01-04 至 2027-01-10 · 已结束').waitFor()
  assert.ok(await focused(button('上一周', region)))
  assert.ok((await region.innerText()).includes(zone))
  return region
}

async function reviewWeek(earlier, original) {
  const db = snapshot()
  const calls = await effects()
  const region = await previous()
  await region.getByText('8 次检查 · 4 次提醒').waitFor()
  const data = await history()
  assert.deepEqual(data.checks, earlier.checks)
  assert.equal(data.closed, true)
  assert.deepEqual(data.days.map(d => d.count), [2, 1, 1, 1, 1, 1, 1])
  assert.deepEqual(data.checks.filter(c => !c.complete).map(c => c.at), [time(8), time(5), time(4, 10)])
  assert.equal(data.reminders, 4)
  assert.equal(data.checks.filter(c => c.pending).length, 0)
  const combined = data.checks[0]
  assert.deepEqual([combined.progress, combined.corrections, combined.reminded], [1, 1, true])
  const entries = region.locator('details')
  assert.equal(await entries.count(), data.checks.length)
  await enter(entries.first().locator('summary'))
  assert.match(await entries.first().innerText(), /进展 1 条 · 更正 1 条 · 已产生提醒 · 当前已看/)
  await capture('history', region)
  await enter(entries.first().locator('summary'))
  const failed = entries.nth(data.checks.findIndex(c => c.at === time(5)))
  await enter(failed.locator('summary'))
  assert.match(await failed.innerText(), /503/)
  await resize(720, 520)
  await capture('history-narrow', region)
  await enter(failed.locator('summary'))
  await resize(1160, 825)
  const prior = entries.nth(data.checks.findIndex(c => c.at === time(6)))
  await enter(prior.locator('summary'))
  assert.match(await prior.innerText(), /合成发布 · 仅限测试环境。/)
  assert.match(await prior.innerText(), /已撤回/)
  await capture('then', region)
  const { region: evidence, link } = await inspect(prior, original)
  assert.match(await link.innerText(), /更正出处/)
  assert.equal(await evidence.getByRole('checkbox').count(), 0)
  assert.equal(await button('复制选中依据', evidence).count(), 0)
  await capture('withdrawn', evidence)
  await page.keyboard.press('Escape')
  assert.ok(await focused(button('查找与复制依据', card())))
  await button('回到本周', region).focus()
  await page.keyboard.press('Escape')
  assert.ok(await focused(button('检查历史', card())))
  await button('收起复核', card()).click()
  const control = await previous(other)
  assert.equal(await control.getByText('未检查', { exact: true }).count(), 6)
  await control.getByText('1 次检查 · 0 次提醒').waitFor()
  await enter(control.locator('summary'))
  await capture('control', card(other))
  assert.deepEqual(await effects(), calls)
  assert.deepEqual(await clipboard(), [])
  assert.deepEqual(await step('跨周复查两个主题和已撤回原文'), db)
  report.previousWeek = data.checks.map(({ at, verifiedAt, gap, reason, progress, corrections, reminded, delivery, pending, releases }) =>
    ({ at, verifiedAt, gap, reason, progress, corrections, reminded, delivery, pending, tags: releases.map(r => r.tag) }))
}

function prepareAudit() {
  const plan = {
    sample: '合成', scope: 'desktop', seed: 'desktop1', zone, replayAt: new Date(time(11)).toISOString(),
    weeks: [{ day: week, period: '前期' }], items: [{ code: '01', id: ids[primary] }, { code: '02', id: ids[other] }]
  }
  fs.writeFileSync(join(fixture.home, 'plan.json'), JSON.stringify(plan), { flag: 'wx', mode: 0o600 })
}

// Freeze a SQLite backup of the exact desktop session through the host's CLI.
async function audit() {
  const before = snapshot()
  const db = new Database(file, { readonly: true })
  try { await db.backup(join(fixture.home, 'isolated.db')) } finally { db.close() }
  const output = execFileSync(process.execPath, ['scripts/trial/audit.cjs', 'draw', fixture.home, week], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(output), { 候选: 1, 历史不明: 0, 状态: '待核实' })
  const read = name => JSON.parse(fs.readFileSync(join(fixture.home, week, name + '.json'), 'utf8'))
  const { candidates, reminded, inactive, unknown, selected, population, rows } = read('draw')
  const { independent, manual, result } = read('review')
  assert.deepEqual([candidates, reminded, inactive, unknown], [['02'], ['01'], [], []])
  assert.deepEqual([selected, population], ['02', 1])
  assert.deepEqual([independent, manual, result], [null, null, null])
  assert.deepEqual([rows[0].checks, rows[0].gaps, rows[0].reminders], [8, 3, 4])
  assert.deepEqual(snapshot(), before)
  report.draw = { candidates, reminded, inactive, unknown, selected, population, rows, independent, manual, result }
}

async function claude() {
  await create()
  await capture('opened')
  await create(other)
  if (!baseline) prepareAudit()
  const text = '合成记录 · 仅用于桌面验收，其他例行检查已完成。\n'.repeat(36) +
    '仅限测试环境。\n离线同步尚未开放。\n请勿用于生产。\n' + '合成记录 · 更多限制请回查原文。\n'.repeat(20)
  const old = release(347, 'v2.1.347', time(3), text)
  await runCheck('另一主题已检查', time(4, 9), [old], other)
  assert.equal((await story()).check, undefined)
  if (!baseline) {
    assert.equal((await history()).checks.length, 0)
    await panel('检查状态').getByText(/等待首次检查/).waitFor()
  }
  await button('收起复核', card(other)).click()
  await capture('shared', page.locator('li[id^="story-"]').first())
  await runCheck('首次 503', time(4, 10), null)
  await capture('failure-first')
  await runCheck('恢复 · 开启前旧版', time(4, 11), [old])
  if (!baseline) {
    assert.match(await panel('检查状态').innerText(), /仅见开启前/)
    await capture('first')
    await copyFromResult(old)
  }
  await runCheck('再次 503', time(5), null)
  await capture('gap')
  const latest = [351, 350, 349].map((id, i) => release(id, 'v2.1.' + id, time(6, 7 - i), '合成发布 · 仅限测试环境。'))
  const recovery = await runCheck('恢复 · 三个正式版', time(6), [...latest, old])
  assert.equal(recovery.pendingCount, 1)
  assert.equal(recovery.pending[0].evidence.release.tag, 'v2.1.351')
  await capture('recovered')
  await readAll(1)
  const patch = release(99, 'v2.0.99', time(7, 7))
  const later = await runCheck('低版本晚发补丁', time(7), [patch, ...latest, old])
  assert.equal(later.pending[0].evidence.release.tag, 'v2.0.99')
  if (!baseline) await capture('patch')
  await readAll(1)
  const added = release(352, 'v2.1.352', time(8, 7))
  const partial = await runCheck('新正式版与历史回查 503', time(8), [added, patch, ...latest.slice(0, 2), old], primary, 349)
  assert.equal(partial.pending[0].evidence.release.tag, 'v2.1.352')
  assert.equal(partial.check.verifiedAt, time(7))
  await capture('partial')
  await readAll(1)
  const complete = await runCheck('历史恢复', time(9), [added, patch, ...latest, old])
  assert.equal(complete.pendingCount, 0)
  assert.equal((await effects()).inApp, 3)
  const freshVersion = release(353, 'v2.1.353', time(10, 23))
  const withdrawn = { ...latest[0], updated_at: new Date(time(10, 11)).toISOString(), body: 'This release has been withdrawn.' }
  const batch = await runCheck('同批撤回与新增', time(10, 23, 50), [freshVersion, added, patch, withdrawn, ...latest.slice(1), old])
  assert.equal(batch.pendingCount, 2)
  assert.equal((await effects()).inApp, 4)
  await capture('combined')
  const current = panel('检查历史')
  if (!baseline) {
    await enter(button('检查历史', card()))
    await current.getByText(/本周尚未结束/).waitFor()
    await enter(current.locator('summary').first())
    await current.getByText(/已产生提醒 · 当前 2 条待看/).waitFor()
  }
  await readAll(2)
  if (!baseline) {
    await current.getByText(/已产生提醒 · 当前已看/).first().waitFor()
    await current.getByText('8 次检查 · 4 次提醒').waitFor()
    await capture('read', current)
  }
  const before = snapshot()
  assert.equal(before.story_updates.length, 5)
  const earlier = !baseline && await history()
  await close()
  await launch(time(11))
  await button('重新检查主题', card()).waitFor()
  assert.deepEqual(await step('下周重启'), before)
  if (baseline) {
    assert.equal(await button('检查历史', card()).count(), 0)
    assert.doesNotMatch(await card().innerText(), /503|1\/5 /)
  }
  await capture('restart')
  if (!baseline) await reviewWeek(earlier, latest[0])
}

async function codex() {
  await create()
  await capture('codex-opened')
  await runCheck('合法空列表', time(4, 9), [])
  if (!baseline) assert.match(await panel('检查状态').innerText(), /未发现发布记录/)
  await capture('empty')
  const alphas = [release(178, 'rust-v0.180.0-alpha.3', time(5, 7), '', true),
    release(177, 'rust-v0.179.0-alpha.5.2', time(5, 6), '', true)]
  const alpha = await runCheck('只有预发布', time(5), alphas)
  assert.equal(alpha.pendingCount, 0)
  if (!baseline) assert.match(await panel('检查状态').innerText(), /仅见预发布/)
  await capture('alphas')
  const stable = release(179, 'rust-v0.179.0', time(6, 7))
  const checked = await runCheck('无正文正式版', time(6), [stable, ...alphas])
  assert.equal(checked.pendingCount, 1)
  await capture('codex')
  if (!baseline) await copyFromResult(stable)
  const list = [stable, ...alphas]
  const partial = await runCheck('第二页 503', time(7), list, primary, 'page')
  assert.equal(partial.check.verifiedAt, time(6))
  assert.equal(partial.pendingCount, 1)
  if (!baseline) assert.match(partial.coverageWarning, /发布列表.*503/)
  await capture('missing-page')
  const pre = release(181, 'rust-v0.179.1', time(8, 7), '', true)
  await runCheck('恢复 · 新预发布', time(8), [pre, ...list])
  const promoted = { ...pre, prerelease: false, updated_at: new Date(time(9, 6)).toISOString() }
  const tied = await runCheck('转正先后待核', time(9), [
    release(182, 'rust-v0.179.2', time(9, 7)), promoted, ...list
  ], primary, 'order')
  assert.equal(tied.check.covered, 1)
  assert.equal(tied.pendingCount, 1)
  assert.match(tied.coverageWarning, /发布时间待核/)
  await capture('order')
  await page.locator('button[title^="设置"]').first().click()
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor()
  const settings = page.getByRole('navigation', { name: '设置分类' })
  // Archived builds show the membership list on a single settings page.
  if (await settings.count()) {
    const category = settings.getByRole('combobox', { name: '设置分类' })
    if (await category.isVisible()) await category.selectOption({ label: '本主题订阅' })
    else await settings.getByRole('button', { name: '本主题订阅', exact: true }).click()
  }
  const membership = page.getByRole('checkbox', { name: 'Codex CLI 官方发布' })
  assert.equal(await membership.isChecked(), true)
  await membership.click()
  await page.getByText('已更新：本主题 0 个事实源').waitFor()
  assert.equal(await membership.isChecked(), false)
  await page.locator('button[title^="跟踪"]').first().click()
  const before = await effects()
  const removed = await runCheck('从主题移除官方源', time(10), null)
  assert.equal(removed.check.verifiedAt, time(8))
  assert.equal(removed.pendingCount, 1)
  if (!baseline) assert.match(removed.coverageWarning, /移出主题/)
  assert.deepEqual(await effects(), before)
  await capture('removed')
}

async function run() {
  for (const [key, test] of [['claude-code', claude], ['codex-cli', codex]]) {
    product = key
    fresh()
    await launch(time(4))
    await test()
    await close()
    if (!baseline && key === 'claude-code') await audit()
    fixture.dispose()
  }
  if (!baseline) assert.equal(report.previousWeek.filter(c => c.delivery === 'inApp').length, 4)
  fs.writeFileSync(join(output, 'flow.json'), JSON.stringify(report, null, 2) + '\n')
}

run().catch(error => {
  // Never dump raw IPC payloads, database rows or browser state on a privacy assertion failure.
  const line = error.stack?.match(/verify\.cjs:\d+:\d+/)?.[0]
  console.error('桌面验收失败，最近通过的步骤', report.steps.at(-1)?.name ?? '启动前', line ?? '请检查隔离构建')
  process.exitCode = 1
}).finally(async () => {
  try { if (app) await app.close() } finally { fixture?.dispose() }
})
