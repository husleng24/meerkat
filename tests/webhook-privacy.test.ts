import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from '../src/adapters/store-sqlite/store'
import { readPushConfig, readPushState, savePushConfig } from '../src/main/push'

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((text: string) => Buffer.from('encrypted:' + text)),
    decryptString: vi.fn((value: Buffer) => value.toString().slice('encrypted:'.length))
  }
}))

const webhookUrl = 'https://hooks.slack.com/services/PATH_PRIVATE?query=QUERY_PRIVATE'
const prefs = { enabled: true, platform: 'slack' } as const
const config = { ...prefs, webhookUrl }
let dir = ''
let store: ReturnType<typeof createStore>
function setup() {
  dir = mkdtempSync(join(tmpdir(), 'meerkat-hook-'))
  store = createStore(join(dir, 'settings.db'))
}
function restart() {
  store.close()
  store = createStore(join(dir, 'settings.db'))
}
function legacy() {
  setup()
  store.settings.set('push.webhookUrl', webhookUrl)
  store.settings.set('push.enabled', true)
  store.settings.set('push.platform', 'slack')
  store.settings.set('push.lastError', 'HTTP 400 SERVER_ECHO_PRIVATE')
}

afterEach(() => {
  store?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
  vi.resetAllMocks()
})

describe('推送凭据', () => {
  it('旧配置在确认可解密后才清除，重开不会重复迁移或向页面暴露地址、密文和历史错误', () => {
    legacy()
    expect(readPushConfig(store)).toEqual(config)
    const encrypted = store.settings.get<string>('push.encryptedUrl')
    expect(encrypted).toBeTruthy()
    expect(JSON.stringify(store.settings.all())).not.toContain('PATH_PRIVATE')
    expect(JSON.stringify(store.settings.all())).not.toContain('SERVER_ECHO_PRIVATE')
    restart()
    expect(readPushConfig(store)).toEqual(config)
    expect(safeStorage.encryptString).toHaveBeenCalledOnce()
    const state = readPushState(store)
    expect(state).toMatchObject({ ...prefs, hasWebhook: true })
    expect(state).not.toHaveProperty('webhookUrl')
    expect(JSON.stringify(state)).not.toContain(encrypted)
    expect(JSON.stringify(state)).not.toMatch(/_PRIVATE|services/)
  })

  it('系统未解锁时保留旧地址、阻止明文回退，下一次读取重试', () => {
    legacy()
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false)
    expect(readPushConfig(store)).toEqual({ ...prefs, webhookUrl: '' })
    expect(readPushState(store)).toMatchObject({ hasWebhook: true, credentialError: expect.stringContaining('迁移') })
    expect(store.settings.get('push.webhookUrl')).toBe(webhookUrl)
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true)
    expect(readPushConfig(store)).toEqual(config)
    expect(store.settings.get('push.webhookUrl')).toBeFalsy()
  })

  it('解密验证不一致回滚旧地址，重启仍可迁移', () => {
    legacy()
    vi.mocked(safeStorage.decryptString).mockReturnValueOnce('https://another.example.invalid')
    expect(readPushState(store).credentialError).toContain('迁移')
    expect(store.settings.get('push.webhookUrl')).toBe(webhookUrl)
    expect(store.settings.get('push.encryptedUrl')).toBeFalsy()
    restart()
    expect(readPushConfig(store)).toEqual(config)
  })

  it('保留、替换和清空必须显式区分，禁用不影响原凭据', () => {
    setup()
    expect(savePushConfig(store, config)).toEqual({ ok: true })
    expect(savePushConfig(store, { ...prefs, enabled: false })).toEqual({ ok: true })
    expect(readPushConfig(store)).toEqual({ ...config, enabled: false })
    expect(savePushConfig(store, { ...prefs, webhookUrl: 'invalid' }).ok).toBe(false)
    expect(readPushConfig(store)).toEqual({ ...config, enabled: false })
    const other = { ...config, webhookUrl: 'https://hooks.slack.com/other' }
    expect(savePushConfig(store, other)).toEqual({ ok: true })
    restart()
    expect(readPushConfig(store)).toEqual(other)
    expect(savePushConfig(store, { ...prefs, webhookUrl: '' }).ok).toBe(false)
    expect(readPushConfig(store)).toEqual(other)
    expect(savePushConfig(store, { ...prefs, enabled: false, webhookUrl: '' })).toEqual({ ok: true })
    restart()
    expect(readPushState(store)).toMatchObject({ hasWebhook: false, enabled: false })
    expect(readPushConfig(store).webhookUrl).toBe('')
  })

  it('替换失败不破坏旧密文，解密异常不回显，仍可禁用或清除', () => {
    setup()
    savePushConfig(store, config)
    const encrypted = store.settings.get('push.encryptedUrl')
    vi.mocked(safeStorage.decryptString).mockImplementation(() => { throw new Error('ERROR_PRIVATE') })
    const result = savePushConfig(store, { ...prefs, webhookUrl: 'https://another.example.invalid' })
    expect(result.ok).toBe(false)
    expect(store.settings.get('push.encryptedUrl')).toEqual(encrypted)
    expect(readPushConfig(store).webhookUrl).toBe('')
    const state = readPushState(store)
    expect(state.credentialError).toContain('解密')
    expect(JSON.stringify([state, result])).not.toContain('ERROR_PRIVATE')
    expect(savePushConfig(store, { ...prefs, enabled: false })).toEqual({ ok: true })
    expect(store.settings.get('push.encryptedUrl')).toEqual(encrypted)
    expect(savePushConfig(store, { ...prefs, enabled: false, webhookUrl: '' })).toEqual({ ok: true })
    expect(readPushState(store).hasWebhook).toBe(false)
  })
})
