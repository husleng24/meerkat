import { afterEach, expect, it, vi } from 'vitest'
import { sendPush } from '../src/main/push'
import { sendEmail } from '../src/main/email'

const { sendMail, close } = vi.hoisted(() => ({ sendMail: vi.fn(), close: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail, close }) } }))
vi.mock('electron', () => ({ safeStorage: {
  isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s),
  decryptString: (s: Buffer) => s.toString()
} }))
vi.mock('../src/main/email-secret', () => ({ getSmtpPassword: () => 'test-password' }))
const webhook = { enabled: true, webhookUrl: 'https://example.invalid/secret', platform: 'feishu' as const }
const smtp = { enabled: true, host: 'smtp.invalid', port: 587, secure: false, user: 'me@example.org', from: '', to: 'a@example.org' }
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it.each([
  ['feishu', 200, '<html>登录</html>', 'unknown'], ['feishu', 200, '{}', 'unknown'],
  ['feishu', 200, '{"code":0}', 'accepted'], ['feishu', 200, '{"StatusCode":0}', 'accepted'],
  ['feishu', 200, '{"code":15,"msg":"secret"}', 'failed'], ['slack', 200, 'ok', 'accepted'],
  ['slack', 200, 'secret', 'unknown'], ['discord', 204, null, 'accepted'],
  ['discord', 200, '{}', 'unknown'], ['generic', 202, '', 'accepted'], ['generic', 403, 'secret', 'failed']
] as const)('%s 回执 %s %s', async (platform, status, body, expected) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))
  const result = await sendPush({ ...webhook, platform }, '简报')
  expect(result.ok ? 'accepted' : result.unknown ? 'unknown' : 'failed').toBe(expected)
  expect(JSON.stringify(result)).not.toContain('secret')
})

it('SMTP 拒收和连接中断分开处理，释放传输对象', async () => {
  const send = () => sendEmail(smtp, 'pw', { subject: '简报', text: '材料' })
  sendMail.mockResolvedValueOnce({ rejected: [smtp.to], accepted: [] })
  expect(await send()).toMatchObject({ ok: false, error: expect.stringContaining('拒收') })
  sendMail.mockRejectedValueOnce(new Error('secret'))
  expect(await send()).toMatchObject({ ok: false, unknown: true })
  expect(close).toHaveBeenCalledTimes(2)
})

it('SMTP 只认可唯一目标收件人的接受回执，拒绝码可排查且不回显服务端信息', async () => {
  const send = () => sendEmail(smtp, 'pw', { subject: '简报', text: '材料' })
  for (const code of [450, 550]) {
    sendMail.mockRejectedValueOnce(Object.assign(new Error('MARKER'), { responseCode: code }))
    const result = await send()
    expect(result).toEqual({ ok: false, error: 'SMTP 拒收邮件（' + code + '）' })
  }
  for (const info of [
    { accepted: ['unknown@example.org'] },
    { accepted: [smtp.to], rejected: ['other@example.org'] },
    { accepted: [] }
  ]) {
    sendMail.mockResolvedValueOnce(info)
    expect(await send()).toMatchObject({ ok: false, unknown: true })
  }
  expect(close).toHaveBeenCalledTimes(5)
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { createStore } from '../src/adapters/store-sqlite/store'
import { dispatchDelivery, enqueueEdition } from '../src/main/delivery'
import { saveEmailConfig } from '../src/main/email'
import { savePushConfig } from '../src/main/push'

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-'))
  const file = join(dir, 'test.db')
  let store = createStore(file)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true })
  })
  savePushConfig(store, webhook)
  saveEmailConfig(store, smtp)
  const enqueue = (revision: string, topic = 'ai') => store.transaction(() =>
    enqueueEdition(store, store.topics.get(topic)!, revision,
      { date: '2026-12-01', markdown: '## 三句话速览\n1. ' + revision }, { noChange: false }))
  return {
    get store() { return store },
    enqueue,
    reopen() {
      store.close()
      store = createStore(file)
      store.deliveries.recoverInterrupted(Date.now())
    }
  }
}

it('退出与重开保留原期和独立渠道状态，变更收件人或回调地址不误发', async () => {
  const ctx = setup()
  const [push, email] = ctx.enqueue('首稿')
  const fetch = vi.fn(async () => new Response('{"code":0}'))
  vi.stubGlobal('fetch', fetch)
  ctx.reopen()
  expect(ctx.store.deliveries.list().map(r => r.state)).toEqual(['pending', 'pending'])
  ctx.enqueue('同日新版')
  saveEmailConfig(ctx.store, { ...smtp, to: 'someone@example.org' })
  savePushConfig(ctx.store, { ...webhook, webhookUrl: 'https://example.invalid/other' })
  const retry = { attempt: 0, confirmDuplicate: false }
  for (const id of [email.id, push.id]) expect((await dispatchDelivery(ctx.store, id, retry)).error).toContain('阻止')
  expect(sendMail).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  savePushConfig(ctx.store, webhook)
  expect((await dispatchDelivery(ctx.store, push.id, retry)).ok).toBe(true)
  expect(fetch).toHaveBeenCalledWith(webhook.webhookUrl, expect.objectContaining({ body: expect.stringContaining('首稿') }))
  ctx.reopen()
  ctx.enqueue('首稿')
  expect((await dispatchDelivery(ctx.store, push.id, retry)).ok).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(ctx.store.deliveries.get(push.id)?.state).toBe('accepted')
  expect(ctx.store.deliveries.get(email.id)?.state).toBe('failed')
  expect(JSON.stringify(ctx.store.deliveries.list())).not.toMatch(/secret|destinationHash|example.org|subject/)
})

