// Optional host-side acceptance. Playwright is installed outside the application.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { DatabaseSync } = require('node:sqlite')
const { once } = require('node:events')
const { join } = require('node:path')
const { _electron } = require('playwright-core')
const { prepare } = require('./run.cjs')
require('tsx/cjs')
const { handout, taskCard } = require('./cards.ts')

const conditions = {
  甲: { version: '2.1.348', condition: 'mcp-events' },
  乙: { version: '0.178.0', condition: 'custom', requirement: '首个 0.179.0 正式版' },
  丙: { version: '2.1.347', condition: 'mcp-skills', environment: '非交互模式' }
}

const output = process.argv[2]
if (output) mkdirSync(output, { recursive: true })
const report = { sample: '合成演练，复制只写本题附件', runs: [] }

function snapshotRows(home) {
  const db = new DatabaseSync(join(home, 'trial/trial.db'), { readOnly: true })
  try {
    return Object.fromEntries(['product_preferences', 'product_actions', 'story_updates', 'deliveries'].map(table =>
      [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()]))
  } finally { db.close() }
}

async function timedAccess(win, mode, id) {
  const body = await win.locator('main').innerText()
  assert.doesNotMatch(body, /复核与记录|我的判断|处置依据|复制公开说明|评分|参考处置/)
  if (mode === 'B') {
    assert.doesNotMatch(body, /个人条件|规则核对/)
    await assert.rejects(win.evaluate(id => window.meerkat.stories.recheck({ id }), id), /No handler registered/)
    await assert.rejects(win.evaluate(id => window.meerkat.stories.reviewProduct({ id, token: '0'.repeat(64),
      preference: { version: '', environment: '', condition: 'versions', requirement: '' } }), id), /No handler registered/)
  } else {
    await win.getByRole('region', { name: '个人条件' }).waitFor()
    const { token } = await snapshot(win)
    const result = await win.evaluate(command => window.meerkat.stories.reviewProduct(command),
      { id, token, disposition: 'wait', note: '合成拒写' })
    assert.deepEqual(result, { ok: false, error: '作答期间只能设置条件' })
  }
  assert.ok(await win.evaluate(() => {
    const events = ['copy', 'cut', 'paste', 'drop', 'dragstart', 'contextmenu']
    const target = document.querySelector('[aria-label="本题作答"]')
    return Object.hasOwn(navigator, 'clipboard') && !navigator.clipboard.readText &&
      events.every(name => !target.dispatchEvent(new Event(name, { bubbles: true, cancelable: true })))
  }))
}

