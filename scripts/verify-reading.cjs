const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { _electron } = require('playwright-core')
require('tsx/cjs')
const { profile, developmentElectron } = require('./trial/run.cjs')
const { createStore } = require('../src/adapters/store-sqlite/store')
const { seedDefaultMembership } = require('../src/app/topics')
const { markOnboardingComplete } = require('../src/app/onboarding')
const { startWatch } = require('../src/app/story-tracking')
const { buildBriefTrace } = require('../src/app/brief-trace')
const { parseBrief } = require('../src/app/parse-brief')
if (!process.argv[2]) throw Error('请指定新的截图目录')
const target = resolve(process.argv[2])
const now = Date.UTC(2026, 9, 31, 2)
const topicId = 'ai'
const testSource = {
  id: 'session-rss',
  name: '青禾笔记',
  url: 'https://notes.example.org/feed',
  kind: 'rss',
  tier: 1,
  bucketHint: 'product',
  failStreak: 0,
  enabled: true
}
const calendar = { ...testSource, id: 'calendar', url: 'https://calendar.example.org/feed', name: '小满日历' }
const md = fs.readFileSync('tests/fixtures/brief-real.md', 'utf8')
fs.mkdirSync(target)

function prepare(home, first) {
  const store = createStore(join(home, 'meerkat.db'))
  try {
    store.sources.upsertMany([testSource])
    seedDefaultMembership(store)
    store.topics.upsert({ ...store.topics.get(topicId), enabled: false })
    if (first) return
    markOnboardingComplete(store, { skipped: true })
    const example = saveEdition(store)
    seedPending(store, example)
  } finally {
    store.close()
  }
}

// Keep the edition and its observable citations fixed across viewport sizes.
function saveEdition(store) {
  const entries = parseBrief(md).sections.flatMap((s) => s.items)
  assert.equal(entries.length, 24)
  const sources = new Map()
  const rows = new Map()
  for (const it of entries)
    for (const { label, url } of it.links) {
      if (!sources.has(label))
        sources.set(label, {
          ...testSource,
          id: 'fixture-' + sources.size,
          url: 'https://example.org/' + sources.size,
          name: label,
          tier: ['TechCrunch', 'BBC', 'The Verge'].includes(label) ? 2 : 0
        })
      if (rows.has(url)) continue
      const src = sources.get(label)
      const row = {
        id: 'it-' + rows.size,
        sourceName: label,
        sourceId: src.id,
        url,
        title: it.title,
        summary: it.body,
        bucket: 'product',
        score: 9,
        formulaVersion: 1,
        alsoIn: [],
        publishedAt: now - 86400000,
        fetchedAt: now - 86400000
      }
      rows.set(url, row)
    }
  store.sources.upsertMany([...sources.values(), calendar])
  store.topics.setSources(topicId, [...sources.values()].map((x) => x.id).concat(testSource.id, calendar.id))
  const items = [...rows.values()]
  store.items.upsertMany(items)
  const trace = buildBriefTrace(
    items,
    items.map((it) => it.id),
    [...sources.values()],
    {
      kind: 'model',
      sourceCount: 34,
      failedSources: 0,
      candidates: items.length,
      droppedAsBriefed: 0,
      filterOverridden: false
    }
  )
  store.briefs.save({
    id: 'brief-ai',
    date: '2026-10-30',
    topicId,
    markdown: md,
    irJson: JSON.stringify(trace),
    model: 'demo',
    tokensIn: 0,
    tokensOut: 0,
    createdAt: now - 86400000
  })
  return items[0]
}

function seedPending(store, example) {
  for (const [i, headline] of ['青禾笔记离线编辑正式上线', '小满日历撤回共享日程更新'].entries()) {
    const itemId = 'signal-' + i
    const before = i ? '小满日历开放共享日程' : '青禾笔记离线编辑开放测试'
    const src = i ? calendar : testSource
    const row = {
      ...example,
      id: itemId,
      sourceId: src.id,
      sourceName: src.name,
      url: new URL(itemId, src.url).href,
      title: before,
      summary: before
    }
    store.items.upsertMany([row])
    const r = startWatch(store, { topicId, itemId, watch: { mode: 'progress' } })
    assert.ok(r.ok)
    const storyId = r.storyId
    const at = now - 10000 - i
    const basis = store.stories.basis(storyId)
    store.stories.addUpdate({
      storyId,
      batchId: at,
      at,
      basis,
      kind: i ? 'correction' : 'progress',
      reason: i ? '撤回' : '正式上线',
      previous: before,
      evidence: {
        itemId,
        sourceName: src.name,
        sourceId: row.sourceId,
        title: headline,
        summary: '请对照公告核实适用范围。',
        url: row.url,
        publishedAt: at
      }
    })
    store.stories.update(storyId, {
      check: { at, verifiedAt: i ? at - 86400000 : at, covered: i ? 0 : 1, total: 1, outcome: 'progress', basis },
      coverageWarning: i ? '关键来源抓取失败' : undefined
    })
  }
  store.stories.summaries().forEach((s) => assert.equal(s.pendingCount, 1))
}

