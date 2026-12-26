import type { ChannelResult } from '../core/domain/delivery'
/**
 * 邮件摘要：SMTP 发送，不经过任何 Meerkat 服务器。
 *
 * 和 webhook 共用「三句话速览」的正文生成；区别只在传输层。
 * 密码在 email-secret.ts 里用 safeStorage 加密，settings 只存主机/账号/收件人。
 */
import nodemailer from 'nodemailer'
import { z } from 'zod'
import { EMPTY_BRIEF_HEADING, type BriefStatus } from '../app/no-change'
import type { Store } from '../core/ports/store'
import { buildPushText } from './push'
import { clearSmtpPassword, hasSmtpPassword, setSmtpPassword, SMTP_PASSWORD_VERSION } from './email-secret'

export interface EmailConfig {
  enabled: boolean
  host: string
  port: number
  secure: boolean
  user: string
  from: string
  to: string
}

export interface EmailState extends EmailConfig {
  hasPassword: boolean
  lastAt?: number
  lastError?: string
}

const KEYS = {
  enabled: 'email.enabled',
  host: 'email.host',
  port: 'email.port',
  secure: 'email.secure',
  user: 'email.user',
  from: 'email.from',
  to: 'email.to',
  lastAt: 'email.testAt',
  lastError: 'email.testError'
} as const

export function readEmailConfig(store: Store): EmailConfig {
  return {
    enabled: store.settings.get<boolean>(KEYS.enabled) === true,
    host: store.settings.get<string>(KEYS.host) ?? '',
    port: store.settings.get<number>(KEYS.port) ?? 587,
    secure: store.settings.get<boolean>(KEYS.secure) === true,
    user: store.settings.get<string>(KEYS.user) ?? '',
    from: store.settings.get<string>(KEYS.from) ?? '',
    to: store.settings.get<string>(KEYS.to) ?? ''
  }
}

export function readEmailState(store: Store): EmailState {
  return {
    ...readEmailConfig(store),
    hasPassword: hasSmtpPassword(store),
    ...(store.settings.get<number>(KEYS.lastAt) ? { lastAt: store.settings.get<number>(KEYS.lastAt) } : {}),
    ...(store.settings.get<string>(KEYS.lastError) ? { lastError: store.settings.get<string>(KEYS.lastError) } : {})
  }
}

export function saveEmailConfig(store: Store, config: EmailConfig, password?: string): ChannelResult {
  let previous: string | undefined
  let version: string | undefined
  if (password?.trim()) {
    previous = store.settings.get<string>(SMTP_PASSWORD_VERSION)
    const staged = setSmtpPassword(password, previous)
    if (!staged.version) return { ok: false, error: staged.error }
    version = staged.version
  }
  try {
    store.transaction(() => {
      store.settings.set(KEYS.enabled, config.enabled)
      store.settings.set(KEYS.host, config.host.trim())
      store.settings.set(KEYS.port, config.port)
      store.settings.set(KEYS.secure, config.secure)
      store.settings.set(KEYS.user, config.user.trim())
      store.settings.set(KEYS.from, config.from.trim())
      store.settings.set(KEYS.to, config.to.trim())
      store.settings.set(KEYS.lastAt, null)
      store.settings.set(KEYS.lastError, '')
      if (version) store.settings.set(SMTP_PASSWORD_VERSION, version)
    })
  } catch {
    if (version) clearSmtpPassword(version)
    return { ok: false, error: '邮件配置保存失败，请检查本机存储。' }
  }
  if (version) clearSmtpPassword(previous)
  return { ok: true }
}

const mailbox = z.email()

export function isValidEmail(value: string): boolean {
  return mailbox.safeParse(value.trim()).success
}

export function validateEmailConfig(config: EmailConfig, hasPassword: boolean): { ok: boolean; error?: string } {
  // 允许把未启用的邮件配置完全清空；启用时才要求完整字段
  if (!config.enabled && !config.host && !config.to && !config.user && !config.from) return { ok: true }
  if (!config.host.trim()) return { ok: false, error: 'SMTP 主机不能为空' }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    return { ok: false, error: '端口必须在 1–65535 之间' }
  }
  if (!isValidEmail(config.to)) return { ok: false, error: '收件人邮箱格式不对' }
  if (!isValidEmail(config.from || config.user)) return { ok: false, error: '发件人邮箱格式不对' }
  if (config.enabled && config.user && !hasPassword) return { ok: false, error: '填写了 SMTP 用户，就需要密码' }
  return { ok: true }
}

export function buildEmailMessage(
  topicName: string,
  date: string,
  markdown: string,
  outcome: BriefStatus
): { subject: string; text: string } {
  const status = outcome.noChange ? EMPTY_BRIEF_HEADING : '简报'
  return {
    subject: `Meerkat · ${topicName} · ${date} · ${status}`,
    text: buildPushText(topicName, date, markdown, outcome)
  }
}

export async function sendEmail(
  config: EmailConfig,
  password: string,
  message: { subject: string; text: string }
): Promise<ChannelResult> {
  const invalid = validateEmailConfig({ ...config, enabled: true }, Boolean(password))
  if (!invalid.ok) return { ok: false, error: invalid.error }
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    ...(config.user ? { forceAuth: true, auth: { user: config.user, pass: password } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000
  })
  try {
    const info = await transport.sendMail({
      signal: AbortSignal.timeout(45_000),
      from: config.from || config.user,
      to: config.to,
      subject: message.subject,
      text: message.text
    })
    if (!info.accepted?.length && info.rejected?.length) return { ok: false, error: 'SMTP 拒收邮件' }
    if (info.accepted?.length === 1 && info.accepted[0] === config.to.trim() && !info.rejected?.length) return { ok: true }
    return { ok: false, unknown: true, error: '未获得 SMTP 接受回执' }
  } catch (e) {
    const failure = e as { responseCode?: number; code?: string }
    if (failure?.code === 'ETLS') return { ok: false, error: 'SMTP 加密连接失败，请检查 TLS 配置。' }
    const code = failure?.responseCode
    if (code && Number.isInteger(code) && code >= 400 && code < 600) {
      return { ok: false, error: `SMTP 拒收邮件（${code}）` }
    }
    return { ok: false, unknown: true, error: '邮件发送中断，无法确认 SMTP 是否接受' }
  } finally {
    transport.close()
  }
}