it('发送后中断不自动重试，旧回执不能覆盖重试结果，同时点击只产生一个请求', async () => {
  const ctx = setup()
  const [push] = ctx.enqueue('早报')
  const old = Promise.withResolvers<Response>()
  const fetch = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(new Response('{"code":1001}'))
  vi.stubGlobal('fetch', fetch)
  const original = dispatchDelivery(ctx.store, push.id)
  expect(ctx.store.deliveries.get(push.id)?.state).toBe('sending')
  ctx.store.deliveries.recoverInterrupted(Date.now())
  const attempt = { attempt: 1, confirmDuplicate: true }
  expect((await dispatchDelivery(ctx.store, push.id)).error).toContain('重复')
  expect((await dispatchDelivery(ctx.store, push.id, { ...attempt, confirmDuplicate: false })).ok).toBe(false)
  const retry = dispatchDelivery(ctx.store, push.id, attempt)
  expect((await dispatchDelivery(ctx.store, push.id, attempt)).ok).toBe(false)
  await retry
  old.resolve(new Response('{"code":0}'))
  await original
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(ctx.store.deliveries.get(push.id)).toMatchObject({ state: 'failed', attempt: 2 })
})

it('断线状态跨重启不丢失，明确确认后补发，其他主题和测试独立', async () => {
  const ctx = setup()
  const [push, email] = ctx.enqueue('第一期')
  const fetch = vi.fn().mockRejectedValueOnce(new DOMException('secret', 'TimeoutError'))
    .mockImplementation(async () => new Response('{"code":0}'))
  vi.stubGlobal('fetch', fetch)
  sendMail.mockResolvedValueOnce({ accepted: [smtp.to] })
  await Promise.all([dispatchDelivery(ctx.store, push.id), dispatchDelivery(ctx.store, email.id)])
  ctx.reopen()
  ctx.store.topics.upsert({ ...ctx.store.topics.get('ai')!, id: 'other', name: '其他' })
  const [other] = ctx.enqueue('另一主题', 'other')
  await dispatchDelivery(ctx.store, other.id)
  await sendPush(webhook, '测试')
  expect(ctx.store.deliveries.get(email.id)?.state).toBe('accepted')
  expect(ctx.store.deliveries.get(other.id)?.state).toBe('accepted')
  expect(ctx.store.deliveries.get(push.id)).toMatchObject({ state: 'unknown', attempt: 1 })
  expect((await dispatchDelivery(ctx.store, push.id, { attempt: 1, confirmDuplicate: true })).ok).toBe(true)
  for (let i = 0; i < 91; ++i) ctx.enqueue('第' + i + '期')
  expect(ctx.store.deliveries.list()).toHaveLength(182)
  expect(ctx.store.deliveries.get(push.id)).toBeUndefined()
})

it('事务失败后没有孤立的补发记录', () => {
  const ctx = setup()
  expect(() => ctx.store.transaction(() => { ctx.enqueue('未提交'); throw new Error('回滚') })).toThrow('回滚')
  expect(ctx.store.deliveries.list()).toEqual([])
})

it('网关超时后未确认重复风险不能补发', async () => {
  const ctx = setup()
  const [push] = ctx.enqueue('网关超时')
  const fetch = vi.fn(async () => new Response(null, { status: 504 }))
  vi.stubGlobal('fetch', fetch)
  expect(await dispatchDelivery(ctx.store, push.id)).toMatchObject({ ok: false, unknown: true })
  expect((await dispatchDelivery(ctx.store, push.id, { attempt: 1, confirmDuplicate: false })).error).toContain('重复')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('锁定时只绑定原密文，解锁后可向原配置补发', async () => {
  const ctx = setup()
  const { safeStorage } = await import('electron')
  const fetch = vi.fn(async () => new Response('{"code":0}'))
  vi.stubGlobal('fetch', fetch)
  const available = vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(false)
  const [push] = ctx.enqueue('锁定')
  const [other] = ctx.enqueue('换址前')
  expect(push.state).toBe('failed')
  const retry = { attempt: 0, confirmDuplicate: false }
  expect((await dispatchDelivery(ctx.store, push.id, retry)).ok).toBe(false)
  available.mockRestore()
  expect((await dispatchDelivery(ctx.store, push.id, retry)).ok).toBe(true)
  savePushConfig(ctx.store, { ...webhook, webhookUrl: 'https://example.invalid/new' })
  expect((await dispatchDelivery(ctx.store, other.id, retry)).ok).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
})
