import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import { getSmtpPassword } from '../src/main/email-secret'

// email-secret 会 import electron；Node 测试环境里必须 mock，否则模块加载会挂住
vi.mock('electron', () => ({
  app: { getPath: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() }
}))
import { enqueueEdition, dispatchDelivery } from '../src/main/delivery'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import {
  buildEmailMessage,
  readEmailConfig,
  saveEmailConfig,
  sendEmail,
  validateEmailConfig
} from '../src/main/email'

const base = {
  enabled: true,
  host: 'smtp.example.com',
  port: 587,
  secure: false,
  user: 'me@example.com',
  from: '',
  to: 'to@example.com'
}

describe('邮件摘要', () => {
  it('校验主机、端口、收件人和密码', () => {
    expect(validateEmailConfig(base, true)).toEqual({ ok: true })
    expect(validateEmailConfig({ ...base, host: '' }, true).ok).toBe(false)
    expect(validateEmailConfig({ ...base, port: 0 }, true).ok).toBe(false)
    expect(validateEmailConfig({ ...base, to: 'bad' }, true).ok).toBe(false)
    expect(validateEmailConfig(base, false).error).toContain('密码')
  })

  it('邮件主题和正文仅说明当期简报是否有新条目', () => {
    expect(buildEmailMessage('AI 综合', '2026-11-19', '## 三句话速览\n1. 一条', { noChange: false }).subject).toContain('简报')
    const empty = buildEmailMessage('AI 综合', '2026-11-19', '', { noChange: true })
    expect(empty.subject).toContain('本期简报没有新条目')
    expect(empty.text).toContain('本期简报没有新条目')
  })

  it('配置存本机 settings，未启用时定时发送直接跳过', async () => {
    const store = createMemoryStore()
    expect(readEmailConfig(store)).toMatchObject({ enabled: false, port: 587 })
    saveEmailConfig(store, base)
    expect(readEmailConfig(store)).toMatchObject({ host: 'smtp.example.com', to: 'to@example.com' })
    const disabled = { ...base, enabled: false }
    saveEmailConfig(store, disabled)
    const [, row] = enqueueEdition(store, store.topics.get('ai')!, 'rev', { date: '2026-11-19', markdown: '# x' }, { noChange: false })
    expect(row.state).toBe('skipped')
    expect((await dispatchDelivery(store, row.id)).ok).toBe(false)
    expect(store.deliveries.get(row.id)?.attempt).toBe(0)
    store.close()
  })

  it('非法收件人不进入 SMTP', async () => {
    expect(await sendEmail({ ...base, to: 'bad' }, '', { subject: 'x', text: 'x' })).toEqual({
      ok: false,
      error: '收件人邮箱格式不对'
    })
  })

  it('未提供 STARTTLS 的 SMTP 不得收到凭据或正文，连接超时后释放套接字', async () => {
    const seen: string[] = []
    const sockets = new Set<Socket>()
    const timeout = new AbortController()
    let hang = false
    const server = createServer(socket => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
      socket.on('error', () => undefined)
      socket.write('220 example.invalid SMTP\r\n')
      socket.on('data', chunk => {
        const line = chunk.toString()
        seen.push(line.split(/\s/)[0])
        if (hang) timeout.abort()
        else if (line.startsWith('EHLO ')) socket.write('250-example.invalid\r\n250 AUTH PLAIN\r\n')
        else socket.write('502 SERVER_MARKER\r\n')
      })
    })
    onTestFinished(() => {
      vi.restoreAllMocks()
      for (const socket of sockets) socket.destroy()
      server.close()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const send = () => sendEmail({ ...base, host: '127.0.0.1', port }, 'dummy', { subject: 'test', text: 'hidden' })
    const result = await send()
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('TLS') })
    expect(result.error).not.toContain('SERVER_MARKER')
    expect(seen).toEqual(['EHLO', 'STARTTLS'])
    hang = true
    const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    expect(await send()).toMatchObject({ ok: false, unknown: true })
    expect(timer).toHaveBeenCalledWith(45_000)
    await vi.waitFor(() => expect(sockets.size).toBe(0))
  })

  it.each(['a,b@example.org', 'x@example.org,b', '<x@example.org>', 'Team<x@example.org>', 'x@example.org;', 'x@example.org\r\nBcc:a'])(
    '仅接受单一裸邮箱 %j', (address) => {
      expect(validateEmailConfig({ ...base, to: address }, true).ok).toBe(false)
      expect(validateEmailConfig({ ...base, from: address }, true).ok).toBe(false)
    }
  )

  it('密码和配置同时生效，写入失败后保留旧配置，旧库不能误读其他版本的密码', () => {
    const store = createMemoryStore()
    const path = mkdtempSync(join(tmpdir(), 'meerkat-smtp-'))
    vi.mocked(app.getPath).mockReturnValue(path)
    onTestFinished(() => {
      store.close()
      vi.restoreAllMocks()
      rmSync(path, { recursive: true, force: true })
    })
    const original = { ...base, enabled: false }
    saveEmailConfig(store, original)
    writeFileSync(join(path, 'secret-smtp.bin'), 'legacy')
    expect(getSmtpPassword(store)).toBe('legacy')
    store.settings.set('email.testAt', 100)
    const updated = { ...base, to: 'new@example.org', host: 'new.invalid' }
    const write = store.settings.set.bind(store.settings)
    const fault = vi.spyOn(store.settings, 'set').mockImplementation((key, value) => {
      if (key === 'email.to') throw new Error('write failed')
      write(key, value)
    })
    expect(saveEmailConfig(store, updated, 'replacement').ok).toBe(false)
    fault.mockRestore()
    expect(readEmailConfig(store)).toEqual(original)
    expect(store.settings.get('email.testAt')).toBe(100)
    expect(getSmtpPassword(store)).toBe('legacy')
    const wrong = vi.spyOn(safeStorage, 'decryptString').mockReturnValueOnce('bad-readback')
    expect(saveEmailConfig(store, updated, 'replacement').ok).toBe(false)
    wrong.mockRestore()
    expect(readEmailConfig(store)).toEqual(original)
    expect(getSmtpPassword(store)).toBe('legacy')
    expect(saveEmailConfig(store, updated, 'replacement').ok).toBe(true)
    expect(readEmailConfig(store)).toEqual(updated)
    expect(getSmtpPassword(store)).toBe('replacement')
    expect(store.settings.get('email.testAt')).toBeFalsy()
    const snapshot = store.settings.all()
    expect(JSON.stringify(snapshot)).not.toContain('replacement')
    for (const next of ['newer', 'newest']) {
      expect(saveEmailConfig(store, updated, next).ok).toBe(true)
      expect(getSmtpPassword(store)).toBe(next)
    }
    expect(readdirSync(path)).toHaveLength(1)
    for (const [key, value] of Object.entries(snapshot)) store.settings.set(key, value)
    expect(getSmtpPassword(store)).toBe('')
  })
})
