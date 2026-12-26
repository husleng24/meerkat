import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { app } from 'electron'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { handleAuthCallback, signInEmail, status } from '../src/main/auth'
import { setApiKey } from '../src/main/keystore'
import { setSmtpPassword } from '../src/main/email-secret'

const { secret, auth } = vi.hoisted(() => ({
  secret: 'https://example.invalid/PRIVATE_MARKER?a=TOKEN_MARKER',
  auth: { signInWithPassword: vi.fn(), getSession: vi.fn(), exchangeCodeForSession: vi.fn() }
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth }) }))
vi.mock('electron', () => ({
  app: { getPath: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: () => { throw new Error(secret) } }
}))

it('系统凭据保存异常只返回失败阶段', () => {
  const path = mkdtempSync(join(tmpdir(), 'meerkat-failed-secret-'))
  vi.mocked(app.getPath).mockReturnValue(path)
  onTestFinished(() => rmSync(path, { recursive: true, force: true }))
  for (const result of [setApiKey('deepseek', 'sk-example-12345678900000'), setSmtpPassword('test')]) {
    expect(result.ok).toBe(false)
    expect(result.error).toContain('保存')
    expect(result.error).not.toContain('_MARKER')
  }
})

it('认证返回错误、深链错误及会话异常不回显服务端内容', async () => {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  store.settings.set('auth.supabaseUrl', 'https://example.invalid')
  store.settings.set('auth.supabaseAnonKey', 'test')
  auth.getSession.mockRejectedValue(new Error(secret))
  auth.signInWithPassword.mockResolvedValue({ error: new Error(secret) })
  auth.exchangeCodeForSession.mockResolvedValue({ error: new Error(secret) })
  const attempts = [
    await status(store),
    await signInEmail(store, 'test@example.invalid', 'test'),
    await handleAuthCallback(store, 'meerkat://auth/callback?code=test'),
    await handleAuthCallback(store, 'meerkat://auth/callback?error_description=' + encodeURIComponent(secret))
  ]
  for (const attempt of attempts) {
    expect(attempt.signedIn).toBe(false)
    expect(attempt.error).toBeTruthy()
    expect(attempt.error).not.toContain('_MARKER')
  }
})
