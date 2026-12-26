import { useEffect, useState } from 'react'
import type { DeliveryState, DeliverySummary } from '../../../core/domain/delivery'

const captions: Record<DeliveryState, string> = {
  pending: '待发送', sending: '等待回执', accepted: '渠道已接受', failed: '发送失败', unknown: '结果未知', skipped: '已跳过'
}

function useDeliveries() {
  const api = window.meerkat?.deliveries
  const [rows, setRows] = useState<DeliverySummary[]>([])
  const [message, setMessage] = useState('')
  const refresh = async () => {
    try {
      if (api) setRows(await api.list())
    } catch {
      setMessage('无法读取交付记录，请重新检查')
    }
  }
  useEffect(() => {
    void refresh()
    return window.meerkat?.onBriefUpdated?.(refresh)
  }, [api])
  const sending = rows.some(r => r.state === 'sending')
  useEffect(() => {
    if (!sending) return
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [sending])
  return { api, rows, message, setMessage, refresh }
}

const needsAttention = (row: DeliverySummary) => ['failed', 'pending', 'unknown'].includes(row.state)

export function DeliveryNotice({ topicId, onOpen }: { topicId: string; onOpen: () => void }) {
  const { rows } = useDeliveries()
  const pending = rows.filter(r => r.topicId === topicId && needsAttention(r))
  if (!pending.length) return null
  return (
    <div className="mx-auto max-w-[780px] px-9 pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
        <span>简报已生成 · {pending.length} 条外发待处理 · 最近一期 {pending[0].date} {captions[pending[0].state]}</span>
        <button className="text-accent" onClick={onOpen}>查看交付记录</button>
      </div>
    </div>
  )
}

export function DeliveryPanel(): React.JSX.Element | null {
  const { api, rows, message, setMessage, refresh } = useDeliveries()
  const [limit, setLimit] = useState(6)
  const [busy, setBusy] = useState(false)
  const [exceptions, setExceptions] = useState(false)
  if (!api) return null

  const retry = async (row: DeliverySummary) => {
    if (busy) return
    const confirmDuplicate = row.state === 'unknown'
    if (confirmDuplicate && !window.confirm('原请求可能已经被渠道接受。请先检查收件渠道，继续补发可能产生重复消息。仍要发送原期摘要吗？')) return
    setBusy(true)
    setMessage('')
    try {
      const result = await api.retry({ id: row.id, attempt: row.attempt, confirmDuplicate })
      setMessage(result.ok ? '渠道已接受原期摘要' : result.error ?? '请检查交付状态')
    } catch {
      setMessage('未能确认补发结果，请先核对渠道')
    } finally {
      await refresh()
      setBusy(false)
    }
  }
  const attention = rows.filter(needsAttention)
  const visible = exceptions ? attention : rows
  return (
    <div className="card mb-3 px-5 py-4 text-[12px]">
      <div className="flex items-center gap-3">
        <h3 className="mr-auto font-medium text-ink">定时简报交付记录</h3>
        <button className="text-accent" onClick={() => setExceptions(!exceptions)}>{exceptions ? '查看全部' : '待处理 ' + attention.length}</button>
        <button className="text-ink-2" onClick={() => void refresh()}>刷新</button>
      </div>
      <p className="my-2 text-[11px] text-ink-3">每个主题和渠道保留最近 90 期。渠道接受后，仍需在收件端确认。手动采集和测试不计入。</p>
      {visible.slice(0, limit).map(row => {
        const pending = ['pending', 'failed', 'unknown'].includes(row.state)
        return (
          <div key={row.id} className="flex items-center gap-3 border-t border-cream py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-ink">{row.topicName} · {row.date} · {row.channel === 'push' ? 'Webhook' : '邮件'}</div>
              <div className="text-[11px] text-ink-3">本地已生成 · 版本 {row.revision.slice(0, 8)} · {row.attempt} 次尝试 · {new Date(row.updatedAt).toLocaleString('zh-CN')}</div>
              {row.reason && <p className="text-ink-2">{row.reason}</p>}
            </div>
            <span className={pending ? 'text-accent' : 'text-ink-2'}>{captions[row.state]}</span>
            {pending && <button disabled={busy} className="rounded-lg border border-cream px-2 py-1 font-medium text-accent disabled:opacity-50" onClick={() => void retry(row)}>
              {row.state === 'pending' ? '发送原期' : row.state === 'unknown' ? '核对后补发' : '补发'}
            </button>}
          </div>
        )
      })}
      {!visible.length && <p className="text-ink-3">{exceptions ? '暂无待处理记录' : '暂无定时简报记录'}</p>}
      {visible.length > limit && <button className="text-accent" onClick={() => setLimit(limit + 10)}>查看更多记录</button>}
      {message && <p role="status" className="mt-2 text-ink-2">{message}</p>}
    </div>
  )
}