async function firstRun({ app, page, btn, capture, resize }) {
  await btn('生成第一份简报').waitFor()
  await capture('first')
  const preview = page.locator('details[aria-label="本地示例"] summary')
  await preview.click()
  await page.getByText(/青禾笔记 2.1/).waitFor()
  await capture('preview')
  await preview.click()
  await resize(720, 520)
  await capture('first-small')
  assert.ok(await btn('生成第一份简报').evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
  await resize(1160, 825)
  assert.equal(await app.evaluate(() => global.effects.scans.length), 0)
  const entries = ['青禾笔记上线离线编辑', '青禾团队宣布新一轮融资', '移动设备全新同步支持', '视频标注开始测试']
  const published = new Date(now - 3600000).toUTCString()
  const links = entries
    .map(
      (title, i) =>
        `<item><title>${title}</title><link>https://notes.example.org/article/${i}</link><pubDate>${published}</pubDate><description>${title}</description></item>`
    )
    .join('')
  const feed = { url: testSource.url, xml: '<rss version="2.0"><channel>' + links + '</channel></rss>' }
  await app.evaluate((_, step) => global.setStep(step), { at: now, feed })
  await btn('生成第一份简报').click()
  await btn('去读简报').waitFor()
  assert.equal(await app.evaluate(() => global.effects.scans.length), 1)
  await btn('去读简报').click()
  await page.locator('article').first().waitFor()
  assert.equal(await page.locator('article').count(), 4)
  await page.getByText(/本期仅聚合标题/).waitFor()
  await capture('keyless')
  await page.reload()
  await page.locator('article').first().waitFor()
  await btn('设置').click()
  await btn('关于与反馈').click()
  await btn('查看使用引导').click()
  await btn('关闭预览').click()
  await page.locator('article').first().waitFor()
  assert.equal(await app.evaluate(() => global.effects.scans.length), 1)
}

async function readAndWatch({ page, btn, capture, resize, app }) {
  await btn('切换主题').click()
  await page.getByLabel('主题列表').getByText('AI 综合', { exact: true }).click()
  const summary = page.getByRole('region', { name: '本主题跟踪' })
  await summary.getByText(/2 条进展待看.*1 项检查不完整/).waitFor()
  // Tracking can be ready before the selected topic's edition loads.
  const fold = btn('展开 24 条简报')
  await fold.waitFor()
  assert.equal(await page.locator('article').count(), 24)
  assert.equal(await page.locator('article h3 button[aria-expanded="true"]').count(), 0)
  const more = btn('简报详情与操作')
  for (const [width, height] of [
    [1160, 825],
    [720, 520]
  ]) {
    await resize(width, height)
    assert.ok(
      await summary.evaluate(
        (el) =>
          el.getBoundingClientRect().top >= 0 &&
          el.getBoundingClientRect().bottom < innerHeight &&
          el.parentElement.scrollTop === 0
      )
    )
    await capture('today-' + width)
    assert.equal(await more.getAttribute('aria-expanded'), 'false')
    assert.equal(await page.getByRole('button', { name: '重新检查', exact: true }).count(), 1)
    assert.equal(await btn('手机阅读').isVisible(), false)
    await page.keyboard.press('Control+j')
    await page.locator('#chat-input').waitFor()
    assert.ok(await page.evaluate(() => document.activeElement.id === 'chat-input'))
    await page.keyboard.press('Escape')
    await page.locator('#chat-input').waitFor({ state: 'detached' })
  }
  await more.focus()
  await page.keyboard.press('h')
  assert.equal(await page.locator('article').count(), 24)
  await page.keyboard.press('Enter')
  const sources = page.locator('main header .brief-source')
  await sources.click()
  await page.getByText('每句引用明细', { exact: true }).waitFor()
  for (const width of [1160, 720]) {
    await resize(width, 520)
    assert.ok(await sources.isVisible())
    assert.equal(await sources.getAttribute('aria-expanded'), 'true')
    assert.ok(await page.locator('main header').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await sources.locator('span').evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  await sources.focus()
  await page.keyboard.press('?')
  await page.getByRole('dialog', { name: '快捷键' }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await sources.getAttribute('aria-expanded'), 'true')
  assert.ok(await sources.evaluate(el => document.activeElement === el))
  await page.keyboard.press('Escape')
  assert.equal(await sources.getAttribute('aria-expanded'), 'false')
  assert.equal(await more.getAttribute('aria-expanded'), 'true')
  assert.ok(await sources.evaluate(el => document.activeElement === el))
  await page.keyboard.press('Escape')
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  assert.ok(await more.evaluate(el => document.activeElement === el))
  await btn('检查详情').click()
  await summary.getByText('关键来源抓取失败').waitFor()
  await capture('gap')
  await btn('检查详情').click()
  await resize(1160, 825)
  assert.equal(await fold.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('article:visible').count(), 0)
  await fold.click()
  assert.equal(await page.locator('article:visible').count(), 24)
  assert.ok(await page.locator('article').first().evaluate(el => el.getBoundingClientRect().bottom < innerHeight))
  await btn('收起简报').click()
  assert.equal(await page.locator('article:visible').count(), 0)
  const hl = page.locator('[aria-label="三句话速览"] button').filter({ hasText: 'Mistral' }).first()
  const title = page.locator('h3').getByText(/^Mistral /)
  const weight = locator => locator.evaluate(el => getComputedStyle(el).fontWeight)
  const background = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor)
  const row = page.locator('article').filter({ has: title })
  const restingBackground = await background(row)
  assert.equal(await weight(summary.locator('h3').first()), '600')
  assert.equal(await weight(page.locator('main section h2').filter({ hasText: '模型与产品' })), '600')
  assert.equal(await weight(title), '400')
  assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '14.5px')
  const hintOpacity = () => hl.locator('svg').evaluate(el => getComputedStyle(el).opacity)
  await page.mouse.move(0, 0)
  assert.equal(await hintOpacity(), '1')
  await hl.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  assert.ok(await hl.evaluate(el => el.matches(':focus-visible')))
  assert.equal(await hintOpacity(), '1')
  await hl.blur()
  await hl.hover()
  assert.equal(await hintOpacity(), '1')
  await hl.click()
  const article = page.locator('article').filter({ has: page.locator('h3 button[aria-expanded=true]') })
  await article.waitFor()
  assert.match(await article.innerText(), /Mistral/)
  assert.equal(await weight(title), '500')
  assert.equal(await article.getAttribute('aria-current'), 'true')
  assert.notEqual(await background(article), restingBackground)
  assert.equal(await article.evaluate(el => getComputedStyle(el).borderLeftWidth), '0px')
  await article.locator('summary').click()
  await capture('reading')
  await resize(720, 520)
  await article.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await capture('reading-small')
  await resize(1160, 825)
  const reports = article.getByRole('combobox', { name: '关联报道' })
  assert.equal(await reports.inputValue(), '')
  assert.equal(await btn('有实质进展再告诉我', article).count(), 0)
  assert.equal(await reports.locator('option').count(), 4)
  const official = reports.locator('option').filter({ hasText: 'Mistral ·' })
  const itemId = await official.getAttribute('value')
  await reports.selectOption(itemId)
  assert.equal(await article.getAttribute('data-item-id'), itemId)
  await capture('report-selected')
  await article.getByText('记下我的判断', { exact: false }).click()
  const note = '先核对许可证是否允许商业使用。'
  await article.locator('textarea').fill(note)
  await btn('收起简报').click()
  assert.equal(await page.locator('article:visible').count(), 0)
  await fold.click()
  assert.equal(await article.locator('textarea').inputValue(), note)
  await article.locator('h3 button').click()
  assert.equal(await weight(title), '400')
  assert.equal(await row.getAttribute('aria-current'), 'true')
  await row.locator('h3 button').click()
  assert.equal(await article.locator('textarea').inputValue(), note)
  await btn('保存判断', article).click()
  await article.getByText(note, { exact: true }).waitFor()
  await btn('有实质进展再告诉我', article).click()
  await btn('管理跟踪', article).waitFor()
  const target = await page.evaluate(async id => {
    const stories = await window.meerkat.stories.list()
    return stories.find(s => s.itemId === id)
  }, itemId)
  assert.equal(target?.judgment, note)
  assert.deepEqual(target?.members.map(member => member.itemId), [itemId])
  await btn('管理跟踪', article).click()
  await page
    .getByText(/等待首次检查/)
    .first()
    .waitFor()
  await page
    .getByText(/等待首次检查/)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await capture('tracking')
  await resize(720, 520)
  await page
    .getByText(/等待首次检查/)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await capture('tracking-small')
  await resize(1160, 825)
  await btn('周回顾').click()
  await page.getByText(note, { exact: false }).first().waitFor()
  await capture('review')
  await resize(720, 520)
  await capture('review-small')
  await btn('资料库').click()
  await page.keyboard.press('Control+k')
  assert.ok(await page.evaluate(() => document.activeElement.tagName === 'INPUT'))
  await capture('library')
  await resize(850, 650)
  for (const name of ['历史简报', '视频解读', '实体', '搜索']) {
    const tab = btn(name, page.getByRole('navigation', { name: '资料库' }))
    await tab.focus()
    await page.keyboard.press('Enter')
    await page
      .getByRole('navigation', { name: '资料库' })
      .locator('button[aria-current="page"]')
      .filter({ hasText: name })
      .waitFor()
    assert.equal(await btn('资料库').getAttribute('aria-current'), 'page')
  }
  await resize(720, 520)
  await btn('设置').click()
  await capture('settings')
  await resize(1160, 825)
  await capture('settings-wide')

  // Exercise the macOS layout branch even on other hosts. Native window dragging still needs a Mac.
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.setUserAgent(wc.getUserAgent() + ' Macintosh')
  })
  await page.reload()
  await btn('今日').click()
  await btn('切换主题').click()
  await page.getByLabel('主题列表').getByText('AI 综合', { exact: true }).click()
  await page.locator('.app-drag-strip').waitFor({ state: 'attached' })
  await btn('检查详情').waitFor()
  for (const width of [1160, 720]) {
    await resize(width, 520)
    const dragBottom = await page.locator('.app-drag-strip').evaluate(el => el.getBoundingClientRect().bottom)
    assert.ok(await btn('检查详情').evaluate((el, y) => el.getBoundingClientRect().top >= y, dragBottom))
  }
  await page.keyboard.press('j')
  assert.ok(await page.locator('article').first().evaluate(el => el.closest('[id^="card-"]') === document.activeElement))
}

