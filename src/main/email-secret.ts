import { createHash } from 'node:crypto'
import { app, safeStorage } from 'electron'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../core/ports/store'

export const SMTP_PASSWORD_VERSION = 'email.passwordVersion'

// Two fixed slots bound disk use across interrupted saves. The digest prevents a restored
// database from selecting a newer password that happens to occupy the same slot.
function path(version?: string): string {
  const dir = app.getPath('userData')
  if (version === undefined) return join(dir, 'secret-smtp.bin')
  if (!/^[ab]:[a-f0-9]{64}$/.test(version)) throw new Error('密码版本无效')
  return join(dir, 'secret-smtp-' + version[0] + '.bin')
}

function canEncrypt(): boolean {
  return safeStorage.isEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')
}

function digest(encrypted: Buffer): string {
  return createHash('sha256').update(encrypted).digest('hex')
}

function read(version?: string): Buffer {
  const encrypted = readFileSync(path(version))
  if (version && digest(encrypted) !== version.slice(2)) throw new Error('密码版本不匹配')
  return encrypted
}

export function hasSmtpPassword(store: Store): boolean {
  try {
    return read(store.settings.get<string>(SMTP_PASSWORD_VERSION)).length > 0
  } catch {
    return false
  }
}

export function getSmtpPassword(store: Store): string {
  try {
    const encrypted = read(store.settings.get<string>(SMTP_PASSWORD_VERSION))
    if (!canEncrypt()) return ''
    return safeStorage.decryptString(encrypted).trim()
  } catch {
    return ''
  }
}

/** Stage a verified file. Only the configuration transaction can activate its version. */
export function setSmtpPassword(raw: string, current?: string): { ok: boolean; version?: string; error?: string } {
  let version: string | undefined
  try {
    if (!canEncrypt()) return { ok: false, error: '系统加密不可用，无法安全保存 SMTP 密码' }
    const encrypted = safeStorage.encryptString(raw.trim())
    mkdirSync(app.getPath('userData'), { recursive: true })
    version = (current?.startsWith('a:') ? 'b:' : 'a:') + digest(encrypted)
    writeFileSync(path(version), encrypted, { mode: 0o600 })
    if (safeStorage.decryptString(read(version)) !== raw.trim()) throw new Error('密码校验失败')
    return { ok: true, version }
  } catch {
    if (version) clearSmtpPassword(version)
    return { ok: false, error: '无法保存 SMTP 密码，请检查系统加密和本机存储。' }
  }
}

export function clearSmtpPassword(version?: string): void {
  try {
    rmSync(path(version), { force: true })
  } catch {
    // An inactive slot cannot be selected by the current configuration.
  }
}
