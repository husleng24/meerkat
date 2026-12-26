import { readBoundedText } from '../adapters/http/response'
import type { ChannelResult } from '../core/domain/delivery'
import { safeStorage } from 'electron'
import { createHash } from 'node:crypto'
import { EMPTY_BRIEF_HEADING, type BriefStatus } from '../app/no-change'
import type { Store } from '../core/ports/store'

export type PushPlatform = 'feishu' | 'slack' | 'discord' | 'generic'

export interface PushConfig {
  enabled: boolean
  webhookUrl: string
  platform: PushPlatform
}

export interface PushState {
  enabled: boolean
  platform: PushPlatform
  hasWebhook: boolean
  maskedWebhook?: string
  credentialError?: string
  lastAt?: number
  lastError?: string
}

const ENABLED_KEY = 'push.enabled'
const LEGACY_KEY = 'push.webhookUrl'
const ENCRYPTED_KEY = 'push.encryptedUrl'
const PLATFORM_KEY = 'push.platform'
const LAST_AT_KEY = 'push.testAt'
const LAST_ERROR_KEY = 'push.testError'

const PLATFORMS: PushPlatform[] = ['feishu', 'slack', 'discord', 'generic']

export function detectPlatform(url: string): PushPlatform {
  const host = (() => {
    try {
      return new URL(url).hostname.toLowerCase()
    } catch {
      return ''
    }
  })()
  const matches = (name: string) => host === name || host.endsWith('.' + name)
  if (matches('feishu.cn') || matches('larksuite.com')) return 'feishu'
  if (matches('slack.com')) return 'slack'
  if (matches('discord.com') || matches('discordapp.com')) return 'discord'
  return 'generic'
}

function requireEncryption(): void {
  if (!safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) {
    throw new Error('系统加密不可用')
  }
}

function decryptWebhook(store: Store): string {
  requireEncryption()
  const encrypted = store.settings.get<string>(ENCRYPTED_KEY)
  const url = encrypted && safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
  if (!url || !isValidWebhook(url)) throw new Error('无法读取 Webhook 地址')
  return url
}

function clearPushTest(store: Store): void {
  store.settings.set(LAST_AT_KEY, null)
  store.settings.set(LAST_ERROR_KEY, '')
}

/** Called within the settings transaction. A failed read-back rolls back all writes. */
function replaceWebhook(store: Store, url: string): void {
  if (url) {
    requireEncryption()
    store.settings.set(ENCRYPTED_KEY, safeStorage.encryptString(url).toString('base64'))
    if (decryptWebhook(store) !== url) throw new Error('Webhook 地址校验失败')
  } else {
    store.settings.set(ENCRYPTED_KEY, '')
  }
  store.settings.set(LEGACY_KEY, '')
  // Older builds could persist a raw server response containing the entire URL.
  if (store.settings.get('push.lastError')) store.settings.set('push.lastError', '')
  clearPushTest(store)
}

/** Migrate on startup and retry on the next read. Never send from the plaintext fallback. */
export function migrateWebhook(store: Store): boolean {
  if (!store.settings.get(LEGACY_KEY) && !store.settings.get('push.lastError')) return true
  try {
    store.transaction(() => {
      const legacy = store.settings.get<string>(LEGACY_KEY)
      if (legacy) replaceWebhook(store, legacy.trim())
      else store.settings.set('push.lastError', '')
    })
    return true
  } catch {
    return false
  }
}

function loadConfig(store: Store): { config: PushConfig; credentialError?: string } {
  const raw = store.settings.get<PushPlatform>(PLATFORM_KEY)
  const config: PushConfig = {
    enabled: store.settings.get<boolean>(ENABLED_KEY) === true,
    webhookUrl: '',
    platform: raw && PLATFORMS.includes(raw) ? raw : 'generic'
  }
  if (!migrateWebhook(store)) {
    return { config, credentialError: '旧地址加密迁移失败，原值仍在本机。已暂停发送，请解锁系统密钥后重试或替换地址。' }
  }
  if (store.settings.get(ENCRYPTED_KEY)) {
    try {
      config.webhookUrl = decryptWebhook(store)
    } catch {
      return { config, credentialError: '地址解密失败，已暂停发送。请解锁系统密钥后重试或替换地址。' }
    }
  }
  return { config }
}

/** For main-process delivery only. */
export function readPushConfig(store: Store): PushConfig {
  return loadConfig(store).config
}

// A locked keychain still permits identity checks on the exact saved ciphertext.
export function lockedWebhookIdentity(store: Store, platform: PushPlatform): string {
  const ciphertext = store.settings.get<string>(ENCRYPTED_KEY)
  return ciphertext && !store.settings.get(LEGACY_KEY)
    ? 'locked:' + createHash('sha256').update(JSON.stringify([platform, ciphertext])).digest('hex') : ''
}