async function run(first) {
  const { home, env, dispose } = profile()
  let app, page
  try {
    const realTime = Date.now
    try {
      Date.now = () => now
      prepare(home, first)
    } finally {
      Date.now = realTime
    }
    app = await _electron.launch({
      executablePath: developmentElectron(),
      cwd: process.cwd(),
      env: { ...env, TZ: 'Asia/Shanghai', CHECK_TIME: String(now) },
      args: [
        resolve('scripts/check-history/desktop.cjs'),
        '--force-device-scale-factor=1',
        '--use-mock-keychain',
        '--password-store=basic',
        '--user-data-dir=' + home,
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--host-resolver-rules=MAP * ~NOTFOUND'
      ]
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.clock.setFixedTime(now)
    const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first()
    const resize = async (width, height) => {
      await app.evaluate(
        ({ BrowserWindow, screen }, size) => {
          const { x, y } = screen.getPrimaryDisplay().workArea
          BrowserWindow.getAllWindows()[0].setContentBounds({ x, y, ...size })
        },
        { width, height }
      )
      await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height])
    }
    const capture = async (name) => {
      await page.evaluate(() => document.fonts.ready)
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll('main, main>div,body,html')]
          .filter(
            (el) =>
              el.clientWidth && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'hidden'
          )
          .map((el) => [el.tagName, el.scrollWidth, el.clientWidth])
      )
      assert.deepEqual(overflow, [])
      await page.screenshot({ path: join(target, name + '.png'), scale: 'css', animations: 'disabled' })
      console.log(name)
    }
    await resize(1160, 825)
    const exercise = first ? firstRun : readAndWatch
    await exercise({ page, app, btn, capture, resize })
    assert.deepEqual(errors, [])
  } catch (e) {
    if (page) await page.screenshot({ path: join(target, 'failure.png') }).catch(() => {})
    throw e
  } finally {
    if (app) await app.close()
    dispose()
  }
}
run(true)
  .then(() => run(false))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
