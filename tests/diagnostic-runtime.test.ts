import { app } from 'electron'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { exportDiagnostic } from '../src/main/diagnostic'
import { composeFeedback } from '../src/main/feedback'
import { availableProviders } from '../src/main/keystore'
import { readLogTail } from '../src/main/log'
import { modelOverrideKey } from '../src/main/providers'

vi.mock('electron', () => ({ app: { getVersion: () => '1.2.3', getPath: vi.fn() } }))
vi.mock('../src/main/log', () => ({ readLogTail: vi.fn(() => []) }))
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

function saveBrief(store: ReturnType<typeof setup>, model: string) {
  store.briefs.save({
    id: 'test', topicId: 'ai', date: '2026-12-01', markdown: '私有正文',
    model, tokensIn: 1, tokensOut: 1, createdAt: 1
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
    latestBrief: { kind: 'model', model: 'historical-model' }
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
  expect(composeFeedback(store, feedback).body).toContain('最近一期简报模型 未使用模型')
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
