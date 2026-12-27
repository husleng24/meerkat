import { useEffect, useState } from 'react'
import type { AuthStatusPayload } from '../lib/ipc-types'

const field = 'mt-1 block w-full rounded-lg border border-rule bg-white px-3 py-1.5 text-[12px] text-ink focus:border-accent'
const primary = 'rounded-lg bg-ink px-3 py-1.5 font-medium text-paper hover:opacity-90 disabled:opacity-40'
const secondary = 'rounded-lg border border-rule px-3 py-1.5 text-ink-2 hover:border-accent hover:text-ink disabled:opacity-40'
const syncNote = '简报和设置不会跨设备同步。'

function notice(status: AuthStatusPayload): string {
  return status.error ?? (status.signedIn ? '' : status.message ?? '')
}

export function AccountPanel(): React.JSX.Element {
  const [status, setStatus] = useState<AuthStatusPayload | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [url, setUrl] = useState('')
  const [anonKey, setAnonKey] = useState('')
  const [configOpen, setConfigOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const api = window.meerkat?.auth
    if (!api) return
    let current = true
    let changed = false
    void Promise.all([api.status(), api.config()]).then(([s, config]) => {
      if (!current) return
      setUrl(config.url)
      // OAuth may have completed while the initial snapshot was in flight.
      if (changed) return
      setStatus(s)
      setMsg(notice(s))
    }).catch(() => {
      if (current && !changed) setMsg('无法读取账号设置，请重新打开设置。')
    })
    const off = api.onChanged((s) => {
      changed = true
      setStatus(s)
      setMsg(notice(s))
    })
    return () => {
      current = false
      off()
    }
  }, [])

  const run = async (fn: () => Promise<AuthStatusPayload>): Promise<void> => {
    setBusy(true)
    setMsg('')
    try {
      const r = await fn()
      setStatus(r)
      setMsg(notice(r))
      if (r.ok) setPassword('')
    } catch {
      setMsg('账号操作失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  const saveConfig = async (): Promise<void> => {
    const api = window.meerkat?.auth
    if (!api) return
    setBusy(true)
    setMsg('')
    try {
      const r = await api.setConfig({ url, key: anonKey })
      if (!r.ok || !r.configured) {
        setMsg(r.error ?? '连接设置未保存，请重试。')
        return
      }
      setStatus(r)
      setConfigOpen(false)
      setAnonKey('')
      setPassword('')
      setMsg(notice(r))
    } catch {
      setMsg('无法保存连接，请重试。')
    } finally {
      setBusy(false)
    }
  }

  if (!window.meerkat?.auth) return <p className="text-[12px] text-ink-2">请在桌面应用中管理账号。</p>
  if (!status) return <p className="text-[12px] text-ink-2" role="status">{msg || '检查登录状态…'}</p>

  if (status.signedIn && status.user) {
    return (
      <div className="card px-5 py-4 text-[12px]">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-[13px] font-semibold text-accent">
            {status.user.email.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{status.user.email}</p>
            <p className="mt-0.5 text-[11.5px] text-ink-2">
              {status.user.provider === 'github' ? 'GitHub' : '邮箱'}已登录 · 登录信息已在本机加密
            </p>
          </div>
          <button
            disabled={busy}
            onClick={() => void run(() => window.meerkat!.auth!.signOut())}
            className={secondary + ' ml-auto shrink-0'}
          >
            退出登录
          </button>
        </div>
        <p className="mt-3 text-ink-2">{syncNote}</p>
        {msg && !busy && <p role="status" className="mt-2 text-ink-2">{msg}</p>}
      </div>
    )
  }

  return (
    <div className="card px-5 py-4 text-[12px]">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-ink-2">本地使用无需登录，{syncNote}</p>
        <button
          aria-expanded={configOpen}
          disabled={busy}
          onClick={() => { setConfigOpen(!configOpen); setMsg('') }}
          className="ml-auto shrink-0 rounded-lg px-2 py-1.5 font-medium text-accent hover:bg-accent-soft"
        >
          {configOpen ? '收起配置' : status.configured ? '连接设置' : '配置 Supabase'}
        </button>
      </div>

      {configOpen ? (
        <div className="mt-3 grid gap-3 border-t border-rule pt-3 text-ink-2">
          <label>
            Supabase 项目 URL
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://xxxx.supabase.co"
              className={field}
            />
          </label>
          <label>
            公开密钥（anon key）
            <input
              type="password"
              value={anonKey}
              onChange={(e) => setAnonKey(e.target.value)}
              placeholder={status.configured ? '已保存，更改连接时请重新填写' : 'Supabase anon key'}
              autoComplete="off"
              className={field}
            />
          </label>
          <p className="text-[11.5px] leading-5">
            如需 GitHub 登录，请在 Supabase 启用 GitHub，并将 <code className="break-all">meerkat://auth/callback</code> 加入 Redirect URLs。
          </p>
          <button
            onClick={() => void saveConfig()}
            disabled={busy || !url.trim() || !anonKey.trim()}
            className={primary + ' justify-self-start'}
          >
            {status.configured ? '保存连接' : '连接并保存'}
          </button>
        </div>
      ) : status.configured && (
        <div className="mt-3 grid gap-3 text-ink-2">
          <label>
            邮箱
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className={field}
            />
          </label>
          <label>
            密码
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="注册时至少 8 位"
              autoComplete="current-password"
              className={field}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void run(() => window.meerkat!.auth!.signIn({ email, password }))}
              disabled={busy || !email.trim() || !password}
              className={primary}
            >
              登录
            </button>
            <button
              onClick={() => void run(() => window.meerkat!.auth!.signUp({ email, password }))}
              disabled={busy || !email.trim() || password.length < 8}
              className={secondary}
            >
              注册
            </button>
            <button
              onClick={() => void run(() => window.meerkat!.auth!.github())}
              disabled={busy}
              className={secondary}
            >
              使用 GitHub 登录
            </button>
          </div>
        </div>
      )}
      {msg && <p role="status" className="mt-2 text-ink-2">{msg}</p>}
    </div>
  )
}
