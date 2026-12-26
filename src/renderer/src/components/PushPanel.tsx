import { useEffect, useState } from 'react'
import type { PushPlatform, PushStatePayload } from '../lib/ipc-types'

const LABELS: Record<PushPlatform, string> = {
  feishu: '飞书',
  slack: 'Slack',
  discord: 'Discord',
  generic: '通用 Webhook'
}

export function PushPanel(): React.JSX.Element {
  const [enabled, setEnabled] = useState(false)
  const [url, setUrl] = useState('')
  const [platform, setPlatform] = useState<PushPlatform>('feishu')
  const [state, setState] = useState<PushStatePayload | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const api = window.meerkat?.push

  function load(s: PushStatePayload): void {
    setState(s)
    setEnabled(s.enabled)
    setPlatform(s.platform)
    setUrl('')
  }

  useEffect(() => {
    if (!api) return
    let disposed = false
    void api.get().then((s) => {
      if (!disposed) load(s)
    }).catch(() => {
      if (!disposed) setMsg('推送配置读取失败，请重试')
    })
    return () => { disposed = true }
  }, [api])

  const run = async (action: 'save' | 'test' | 'clear' | 'retry' | 'detect'): Promise<void> => {
    if (!api || busy) return
    setBusy(true)
    setMsg('')
    try {
      if (action === 'retry') {
        load(await api.get())
        return
      }
      if (action === 'detect') {
        setPlatform((await api.detect(url.trim())).platform)
        return
      }
      const result = await api.set(action === 'clear'
        ? { enabled: false, platform, webhookUrl: '' }
        : { enabled, platform, ...(url.trim() ? { webhookUrl: url.trim() } : {}) })
      if (!result.ok) {
        setMsg(result.error ?? '保存失败')
        return
      }
      setUrl('')
      if (action === 'test') {
        const sent = await api.test()
        setMsg(sent.ok ? '渠道已接受测试消息' : (sent.error ?? '未确认测试结果'))
      } else {
        setMsg(action === 'clear' ? '地址已清除，推送已关闭' : '已保存')
      }
      load(await api.get())
    } catch {
      setMsg('操作未能确认，请重新读取配置后核对')
    } finally {
      setBusy(false)
    }
  }

  const button = 'rounded-lg border border-cream px-2.5 py-1 text-[11px] text-ink-2 hover:border-accent disabled:opacity-40'
  return (
    <div className="card px-5 py-4 text-[12px]">
      <fieldset disabled={busy || !state}>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span className="font-medium text-ink">定时简报完成后通过 Webhook 发送摘要</span>
        </label>
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
          地址含凭据，使用系统加密保存在本机。建议使用 HTTPS，HTTP 会明文传输地址和摘要。
          {state?.maskedWebhook && <> 已保存地址的指纹为 {state.maskedWebhook}。</>}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_120px]">
          <input
            type="password"
            autoComplete="new-password"
            aria-label="Webhook 地址"
            maxLength={2000}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={state?.hasWebhook ? '留空保留地址，填写新地址可替换' : '粘贴 Webhook 地址'}
            className="min-w-0 rounded-lg border border-cream bg-white px-3 py-1.5 text-[11.5px] outline-none focus:border-accent"
          />
          <select
            aria-label="推送平台"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as PushPlatform)}
            className="rounded-lg border border-cream bg-white px-2 py-1.5 text-[11.5px] outline-none focus:border-accent"
          >
            {(Object.keys(LABELS) as PushPlatform[]).map((p) => (
              <option key={p} value={p}>{LABELS[p]}</option>
            ))}
          </select>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {url.trim() && <button onClick={() => void run('detect')} className={button}>识别平台</button>}
          <button onClick={() => void run('save')} className={button}>保存</button>
          <button
            onClick={() => void run('test')}
            disabled={!url.trim() && !state?.maskedWebhook}
            className="rounded-lg bg-ink px-2.5 py-1 text-[11px] text-paper disabled:opacity-40"
          >
            保存并发送测试
          </button>
          {state?.hasWebhook && (
            <button
              onClick={() => { if (window.confirm('清除本机保存的地址并关闭推送？')) void run('clear') }}
              className={button}
            >
              清除地址
            </button>
          )}
        </div>
      </fieldset>
      {state?.credentialError && <p role="alert" className="mt-2 text-[11px] text-alert">{state.credentialError}</p>}
      {(state?.credentialError || (!state && msg)) && (
        <button disabled={busy} onClick={() => void run('retry')} className={button}>重新读取配置</button>
      )}
      {msg && <p role="status" className="mt-2 text-[11px] text-ink-2">{msg}</p>}
      {state?.lastAt && (
        <p className="mt-2 text-[10.5px] text-ink-3">
          上次测试 {new Date(state.lastAt).toLocaleString('zh-CN')}
          {state.lastError ? ' · ' + state.lastError : ' · 渠道已接受'}
        </p>
      )}
    </div>
  )
}
