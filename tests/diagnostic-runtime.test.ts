import { app } from 'electron'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { collectDiagnostic, exportDiagnostic } from '../src/main/diagnostic'
import { dryRunPrompt } from '../src/main/prompt-eval'
import { recomposeDaily } from '../src/main/daily'
import { composeFeedback } from '../src/main/feedback'
import { availableProviders } from '../src/main/keystore'
import { readLogTail } from '../src/main/log'
import { modelOverrideKey } from '../src/main/providers'

vi.mock('electron', () => ({ app: { getVersion: () => '1.2.3', getPath: vi.fn() } }))
vi.mock('../src/main/log', () => ({ readLogTail: vi.fn(() => []), log: vi.fn() }))
vi.mock('../src/main/keystore', () => ({ availableProviders: vi.fn(() => []) }))

afterEach(() => vi.resetAllMocks())

const feedback = { category: 'bug', message: '成稿失败', includeDiagnostics: true } as const

function setup() {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const dir = mkdtempSync(join(tmpdir(), 'meerkat-diagnostic-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  vi.mocked(app.getPath).mockReturnValue(dir)
  return store
}

function saveBrief(store: ReturnType<typeof setup>, model: string, irJson?: string) {
  store.briefs.save({
    id: 'test', topicId: 'ai', date: '2026-12-01', markdown: '私有正文',
    model, irJson, tokensIn: 1, tokensOut: 1, createdAt: 1
  })
}

it('诊断导出和反馈共用当前配置和最近简报模型，分别限制采样，排除密钥与正文', () => {
  const store = setup()
  const recent = vi.spyOn(store.runs, 'recent')
  vi.mocked(availableProviders).mockReturnValue([{ id: 'openai', key: 'private-fake-value' }])
  store.settings.set(modelOverrideKey('openai'), '  custom-gpt  ')
  store.settings.set(modelOverrideKey('deepseek'), 'unavailable')
  saveBrief(store, 'historical-model')
  vi.mocked(readLogTail).mockImplementation((n = 300) => Array.from({ length: n }, (_, i) => '日志-' + i))
  const result = exportDiagnostic(store)
  if (!result.ok || !result.path) throw new Error(result.error)
  const json = readFileSync(result.path, 'utf8')
  const bundle = JSON.parse(json)
  expect(bundle.model).toEqual({
    configured: { provider: 'openai', model: 'custom-gpt' },
    latestBrief: { kind: 'model', call: 'attempted', model: 'historical-model' }
  })
  expect(bundle.logTail).toHaveLength(300)
  expect(recent).toHaveBeenCalledWith(5)

  const report = composeFeedback(store, feedback)
  expect(report.ok).toBe(true)
  expect(report.body).toContain('当前成稿模型 openai / custom-gpt')
  expect(report.body).toContain('最近一期简报模型 historical-model')
  expect(recent).toHaveBeenCalledWith(3)
  expect(readLogTail).toHaveBeenLastCalledWith(60)
  expect(report.body).toContain('日志-30')
  expect(report.body).not.toContain('日志-29')
  expect(json + report.body).not.toMatch(/private-fake-value|私有正文|unavailable/)
})

it('没有可用供应商时不虚报默认值，历史未知与本地稿可区分', () => {
  const store = setup()
  const report = composeFeedback(store, feedback)
  expect(report.body).toContain('当前成稿模型 未配置')
  expect(report.body).toContain('最近一期简报模型 未知')
  saveBrief(store, 'none')
  expect(composeFeedback(store, feedback).body).toContain('最近一期简报模型 未知')
  saveBrief(store, 'none', JSON.stringify({ version: 1, kind: 'aggregate', cited: [] }))
  expect(composeFeedback(store, feedback).body).toContain('最近一期简报模型 未使用模型')
})

const valid = '- **产品** [来源](https://example.org/1)'
it.each([
  { text: '', stop: 'length', reason: 'output-limit', label: '输出被截断' },
  { text: valid, stop: 'length', reason: 'output-limit', label: '输出被截断' },
  { text: '', stop: 'stop', reason: 'empty-output', label: '未返回正文' },
  { text: 'context too long', stop: 'error', reason: 'context-overflow', label: '上下文' },
  { text: '私有正文', stop: 'stop', reason: 'rejected', label: '校验' },
  { text: valid, stop: 'stop', reason: undefined, label: '实际模型' },
  { text: '', stop: 'local', reason: undefined, label: '未使用模型' }
])('试跑、正式重写、诊断与反馈一致 $stop $reason $text', async ({ text, stop, reason, label }) => {
  const store = setup()
  const now = Date.now()
  store.sources.upsert({ id: 's', name: '来源', kind: 'rss', tier: 1, bucketHint: 'product', enabled: true, failStreak: 0 })
  store.topics.setSources('ai', ['s'])
  store.items.upsertMany(['产品发布', '模型上新', '芯片量产'].map((title, i) => ({
    id: String(i), title, sourceId: 's', url: 'https://example.org/' + i, summary: '',
    score: 10, bucket: 'product', alsoIn: [], formulaVersion: 1, fetchedAt: now
  })))
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    stop === 'error' ? new Response(text, { status: 400 }) :
      Response.json({ choices: [{ message: { content: text }, finish_reason: stop }] }))
  onTestFinished(() => request.mockRestore())
  const local = stop === 'local'
  const target = { provider: 'openai' as const, model: '实际模型', key: 'test' }
  const deps = { compose: local ? null : target, promptText: '{topic}' }
  const trial = await dryRunPrompt(store, deps, { topicId: 'ai', profileId: 'builtin', profileVersion: 0 })
  if (!trial.ok) throw new Error(trial.error)
  expect(trial.result.metrics.truncated).toBe(Number(reason === 'output-limit'))
  expect(trial.result.trial.model).toBe(local ? 'none' : target.model)
  if (reason) expect(trial.result.issues.join(' ')).toContain(label)
  await recomposeDaily(store, deps, { topicId: 'ai', now })
  expect(request).toHaveBeenCalledTimes(local ? 0 : 2)
  const info = collectDiagnostic(store, { runs: 0, logLines: 0 }).model.latestBrief
  expect(info).toEqual({
    call: local ? 'skipped' : 'attempted',
    kind: local ? 'aggregate' : reason ? 'preview' : 'model', model: local ? null : target.model,
    ...(reason ? { reason } : {})
  })
  const body = composeFeedback(store, feedback).body
  expect(body).toContain(label)
  if (reason) {
    expect(body).toContain('最近一期简报模型 实际模型')
    expect(body).toContain('本地预览')
    expect(body).not.toMatch(/未使用模型|私有正文|context too long/)
  }
})

it('旧预览的调用状态未知，非法调用记录不能写进诊断', () => {
  const store = setup()
  for (const attempt of [undefined, { model: '私有正文', reason: 'unexpected' }]) {
    saveBrief(store, 'none', JSON.stringify({ version: 1, kind: 'preview', cited: [], attempt }))
    expect(collectDiagnostic(store, { runs: 0, logLines: 0 }).model.latestBrief?.call).toBe('unknown')
    const body = composeFeedback(store, feedback).body
    expect(body).toContain('最近一期简报模型 未知')
    expect(body).not.toMatch(/未使用模型|私有正文/)
  }
})

it('拒稿预览的模型名经过脱敏，诊断不保留额外的响应字段', () => {
  const store = setup()
  const attempt = { model: 'private@example.org', reason: 'rejected', detail: '私有正文' }
  saveBrief(store, 'none', JSON.stringify({ version: 1, kind: 'preview', cited: [], attempt }))
  const body = composeFeedback(store, feedback).body
  expect(body).toContain('最近一期简报模型 ***@***')
  expect(body).not.toMatch(/私有正文|private@example.org/)
})

it('模型名与日志中的敏感信息在进入反馈前已脱敏', () => {
  const store = setup()
  vi.mocked(availableProviders).mockReturnValue([{ id: 'deepseek', key: 'private-fake-value' }])
  store.settings.set(modelOverrideKey('deepseek'), 'sk-abcdef12345678')
  saveBrief(store, 'abc@example.org')
  vi.mocked(readLogTail).mockReturnValue(['token=abcdefgh1234'])
  const result = composeFeedback(store, feedback)
  expect(result.body).toContain('当前成稿模型 deepseek / sk-***REDACTED***')
  expect(result.body).toContain('最近一期简报模型 ***@***')
  expect(result.body).not.toMatch(/abcdef12345678|abc@example.org|abcdefgh1234/)
})

it('未勾选附带诊断时不读取密钥、简报、运行记录或日志', () => {
  const store = setup()
  const latest = vi.spyOn(store.briefs, 'latest')
  const runs = vi.spyOn(store.runs, 'recent')
  const result = composeFeedback(store, { ...feedback, includeDiagnostics: false })
  expect(result.body).toContain('未附带诊断信息')
  expect(availableProviders).not.toHaveBeenCalled()
  expect(latest).not.toHaveBeenCalled()
  expect(runs).not.toHaveBeenCalled()
  expect(readLogTail).not.toHaveBeenCalled()
})
