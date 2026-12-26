import { useEffect, useState } from 'react'
import type { EmailConfigPayload, EmailStatePayload } from '../lib/ipc-types'

/** SMTP 邮件摘要配置。密码只在保存时传一次，回读只给 hasPassword。 */
export function EmailPanel(): React.JSX.Element {
  const [config, setConfig] = useState<EmailConfigPayload>({
    enabled: false,
    host: '',
    port: 587,
    secure: false,
    user: '',
    from: '',
    to: ''
  })
  const [password, setPassword] = useState('')
  const [state, setState] = useState<EmailStatePayload | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const api = window.meerkat?.email

  const load = (s: EmailStatePayload) => {
    setState(s)
    setConfig({ enabled: s.enabled, host: s.host, port: s.port, secure: s.secure, user: s.user, from: s.from, to: s.to })
  }

  useEffect(() => {
    if (!api) return
    let disposed = false
    void api.get().then(s => {
      if (!disposed) load(s)
    }).catch(() => {
      if (!disposed) setMsg('读取邮件配置失败，请重新打开设置。')
    })
    return () => { disposed = true }
  }, [api])

  const update = <K extends keyof EmailConfigPayload>(key: K, value: EmailConfigPayload[K]): void => {
    setMsg('')
    setConfig((prev) => ({ ...prev, [key]: value }))
  }

  const run = async (action: 'save' | 'test'): Promise<void> => {
    if (!api || busy || !state) return
    setBusy(action)
    setMsg('')
    try {
      const saved = await api.set({ ...config, ...(password ? { password } : {}) })
      if (!saved.ok) {
        setMsg(saved.error ?? '保存失败')
        return
      }
      setPassword('')
      if (action === 'test') {
        const r = await api.test()
        setMsg(r.ok ? 'SMTP 已接受测试邮件' : (r.error ?? '无法确认发送结果'))
      } else {
        setMsg('已保存')
      }
      load(await api.get())
    } catch {
      setMsg('未能确认结果，请重新打开设置核对。')
    } finally {
      setBusy(null)
    }
  }

  return (
    <fieldset disabled={!!busy || !state} className="card min-w-0 px-5 py-4 text-[12px]">
      <label className="flex cursor-pointer items-center gap-2">
        <input type="checkbox" checked={config.enabled} onChange={(e) => update('enabled', e.target.checked)} />
        <span className="font-medium text-ink">定时简报完成后发送邮件</span>
      </label>
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-3">
        使用自己的 SMTP 服务器，密码经系统加密保存在本机。通常 465 端口用直接 TLS，587 端口用 STARTTLS。不支持明文发送。
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_100px_auto]">
        <input
          value={config.host}
          onChange={(e) => update('host', e.target.value)}
          placeholder="SMTP 主机，例如 smtp.gmail.com"
          className="rounded-lg border border-cream bg-white px-3 py-1.5 text-[11.5px] outline-none focus:border-accent"
        />
        <input
          type="number"
          min={1}
          max={65535}
          value={config.port}
          onChange={(e) => update('port', Number(e.target.value))}
          placeholder="587"
          className="rounded-lg border border-cream bg-white px-3 py-1.5 text-[11.5px] outline-none focus:border-accent"
        />
        <label className="flex items-center gap-1.5 text-[10.5px] text-ink-2">
          <input type="checkbox" checked={config.secure} onChange={(e) => update('secure', e.target.checked)} />
          直接 TLS（465）
        </label>
      </div>

      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <input
          value={config.user}
          onChange={(e) => update('user', e.target.value)}
          placeholder="SMTP 用户名"
          className="rounded-lg border border-cream bg-white px-3 py-1.5 text-[11.5px] outline-none focus:border-accent"
        />
        <input
          type="password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setMsg('') }}
          placeholder={state?.hasPassword ? '密码已保存，留空不修改' : 'SMTP 密码 / 授权码'}
          className="rounded-lg border border-cream bg-white px-3 py-1.5 text-[11.5px] outline-none focus:border-accent"
        />
      </div>

      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <input
          value={config.from}
          onChange={(e) => update('from', e.target.value)}
          placeholder="发件人（留空用 SMTP 用户名）"
          className="rounded-lg border border-cream bg-white px-3 py-1.5 text-[11.5px] outline-none focus:border-accent"
        />
        <input
          value={config.to}
          onChange={(e) => update('to', e.target.value)}
          placeholder="单个收件人邮箱，不含姓名"
          className="rounded-lg border border-cream bg-white px-3 py-1.5 text-[11.5px] outline-none focus:border-accent"
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          onClick={() => void run('save')}
          className="rounded-lg border border-cream px-2.5 py-1 text-[11px] text-ink-2 hover:border-accent"
        >
          保存
        </button>
        <button
          onClick={() => void run('test')}
          disabled={!config.host.trim() || !config.to.trim()}
          className="rounded-lg bg-ink px-2.5 py-1 text-[11px] text-paper disabled:opacity-40"
        >
          {busy === 'test' ? '发送中…' : '保存并发送测试邮件'}
        </button>
        {msg && <span className="text-[10.5px] text-ink-3">{msg}</span>}
      </div>

      {!busy && !password && state?.lastAt && Object.entries(config).every(([k,v]) => state[k as keyof EmailConfigPayload] === v) && (
        <p className="mt-2 text-[10.5px] text-ink-3">
          上次测试：{new Date(state.lastAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}
          {state.lastError ? ` · ${state.lastError}` : ' · SMTP 已接受'}
        </p>
      )}
    </fieldset>
  )
}
