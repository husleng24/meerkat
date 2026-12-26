import { app, clipboard } from 'electron'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { previewProduct, startProduct } from '../src/app/product-watch'
import { checkHistory } from '../src/app/check-history'
import { refreshStories } from '../src/app/story-tracking'
import { previewEvidence, searchEvidence } from '../src/app/public-evidence'
import { defaultPreference } from '../src/core/domain/recheck'
import { redact } from '../src/app/diagnostic'
import { exportDiagnostic } from '../src/main/diagnostic'
import { composeFeedback, copyFeedback, saveFeedback } from '../src/main/feedback'
import { log, logPath } from '../src/main/log'

vi.mock('electron', () => ({
  app: { getVersion: () => '1', getPath: vi.fn() },
  shell: { showItemInFolder: vi.fn() },
  clipboard: { writeText: vi.fn() }
}))
vi.mock('../src/main/keystore', () => ({ availableProviders: () => [] }))

const url = 'https://account:USER_MARKER@api.example.org/hooks/PATH_MARKER?tag=QUERY_MARKER#REF_MARKER'
const auth = 'Authorization: Bearer HEADER_MARKER'
const echo = 'HTTP 403：SERVER_MARKER'

it.each([
  url,
  String.raw`https:\/\/host\/PATH_MARKER?token=QUERY_MARKER`,
  'GET /hooks/PATH_MARKER?lang=QUERY_MARKER HTTP/1.1',
  auth,
  '{"password":"PASS_MARKER:#$%+ 123","access_token":"TOKEN_MARKER="}',
  'x-api-key=KEY_MARKER+/=',
  'cookie: session=COOKIE_MARKER; refresh=MORE_MARKER',
  echo
])('隐藏地址、凭据与回显 %s', (raw) => {
  const text = redact('检查阶段 ' + raw)
  expect(text).toContain('检查阶段')
  expect(text).not.toContain('_MARKER')
})

it('实际日志、诊断包与反馈文件均保留阶段，排除请求凭据、回显及旧版日志续行', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-export-'))
  vi.mocked(app.getPath).mockReturnValue(dir)
  const store = createMemoryStore()
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => {
    stderr.mockRestore()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const raw = [url, auth, '"api_key":"KEY_MARKER"', '位置=' + homedir() + '/Desktop', echo].join(' ')
  log('error', '推送阶段 ' + raw)
  const file = logPath()
  const logged = readFileSync(file, 'utf8')
  expect(logged).toContain('推送阶段')
  expect(logged + JSON.stringify(stderr.mock.calls)).not.toContain('_MARKER')
  appendFileSync(file, '2026-01-01T00:00:00.000Z [warn] 时间线输出无法校验（第 1 次）：BODY_MARKER\nCONTINUATION_MARKER\n')
  const withLegacyInput = readFileSync(file, 'utf8')
  store.sources.upsert({
    id: 's', name: '来源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true,
    failStreak: 3, lastError: 'HTTP 503：RAW_MARKER'
  })
  store.runs.start({ id: 'r', startedAt: 1, nSources: 1, nRaw: 0, nKept: 0, errorsJson: JSON.stringify([raw]) })

  const target = { topicId: 'ai', productId: 'claude-code' } as const
  const { token } = previewProduct(store, target, 10)
  const result = startProduct(store, { ...target, token }, 11)
  if (!result.ok) throw Error(result.error)
  const preference = { ...defaultPreference, environment: 'ENV_MARKER', requirement: 'POLICY_MARKER' }
  store.rechecks.configure(result.storyId, preference)
  store.rechecks.record({ storyId: result.storyId, productId: target.productId, at: Date.now(),
    preference, note: 'DECISION_MARKER', disposition: 'wait', assessment: { state: 'unknown', reason: '' },
    sources: [{ tag: 'TAG_MARKER', url: 'https://example.org/CHOICE_MARKER' }] })
  const tag = 'v1.2.3'
  store.stories.recordReleases(target.productId, { records: [{
    releaseId: '11', tag, phase: 'stable', title: tag, summary: 'Public release notes.',
    publishedAt: 12, url: 'https://github.com/anthropics/claude-code/releases/tag/' + tag
  }] }, 14, 14)
  const sourceId = store.topics.sourceIds('ai').find(id => id !== 's')!
  refreshStories(store, { topicId: 'ai', itemIds: [], now: 14,
    sourceStats: [{ sourceId, name: 'IGNORED_MARKER', ok: true }] })
  refreshStories(store, { topicId: 'ai', itemIds: [], now: 15,
    sourceStats: [{ sourceId, name: 'IGNORED_MARKER', ok: false, note: 'HTTP 503 ' + raw }] })
  const history = checkHistory(store, { id: result.storyId, day: '1970-01-01', zone: 'UTC' }, 16)!
  expect(history.checks[0]?.gap).toContain('503')
  expect(history.checks[1]?.releases[0]?.quote).toBe('Public release notes.')
  expect(JSON.stringify([history, store.checks.events(result.storyId)])).not.toContain('_MARKER')
  const query = (query: string) => searchEvidence(store, { id: result.storyId, query, offset: 0 })!
  expect(query('SEARCH_MARKER').rows).toEqual([])
  const row = query('release').rows[0]!
  const selected = previewEvidence(store, { id: result.storyId, items: [row.ref!] })
  expect(selected).toMatchObject({ ok: true, text: expect.stringContaining('Public release notes.') })
  expect(JSON.stringify([row, selected])).not.toContain('_MARKER')
  expect(readFileSync(file, 'utf8')).toBe(withLegacyInput)
  const diag = exportDiagnostic(store)
  if (!diag.path) throw new Error(diag.error)
  const report = readFileSync(diag.path, 'utf8')
  expect(report).toContain('HTTP 503')
  expect(report).toContain('时间线输出无法校验')
  const preview = composeFeedback(store, { category: 'bug', message: '地址 ' + raw, includeDiagnostics: true })
  if (!preview.title || !preview.body) throw new Error(preview.error)
  const saved = saveFeedback(preview.title + ' ' + url, preview.body + '\n' + auth)
  if (!saved.path) throw new Error(saved.error)
  const markdown = readFileSync(saved.path, 'utf8')
  copyFeedback(markdown + '\n' + raw)
  expect(markdown).toContain('推送阶段')
  const combined = [logged, report, JSON.stringify(preview), markdown, JSON.stringify(vi.mocked(clipboard.writeText).mock.calls)].join('\n')
  expect(combined).not.toContain('_MARKER')
  expect(combined).not.toContain(homedir() + '/Desktop')
})