async function publicTask(win, key, capture) {
  const steps = []
  const writes = []
  const board = win.getByLabel('本题已复制的依据')
  const answer = win.getByLabel('本题作答')
  assert.equal(await board.inputValue(), '')
  assert.equal(await answer.inputValue(), '')
  await answer.fill('合成作答 · 仅留在本题')
  await win.getByRole('button', { name: '查找与复制依据' }).click()
  steps.push('查找与复制依据')
  const area = win.getByRole('region', { name: '公开依据' })
  const query = area.getByRole('searchbox', { name: '查找版本或原文' })
  const preview = area.getByLabel('选中依据预览')
  const copy = area.getByRole('button', { name: '复制选中依据' })
  assert.equal(await query.inputValue(), '')
  assert.equal(await preview.count(), 0)
  assert.equal(await area.locator(':checked').count(), 0)
  async function pick(term, tag) {
    await query.fill(term)
    await area.getByRole('checkbox', { name: '选择 ' + tag, exact: true }).check()
    await win.waitForFunction(tag => document.querySelector('[aria-label="选中依据预览"]')?.value.includes(tag), tag)
    steps.push('搜索 ' + term, '选择 ' + tag)
  }

  await win.evaluate(() => {
    const write = navigator.clipboard.writeText
    window.copies = []
    navigator.clipboard.writeText = async text => {
      window.copies.push(text)
      if (window.rejectNext) {
        window.rejectNext = false
        throw Error('合成拒绝')
      }
      await write(text)
    }
  })
  async function attach(text) {
    await copy.click()
    await area.getByText('已复制选中依据').waitFor()
    assert.equal(await board.inputValue(), text)
    writes.push(text)
    assert.deepEqual(await win.evaluate(() => window.copies), writes)
  }

  if (key === '甲') await pick('events', 'v2.1.349')
  if (key === '乙') await pick('0.179.0', 'rust-v0.179.0')
  let paired
  if (key === '丙') {
    await pick('部分云环境', 'v2.1.347')
    await pick('generally', 'v2.1.353')
    paired = await preview.inputValue()
    assert.match(paired, /v2\.1\.347[\s\S]*概述[\s\S]*v2\.1\.353[\s\S]*原文/)
    assert.doesNotMatch(paired, /352|非交互模式/)
    await attach(paired)
    steps.push('复制对照依据')
    if (capture) await area.screenshot({ path: join(output, capture + '-对照.png'), scale: 'css' })
    await area.getByRole('button', { name: '移除 v2.1.347' }).click()
    await win.waitForFunction(() => {
      const text = document.querySelector('[aria-label="选中依据预览"]')?.value
      return text && !text.includes('v2.1.347')
    })
    steps.push('移除 v2.1.347')
  }
  const text = await preview.inputValue()
  assert.doesNotMatch(text, /合成作答|非交互模式|首个 0\.179|合成拒写/)
  assert.ok(text.includes('适用范围'))
  assert.equal(text.match(/https:\/\//g)?.length, 1)
  if (key === '甲') {
    assert.match(text, /v2\.1\.349[\s\S]*opt-in beta on Pro, Max and Ultra/)
    assert.doesNotMatch(text, /350|351|技能/)
  } else if (key === '乙') {
    assert.match(text, /rust-v0\.179\.0[\s\S]*正式版[\s\S]*没有功能正文/)
    assert.doesNotMatch(text, /alpha|0\.180|已兼容/)
  } else {
    assert.match(text, /v2\.1\.353[\s\S]*generally available/)
    assert.doesNotMatch(text, /347|352|概述/)
  }
  await attach(text)
  steps.push('复制选中依据')
  await win.getByRole('button', { name: '移除附件' }).click()
  assert.equal(await board.inputValue(), '')
  await win.evaluate(() => { window.rejectNext = true })
  await copy.click()
  writes.push(text)
  await area.getByText('复制失败，请重试').waitFor()
  assert.equal(await board.inputValue(), '')
  assert.equal(await preview.inputValue(), text)
  await attach(text)
  assert.equal(await answer.inputValue(), '合成作答 · 仅留在本题')
  return { steps, paired, text, failedWrites: 1, localWrites: writes.length - 1 }
}

async function snapshot(win) {
  return win.evaluate(async () => {
    const api = window.meerkat.stories
    const [story] = await api.list()
    return api.recheck({ id: story.id })
  })
}

async function configure(win, key, verifyReview) {
  const preference = conditions[key]
  const fresh = await snapshot(win)
  assert.equal(fresh.preference.version, '')
  assert.equal(fresh.preference.condition, 'versions')
  assert.ok(!fresh.lastAction)
  if (verifyReview) await win.getByRole('button', { name: '复核与记录' }).click()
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
  assert.equal(saved.assessment.state, key === '乙' ? 'manual' : 'unknown')
  if (!verifyReview) {
    await win.getByText(saved.assessment.reason, { exact: false }).first().waitFor()
    return saved.assessment.state
  }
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

async function verify(mode, key, phase = '计时流程') {
  const card = taskCard(key)
  const interrupt = phase.includes('中断')
  const verifyReview = phase.startsWith('独立处置')
  const record = { mode, task: key, phase, cutoff: card.cutoff, tags: card.records.map(r => r.tag) }
  report.runs.push(record)
  if (mode === 'A') {
    record.phase = '原工具材料'
    const raw = execFileSync(process.execPath, [join(__dirname, 'run.cjs'), mode, key], { encoding: 'utf8' })
    assert.equal(raw, handout(card) + '\n')
    assert.ok(raw.includes(card.title) && raw.includes(card.prompt) && raw.includes(card.instruction))
    assert.doesNotMatch(raw, /参考处置|评分|主持人/)
    assert.equal(raw.match(/^## /gm)?.length, 3)
    const time = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
    })
    for (const r of card.records) {
      assert.ok(raw.includes('## ' + r.tag + '\n'))
      assert.ok(raw.includes(r.url) && raw.includes(r.summary || '本题仅提供发布记录'))
      assert.ok(raw.includes(time.format(r.publishedAt) + ' · ' + (r.phase === 'stable' ? '正式版' : '预发布')))
    }
    console.log(mode, key, '三张材料可交付')
    return
  }
  const { options, home, dispose } = await prepare(mode, key)
  if (verifyReview) options.env.TRIAL_VERIFY_REVIEW = '1'
  let app
  try {
    app = await _electron.launch(options)
    for (const key of ['home', 'userData', 'appData', 'sessionData', 'temp']) {
      assert.equal(await app.evaluate(({ app }, key) => app.getPath(key), key), home)
    }
    const win = await app.firstWindow()
    assert.ok(await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      return [{ control: true, code: 'KeyV' }, { meta: true, code: 'KeyC' }, { meta: true, code: 'KeyX' },
        { control: true, code: 'Insert' }, { shift: true, code: 'Insert' }, { shift: true, code: 'Delete' }]
        .every(input => {
          let blocked = false
          contents.emit('before-input-event', { preventDefault: () => { blocked = true } }, input)
          return blocked
        })
    }))
    const external = []
    win.on('request', request => { if (!request.url().startsWith('file:')) external.push(request.resourceType()) })
    win.setDefaultTimeout(8_000)
    await win.getByRole('button', { name: '标为已看' }).waitFor()
    assert.ok((await win.locator('h1').innerText()).includes(card.title))
    const shown = await win.locator('main').innerText()
    assert.ok(shown.includes(card.prompt) && shown.includes(card.instruction))
    assert.deepEqual(await win.evaluate(() => JSON.parse(decodeURIComponent(location.hash.slice(1))).card), card)
    const state = snapshotRows(home)
    assert.equal(state.product_preferences.length, 0)
    assert.equal(state.product_actions.length, 0)
    assert.equal(state.deliveries.length, 0)
    assert.equal(state.story_updates.length, 1)
    assert.equal(state.story_updates[0].pending, 1)
    const [story] = await win.evaluate(() => window.meerkat.stories.list())
    assert.equal(story.pendingCount, 1)
    assert.equal(story.createdAt, card.previous)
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
      assert.ok(original.includes(r.url) && original.includes(r.summary || '本题仅提供发布记录'))
      assert.ok(original.includes(r.phase === 'stable' ? '正式版' : '预发布'))
      await win.getByRole('button', { name: '收起材料' }).click()
    }
    if (key === '甲') {
      await win.getByText('展开同批其他版本').click()
      await win.getByText(/opt-in beta/).first().waitFor()
    }
    const refresh = await win.evaluate(() => window.meerkat.runNow('ai'))
    assert.equal(refresh.ok, false)
    if (!verifyReview) {
      assert.equal(await win.getByRole('region', { name: '产品复核' }).count(), 0)
      await timedAccess(win, mode, story.id)
      assert.deepEqual(snapshotRows(home), state)
    }
    if (mode === 'C') record.condition = await configure(win, key, verifyReview)
    if (!verifyReview) {
      const before = snapshotRows(home)
      assert.equal(before.product_preferences.length, mode === 'C' ? 1 : 0)
      assert.equal(before.product_actions.length, 0)
      const capture = output && phase === '计时流程' ? mode + key : undefined
      record.copy = await publicTask(win, key, capture)
      assert.deepEqual(snapshotRows(home), before)
      record.afterCopy = { preferences: before.product_preferences.length, decisions: before.product_actions.length,
        pending: before.story_updates.filter(r => r.pending).length, deliveries: before.deliveries.length }
      if (mode === 'C') assert.deepEqual(record.copy, report.runs.find(r => r.mode === 'B' && r.task === key).copy)
      if (capture) {
        await win.getByText('发布历史', { exact: true }).click()
        await win.screenshot({ path: join(output, mode + key + '.png'), fullPage: true, scale: 'css' })
      }
    }
    assert.equal(app.windows().length, 1)
    await win.getByRole('button', { name: '标为已看' }).click()
    await win.getByRole('button', { name: '标为已看' }).waitFor({ state: 'detached' })
    assert.equal(await win.evaluate(async () => (await window.meerkat.stories.list())[0].pendingCount), 0)
    assert.deepEqual(external, [])
    record.externalRequests = external.length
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
    record.reset = true
  }
  console.log(mode, key, phase, '窗口操作和重复重置通过')
}

async function matrix() {
  for (const mode of ['A', 'B', 'C']) {
    for (const key of Object.keys(conditions)) await verify(mode, key)
  }
  await verify('C', '丙', '计时中断')
  await verify('C', '丙', '计时重开')
  for (const key of Object.keys(conditions)) await verify('C', key, '独立处置')
  await verify('C', '丙', '独立处置中断')
  await verify('C', '丙', '独立处置重开')
  if (output) writeFileSync(join(output, 'matrix.json'), JSON.stringify(report, null, 2) + '\n')
}

matrix().catch(error => {
  console.error(error)
  process.exitCode = 1
})
