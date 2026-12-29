import { useCallback, useEffect, useMemo, useState } from 'react'
import sampleMd from '../assets/brief-sample.md?raw'
import { briefDay } from '../../../app/brief-identity'
import type { ReportIds } from '../../../app/brief-cards'
import { parseBrief, type ParsedBrief } from '../lib/parseBrief'
import { compareBriefs, type BriefComparison } from './compareBriefs'
import type { BriefPayload } from './ipc-types'
import { isBrowserPreview } from './browserPreview'

export interface BriefData {
  brief: ParsedBrief | null
  raw: string
  loading: boolean
  loadError: string
  /** 区分同一主题同一天的多次成稿。 */
  revision: string
  /** 数据来源：真实 IPC 还是内置样例（用于界面标注） */
  origin: 'ipc' | 'sample'
  /** Live report identities, empty in preview mode. */
  urlToIds: ReportIds
  /** 这期简报自己的日期；无变化页不能拿“今天”冒充历史 */
  date: string
  period: 'history' | 'today' | 'latest'
  kind: BriefPayload['kind'] | undefined
  /** 这期引用的条目证据；旧简报没有 */
  trace: BriefPayload['trace']
  latestCollection: BriefPayload['latestCollection']
  /** 与上一期的对比；首期或没有上一期时为 null */
  comparison: BriefComparison | null
  /** 上一期的日期，界面上写作「和 10-28 比」 */
  previousDate: string
  /** 重新拉取（定时任务完成后调用） */
  reload: () => void
}

interface ReadResult {
  topicId?: string
  date?: string | null
  payload: BriefPayload | null
  error: string
}

const emptyIds: ReportIds = {}

/** 正文、证据、映射和对照稿必须同时生效，切换主题或日期后不再暴露旧数据。 */
export function useBriefData(date?: string | null, topicId?: string): BriefData {
  const [result, setResult] = useState<ReadResult | null>(null)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  const preview = isBrowserPreview()

  useEffect(() => {
    let cancelled = false
    if (preview) return
    const load = async (): Promise<void> => {
      try {
        const api = window.meerkat
        const payload = date
          ? await api?.briefByDate?.(date, topicId)
          : await api?.briefLatest?.(topicId)
        if (payload === undefined) throw new Error('简报接口不可用')
        if (!cancelled) setResult({ topicId, date, payload, error: '' })
      } catch {
        if (!cancelled) setResult({ topicId, date, payload: null, error: '简报加载失败' })
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [tick, date, topicId, preview])

  // 定时任务跑完后主进程会推事件，这里订阅一次
  useEffect(() => {
    const api = window.meerkat
    const stopBrief = api?.onBriefUpdated?.(reload)
    // A collection can finish even when no new edition is published.
    const stopCollection = date ? undefined : api?.sources?.onUpdated?.(reload)
    return () => { stopBrief?.(); stopCollection?.() }
  }, [date, reload])

  const current = result && result.topicId === topicId && result.date === date ? result : null
  const payload = current?.payload
  const raw = preview ? sampleMd : payload?.markdown ?? ''
  const previous = payload?.previous
  const brief = useMemo(() => (raw ? parseBrief(raw) : null), [raw])

  // 两期都在才算对比；样例数据没有上一期，所以浏览器预览里这块是隐藏的
  const comparison = useMemo(() => {
    if (!brief || !previous) return null
    return compareBriefs(brief, parseBrief(previous.markdown))
  }, [brief, previous])

  return {
    brief,
    raw,
    date: payload?.date ?? date ?? '',
    period: date ? 'history' : payload?.date === briefDay(Date.now()).date ? 'today' : 'latest',
    kind: payload?.kind,
    loading: !preview && !current,
    loadError: current?.error ?? '',
    revision: payload?.revision ?? JSON.stringify([topicId, date]),
    origin: preview ? 'sample' : 'ipc',
    urlToIds: payload?.urlToIds ?? emptyIds,
    trace: payload?.trace,
    latestCollection: date ? undefined : payload?.latestCollection,
    comparison,
    previousDate: previous?.date ?? '',
    reload
  }
}
