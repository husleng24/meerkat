// Run against the clean c6cc192 archive, with third-party tools on NODE_PATH.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { _electron } = require('playwright-core')
const { prepare } = require(join(process.cwd(), 'scripts/trial/run.cjs'))
const { writeFileSync } = require('node:fs')

async function check(mode, task) {
  const { options, dispose } = await prepare(mode, task)
  let app
  try {
    app = await _electron.launch(options)
    const win = await app.firstWindow()
    win.setDefaultTimeout(8000)
    await win.getByRole('button', { name: '标为已看' }).waitFor()
    const search = await win.getByRole('searchbox').count()
    assert.equal(search, 0)
    const entry = win.getByRole('button', { name: '复核与记录' })
    if (mode === 'B') {
      assert.equal(await entry.count(), 0)
      assert.equal(await win.getByText('复制公开说明').count(), 0)
      await win.getByText('发布历史', { exact: true }).click()
      await win.getByRole('region', { name: '发布历史' }).getByRole('link').first().waitFor()
      return { mode, task, search, blocker: '展开发布历史后只有原文链接，缺少公开预览和单独选取入口' }
    }
    await entry.click()
    const selector = win.getByLabel('处置依据')
    const choices = await selector.locator('option').allTextContents()
    if (task === '乙') assert.equal(choices.length, 1)
    else await selector.selectOption({ index: choices.findIndex(t => t.includes(task === '甲' ? 'v2.1.349' : 'v2.1.347')) })
    await win.getByText('复制公开说明').click()
    const preview = await win.getByLabel('复制预览').inputValue()
    if (task === '甲') assert.match(preview, /2\.1\.350/)
    if (task === '乙') assert.doesNotMatch(preview, /未提供|无正文/)
    if (task === '丙') assert.doesNotMatch(preview, /2\.1\.347/)
    const hasDecision = await win.evaluate(async () => {
      const api = window.meerkat.stories
      const [story] = await api.list()
      return !!(await api.recheck({ id: story.id })).lastAction
    })
    assert.equal(hasDecision, false)
    await win.screenshot({ path: join(process.argv[2], 'before-' + task + '.png'), fullPage: true, scale: 'css' })
    return { mode, task, search, choices, hasDecision, preview,
      blocker: task === '甲' ? '手选 349 后预览仍带 350 与 351' :
        task === '乙' ? '无正文的正式记录不能手选，整批预览未说明缺正文' :
        '手选 347 后预览仍只含 352 与 353，不能同时选择 347 与 353' }
  } finally {
    try { await app?.close() } finally { dispose() }
  }
}
async function run() {
  const results = []
  for (const mode of ['B', 'C']) {
    for (const task of ['甲', '乙', '丙']) {
      const result = await check(mode, task)
      console.log(mode, task, result.blocker)
      results.push(result)
    }
  }
  writeFileSync(join(process.argv[2], 'before.json'), JSON.stringify(results, null, 2) + '\n')
}
run().catch(e => { console.error(e); process.exitCode = 1 })