export function readPushState(store: Store): PushState {
  const { config: { enabled, platform, webhookUrl }, credentialError } = loadConfig(store)
  const lastAt = store.settings.get<number>(LAST_AT_KEY)
  const lastError = store.settings.get<string>(LAST_ERROR_KEY)
  return {
    enabled,
    platform,
    hasWebhook: Boolean(webhookUrl || credentialError),
    ...(webhookUrl ? { maskedWebhook: createHash('sha256').update(webhookUrl).digest('hex').slice(0, 8) } : {}),
    ...(credentialError ? { credentialError } : {}),
    ...(lastAt ? { lastAt } : {}),
    ...(lastError ? { lastError } : {})
  }
}

/** Omit the URL to retain it. Clearing the credential requires an explicit empty string and disabled delivery. */
export function savePushConfig(
  store: Store,
  config: { enabled: boolean; platform: PushPlatform; webhookUrl?: string }
): { ok: boolean; error?: string } {
  const url = config.webhookUrl?.trim()
  if ((url && !isValidWebhook(url)) || (config.enabled && url === '')) {
    return { ok: false, error: '请填写有效的 http(s) Webhook 地址' }
  }
  try {
    return store.transaction(() => {
      if (url !== undefined) replaceWebhook(store, url)
      else if (config.enabled) {
        const current = loadConfig(store)
        if (!current.config.webhookUrl) return { ok: false, error: current.credentialError ?? '请填写 Webhook 地址' }
      }
      if (url === undefined && config.platform !== store.settings.get(PLATFORM_KEY)) clearPushTest(store)
      store.settings.set(ENABLED_KEY, config.enabled)
      store.settings.set(PLATFORM_KEY, config.platform)
      return { ok: true }
    })
  } catch {
    return { ok: false, error: '无法安全保存，原配置未变。请检查系统加密和本机存储后重试。' }
  }
}

export function isValidWebhook(url: string): boolean {
  if (!/^https?:\/\//i.test(url.trim())) return false
  try {
    const parsed = new URL(url)
    return !parsed.username && !parsed.password
  } catch {
    return false
  }
}

/** 生成推送正文；最多带三条速览，避免把整期简报搬进聊天窗口。 */
export function buildPushText(topicName: string, date: string, markdown: string, status: BriefStatus): string {
  const header = [`Meerkat · ${topicName} · ${date}`, status.notice].filter(Boolean).join('\n')
  if (status.noChange) return `${header}\n${EMPTY_BRIEF_HEADING}。`

  const lines = markdown.split('<details>', 1)[0]!.replace(/\r?\n +(?=\[)/g, ' ').split('\n')
  const start = lines.findIndex((l) => /^##\s*三句话速览/.test(l.trim()))
  const picked: string[] = []
  if (start >= 0) {
    for (let i = start + 1; i < lines.length && picked.length < 3; i++) {
      const line = lines[i]!.trim()
      if (/^##\s/.test(line) || line === '---') break
      if (!line) continue
      picked.push(line.replace(/^\d+[.)]\s*/, '').replace(/\*\*/g, ''))
    }
  }
  if (picked.length === 0) {
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || trimmed === status.notice || trimmed.startsWith('#') || trimmed.startsWith('>') || trimmed === '---') continue
      picked.push(trimmed.replace(/^[-*]\s*/, '').replace(/\*\*/g, ''))
      if (picked.length >= 3) break
    }
  }
  const body = picked.slice(0, 3).map((l) => `· ${l}`).join('\n')
  return `${header}\n${body || '今天这期简报已更新。'}\n\n打开 Meerkat 看完整简报。`
}

export function buildPushPayload(platform: PushPlatform, text: string): unknown {
  if (platform === 'feishu') return { msg_type: 'text', content: { text } }
  if (platform === 'slack') return { text }
  if (platform === 'discord') return { content: text }
  return { text }
}

function receipt(platform: PushPlatform, status: number, body: string): ChannelResult {
  const missing = { ok: false, unknown: true, error: '未获得可识别的渠道回执' }
  if (/^\s*</.test(body)) return missing
  if (platform === 'generic') return { ok: true }
  if (platform === 'slack') return body.trim() === 'ok' ? { ok: true } : missing
  if (platform === 'discord' && status === 204) return { ok: true }
  try {
    const data = JSON.parse(body)
    if (platform === 'discord') {
      return typeof data?.id === 'string' && /^\d+$/.test(data.id) ? { ok: true } : missing
    }
    const code = data?.code ?? data?.StatusCode
    if (!Number.isInteger(code)) return missing
    return code === 0 ? { ok: true } : { ok: false, error: `飞书拒绝请求（错误码 ${code}）` }
  } catch {
    return missing
  }
}

export async function sendPush(config: PushConfig, text: string): Promise<ChannelResult> {
  if (!isValidWebhook(config.webhookUrl)) return { ok: false, error: 'Webhook 地址无效' }
  try {
    const res = await fetch(config.webhookUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(buildPushPayload(config.platform, text)),
      signal: AbortSignal.timeout(15_000)
    })
    if (!res.ok) {
      await res.body?.cancel()
      const error = `渠道返回 HTTP ${res.status}`
      return res.status >= 500 || res.status === 408 ? { ok: false, unknown: true, error } : { ok: false, error }
    }
    return receipt(config.platform, res.status, await readBoundedText(res.body, 64 * 1024))
  } catch {
    return { ok: false, unknown: true, error: '推送中断或回执超限，无法确认渠道是否接受' }
  }
}
