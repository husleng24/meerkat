// Optional host-side acceptance. Playwright is installed outside the application.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { existsSync } = require('node:fs')
const { once } = require('node:events')
const { join } = require('node:path')
const { _electron } = require('playwright-core')
const { prepare } = require('./run.cjs')
require('tsx/cjs')
const { taskCard } = require('./cards.ts')

const conditions = {
  甲: { version: '2.1.348', condition: 'mcp-events' },
  乙: { version: '0.178.0', condition: 'custom', requirement: '首个 0.179.0 正式版' },
  丙: { version: '2.1.347', condition: 'mcp-skills', environment: '非交互模式' }
}

async function snapshot(win) {
  return win.evaluate(async () => {
    const api = window.meerkat.stories
    const [story] = await api.list()
    return api.recheck({ id: story.id })
  })
}

async function configure(win, key) {
  const preference = conditions[key]
  const fresh = await snapshot(win)
  assert.equal(fresh.preference.version, '')
  assert.equal(fresh.preference.condition, 'versions')
  assert.ok(!fresh.lastAction)
  await win.getByRole('button', { name: '复核与记录' }).click()
  await win.getByText('设置个人条件', { exact: false }).click()
  await win.getByLabel('在用版本', { exact: true }).fill(preference.version)
  await win.getByLabel('关注功能').selectOption(preference.condition)
  if (preference.requirement) await win.getByLabel('重测条件', { exact: true }).fill(preference.requirement)
  if (preference.environment) await win.getByLabel('部署环境', { exact: true }).fill(preference.environment)
  await win.getByRole('button', { name: '保存条件' }).click()
  await win.getByText('条件已保存').waitFor()
  await win.getByText('相对在用版本 ' + preference.version).first().waitFor()
  const saved = await snapshot(win)
  for (const [name, value] of Object.entries(preference)) assert.equal(saved.preference[name], value)
  if (key !== '乙') assert.notEqual(saved.assessment.state, 'met')
  if (key === '甲') {
    const beta = saved.choices.find(row => row.tag === 'v2.1.349')
    await win.getByLabel('处置依据').selectOption(beta.releaseId)
  }
  await win.getByLabel('我的判断', { exact: true }).fill('离线重置检查')
  await win.getByRole('button', { name: key === '乙' ? '安排重测' : '继续等', exact: true }).click()
  await win.getByText('已记录到周回顾').waitFor()
  const { lastAction } = await snapshot(win)
  assert.equal(lastAction.note, '离线重置检查')
  if (key === '甲') {
    assert.equal(lastAction.basis.manual, true)
    assert.ok(lastAction.basis.quote.includes('opt-in beta'))
  }
}

async function verify(mode, key, interrupt = false) {
  const card = taskCard(key)
  if (mode === 'A') {
    const raw = execFileSync(process.execPath, [join(__dirname, 'run.cjs'), mode, key], { encoding: 'utf8' })
    assert.ok(raw.includes(card.title) && raw.includes(card.prompt))
    assert.equal(raw.match(/^## /gm)?.length, 3)
    for (const record of card.records) assert.ok(raw.includes(record.url) && raw.includes(record.summary))
    console.log(mode, key, '三张材料可交付')
    return
  }
  const { options, home, dispose } = await prepare(mode, key)
  let app
  try {
    app = await _electron.launch(options)
    for (const key of ['home', 'userData', 'appData', 'sessionData', 'temp']) {
      assert.equal(await app.evaluate(({ app }, key) => app.getPath(key), key), home)
    }
    const win = await app.firstWindow()
    const external = []
    win.on('request', request => { if (!request.url().startsWith('file:')) external.push(request.resourceType()) })
    win.setDefaultTimeout(8_000)
    await win.getByRole('button', { name: '标为已看' }).waitFor()
    assert.ok((await win.locator('h1').innerText()).includes(card.title))
    const [story] = await win.evaluate(() => window.meerkat.stories.list())
    assert.equal(story.pendingCount, 1)
    assert.equal(story.check.verifiedAt, card.cutoff)
    const batch = story.pending[0].evidence.releaseBatch
    const expected = card.records.filter(r => r.phase === 'stable' && r.publishedAt > card.previous)
    assert.deepEqual(batch.map(r => r.tag).sort(), expected.map(r => r.tag).sort())
    await win.getByText('发布历史', { exact: true }).click()
    const history = win.getByRole('region', { name: '发布历史' })
    for (const r of card.records) {
      await history.getByText(r.tag, { exact: true }).waitFor()
      await history.locator('a[href="' + r.url + '"]').click()
      const original = await win.getByRole('dialog').innerText()
      assert.ok(original.includes(r.url) && original.includes(r.summary))
      assert.ok(original.includes(r.phase === 'stable' ? '正式版' : '预发布'))
      await win.getByRole('button', { name: '收起材料' }).click()
    }
    if (key === '甲') {
      await win.getByText('展开同批其他版本').click()
      await win.getByText(/opt-in beta/).first().waitFor()
    }
    const refresh = await win.evaluate(() => window.meerkat.runNow('ai'))
    assert.equal(refresh.ok, false)
    if (mode === 'B') {
      assert.equal(await win.getByRole('region', { name: '产品复核' }).count(), 0)
    } else await configure(win, key)
    assert.equal(app.windows().length, 1)
    if (process.argv[2]) {
      await win.screenshot({ path: join(process.argv[2], mode + key + '.png'), fullPage: true, scale: 'css' })
    }
    await win.getByRole('button', { name: '标为已看' }).click()
    await win.getByRole('button', { name: '标为已看' }).waitFor({ state: 'detached' })
    assert.equal(await win.evaluate(async () => (await window.meerkat.stories.list())[0].pendingCount), 0)
    assert.deepEqual(external, [])
    if (interrupt) {
      const child = app.process()
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
      app = undefined
    }
  } finally {
    try { await app?.close() } finally { dispose() }
    dispose()
    assert.equal(existsSync(home), false)
  }
  console.log(mode, key, interrupt ? '已模拟中断并重置' : '窗口操作和重复重置通过')
}

async function matrix() {
  for (const mode of ['A', 'B', 'C']) {
    for (const key of Object.keys(conditions)) await verify(mode, key)
  }
  await verify('C', '丙', true)
  await verify('C', '丙')
}

matrix().catch(error => {
  console.error(error)
  process.exitCode = 1
})
