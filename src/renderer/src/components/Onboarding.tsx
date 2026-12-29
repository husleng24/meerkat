import { DataDisclosure } from './DataDisclosure'
import { useEffect, useState } from 'react'
import { ONBOARDING_DIRECTIONS } from '../../../app/onboarding'
import { EMPTY_BRIEF_HEADING } from '../../../app/no-change'
import type { OnboardingStatusPayload, RunNowPayload } from '../lib/ipc-types'

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent)

type Phase = 'choose' | 'running' | 'done' | 'error'

interface Props {
  mode: 'first-run' | 'replay'
  sourcePreviews: OnboardingStatusPayload['sourcePreviews'] | null
  onPickTopic: (id: string) => void
  startRun: (topicId: string) => Promise<RunNowPayload>
  complete: (input: { skipped: true }) => Promise<boolean>
  onDone: (target?: 'sources' | 'custom') => void
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Viewing an example never completes onboarding or starts a collection. */
export function Onboarding({
  mode,
  sourcePreviews,
  onPickTopic,
  startRun,
  complete,
  onDone
}: Props): React.JSX.Element {
  const [picked, setPicked] = useState(ONBOARDING_DIRECTIONS[0]!)
  const count = sourcePreviews?.[picked.id]?.count ?? 0
  const [phase, setPhase] = useState<Phase>('choose')
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<RunNowPayload | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [progress, setProgress] = useState<{
    done: number
    total: number
    name: string
    ok: boolean
  } | null>(null)
  const replay = mode === 'replay'

  useEffect(() => {
    const off = window.meerkat?.onRunProgress?.((p) => {
      // 只认本轮主题；定时任务或其他主题的进度不能混进来
      if (p.topicId && p.topicId !== picked.id) return
      setProgress({ done: p.done, total: p.total, name: p.name, ok: p.ok })
    })
    return off
  }, [picked.id])

  useEffect(() => {
    if (phase !== 'running') return
    setElapsed(0)
    const started = Date.now()
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000))
    }, 1000)
    return () => clearInterval(timer)
  }, [phase])

  const run = async (): Promise<void> => {
    if (busy) return
    if (replay) {
      onDone()
      return
    }
    if (count === 0) return

    setBusy(true)
    setCancelling(false)
    setError('')
    setProgress(null)
    setPhase('running')
    try {
      const res = await startRun(picked.id)
      if (!res.ok) {
        if (res.error === '已取消') {
          setPhase('choose')
          return
        }
        throw new Error(res.error ?? '生成第一份简报时出错了')
      }
      onPickTopic(picked.id)
      setResult(res)
      setPhase('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setPhase('error')
    } finally {
      setCancelling(false)
      setBusy(false)
    }
  }

  const skip = async (target?: 'custom'): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      await complete({ skipped: true })
    } finally {
      setBusy(false)
      onDone(target ?? (count === 0 ? 'sources' : undefined))
    }
  }

  const cancel = async (): Promise<void> => {
    if (cancelling) return
    setCancelling(true)
    try {
      await window.meerkat?.cancelRun?.()
    } catch {
      /* 取消失败就让本轮自然结束；startRun 的结果会决定下一步 */
    }
  }

  const degraded = result?.degraded === true
  const failedSources =
    result && typeof result.nSources === 'number' && typeof result.nOk === 'number'
      ? Math.max(0, result.nSources - result.nOk)
      : 0
  const hasLinkCheck = typeof result?.linkTotal === 'number' && result.linkTotal > 0
  const kind = result?.briefKind
  const empty = kind === 'no-change' || (kind === undefined && result?.noChange === true && !result.notice && failedSources === 0)
  const outcome = result?.keptExisting ? '已保留当天已有的简报'
    : empty ? EMPTY_BRIEF_HEADING
    : kind === 'incomplete' ? '检查不完整'
    : kind === 'preview' ? '本次结果仅供本地预览'
    : kind === 'short' ? '已生成本地简讯'
    : kind === 'aggregate' ? '第一份简报好了 · 仅聚合'
    : '第一份简报好了'
  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0

  return (
    <div className="relative flex h-full flex-col overflow-y-auto overflow-x-hidden bg-paper">
      {IS_MAC && <div className="app-drag-strip" aria-hidden="true" />}
      <div className="lumen-glow" />

      <main
        className={`relative z-10 mx-auto flex w-full max-w-[728px] flex-1 flex-col px-6 pb-6 [@media(max-height:620px)]:pb-3 ${
          IS_MAC ? 'pt-12' : 'pt-6 [@media(max-height:620px)]:pt-3'
        }`}
      >
        <div className={phase === 'choose' ? '' : 'w-full max-w-[620px]'}>
          <div className="flex items-center gap-3">
            <img src="./icon-meerkat-64.png" alt="" className="h-10 w-10 rounded-[10px]" />
            <div>
              <div className="text-[17px] font-bold leading-none text-ink">Meerkat</div>
              <div className="mt-1 text-[11px] text-ink-3">只留真正变了的那几条</div>
            </div>
          </div>

          {phase === 'choose' && (
            <>
              <h1 id="onboarding-title" className="mt-6 text-[25px] font-bold leading-snug tracking-tight [@media(max-height:620px)]:mt-3">
                从每日简报开始，跟踪你在意的变化
              </h1>
              <p className="mt-2 text-[13px] leading-6 text-ink-2">
                无需密钥即可阅读标题和原文、跟踪进展、记录判断。接入模型后可生成三句话速览和解读。
              </p>
              <details aria-label="本地示例" className="mt-3 rounded-xl border border-rule bg-white px-4 py-3 text-[13px] [@media(max-height:620px)]:py-1.5">
                <summary className="cursor-pointer font-medium text-accent">查看本地示例 · 从进展到判断</summary>
                <div className="mt-3 space-y-1 border-t border-rule pt-3 leading-6 text-ink-2">
                  <p className="text-[11.5px] text-ink-3">虚构示例 · 不联网、不保存</p>
                  <p className="font-semibold text-ink">青禾笔记 2.1 正式发布，离线编辑结束测试</p>
                  <p>发布说明只提到桌面版，手机版仍待核实。</p>
                  <p>我的判断 · 继续等，确认手机版也支持后再让团队切换。</p>
                </div>
              </details>

              {replay && (
                <p className="mt-3 text-[12px] text-ink-2">
                  这是引导预览，不会创建主题、修改设置或启动采集。
                </p>
              )}

              <section className="mt-5 [@media(max-height:620px)]:mt-2" aria-labelledby="directions-title">
                <div className="flex items-center justify-between">
                  <h2 id="directions-title" className="text-[14px] font-semibold">先盯哪个方向？</h2>
                  {!replay && (
                    <button type="button" onClick={() => void skip('custom')} disabled={busy}
                      className="text-[12px] text-accent hover:underline disabled:opacity-40">
                      自定义主题
                    </button>
                  )}
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {ONBOARDING_DIRECTIONS.map((d) => {
                    const on = picked.id === d.id
                    const preview = sourcePreviews?.[d.id]
                    return (
                      <button
                        key={d.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setPicked(d)}
                        disabled={busy}
                        className={[
                          'relative flex min-h-[86px] min-w-0 flex-col items-start rounded-xl border px-4 py-2.5 text-left transition-colors disabled:opacity-60',
                          '[@media(max-height:620px)]:min-h-0 [@media(max-height:620px)]:py-1.5',
                          on
                            ? 'border-accent bg-[#f7f8ff]'
                            : 'border-rule bg-white hover:border-accent/40'
                        ].join(' ')}
                      >
                        <span
                          aria-hidden="true"
                          className={[
                            'absolute right-3.5 top-3.5 grid h-[18px] w-[18px] place-items-center rounded-full border',
                            on ? 'border-accent bg-accent' : 'border-[#d7dce6] bg-white'
                          ].join(' ')}
                        >
                          {on && (
                            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                              <path
                                d="M2 5.2 4.1 7.3 8 3.2"
                                stroke="#fff"
                                strokeWidth="1.6"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          )}
                        </span>
                        <span className="text-[13.5px] font-semibold text-ink">{d.name}</span>
                        <span className="mt-1 text-[11.5px] leading-[1.5] text-ink-3">{d.desc}</span>
                        <span className="mt-auto max-w-full truncate pt-2.5 text-[11px] tabular-nums text-ink-2 [@media(max-height:620px)]:pt-0.5">
                          {preview ? [`${preview.count} 个源`, ...preview.examples].join(' · ') : '示例'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>

              <details className="mt-4 text-[11.5px] text-ink-2 [@media(max-height:620px)]:mt-2">
                <summary className="cursor-pointer leading-relaxed">
                  采集需要联网。检测到可用密钥且需要模型时，会自动将候选素材交给外部模型。查看数据去向
                </summary>
                <DataDisclosure />
              </details>

              <div className="mt-4 flex items-center gap-4 [@media(max-height:620px)]:mt-2">
                {!replay && (
                  <button
                    type="button"
                    onClick={() => void skip()}
                    disabled={busy}
                    className="text-[12.5px] text-ink-3 transition-colors hover:text-ink disabled:opacity-40"
                  >
                    {count === 0 ? '跳过，去添加源' : '跳过，先进入'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void run()}
                  aria-describedby="onboarding-action-hint"
                  disabled={busy || (!replay && count === 0)}
                  className="ml-auto h-11 rounded-[11px] bg-ink px-6 text-[13px] font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {replay ? '关闭预览' : '生成第一份简报'}
                </button>
              </div>
              <p id="onboarding-action-hint" className="mt-3 text-right text-[11px] text-ink-3 [@media(max-height:620px)]:mt-1">
                {replay
                  ? '回看模式：只展示，不写任何数据。'
                  : count === 0
                    ? '该方向没有可用源，请改选方向或先添加事实源。'
                    : '生成完成、跳过或自定义主题后，已有排程将恢复运行。'}
              </p>
            </>
          )}

          {phase === 'running' && (
            <>
              <h1 className="mt-9 text-[24px] font-bold leading-[1.35] tracking-[-0.02em] text-ink">
                正在生成第一份简报
              </h1>
              <p className="mt-3 text-[13.5px] leading-[1.75] text-ink-2">
                抓取「{picked.name}」的 {count} 个源，通常 1–2 分钟。可以最小化窗口，采集会在后台继续。
              </p>

              <div className="mt-7 rounded-[14px] border border-rule bg-white p-5">
                <div className="flex items-center gap-2.5">
                  <span className="h-[7px] w-[7px] rounded-full bg-accent" />
                  <span className="text-[12.5px] font-semibold text-ink">
                    {progress ? `正在抓取 ${progress.done}/${progress.total}` : '正在抓取公开信号源'}
                  </span>
                  <span className="ml-auto text-[11.5px] tabular-nums text-ink-3">
                    已用 {formatElapsed(elapsed)}
                  </span>
                </div>
                {progress && progress.total > 0 && (
                  <div
                    className="mt-3 h-[3px] overflow-hidden rounded-full bg-cream"
                    role="progressbar"
                    aria-label="采集进度"
                    aria-valuemin={0}
                    aria-valuemax={progress.total}
                    aria-valuenow={progress.done}
                  >
                    <div className="h-full rounded-full bg-accent" style={{ width: `${progressPct}%` }} />
                  </div>
                )}
                <p className="mt-3 text-[11.5px] leading-[1.7] text-ink-3">
                  {progress
                    ? progress.done >= progress.total
                      ? '源抓取完成，正在写成简报…'
                      : `正在抓取「${progress.name}」`
                    : '跑完这里会显示结果；也可以先关掉窗口，稍后再回来。'}
                </p>
              </div>

              <div className="mt-7 flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => void cancel()}
                  disabled={cancelling}
                  className="text-[12.5px] text-ink-3 transition-colors hover:text-ink disabled:opacity-40"
                >
                  {cancelling ? '取消中…' : '取消'}
                </button>
              </div>
            </>
          )}

          {phase === 'done' && (
            <>
              <h1 className="mt-9 text-[24px] font-bold leading-[1.35] tracking-[-0.02em] text-ink">
                {outcome}
              </h1>
              <p className="mt-3 text-[13.5px] leading-[1.75] text-ink-2">
                「{picked.name}」{result?.date && ` · ${result.date}`}
                {empty || kind === 'incomplete'
                  ? '。可在「今日」重新检查。'
                  : '。打开条目即可核对原文、记录判断或开启跟踪。'}
              </p>

              <div className="mt-7 rounded-[14px] border border-rule bg-white p-5">
                <div className="flex items-stretch">
                  <div className="flex-1">
                    <div className="text-[21px] font-bold leading-none tabular-nums text-ink">
                      {typeof result?.nOk === 'number' && typeof result?.nSources === 'number'
                        ? `${result.nOk}/${result.nSources}`
                        : '—'}
                    </div>
                    <div className="mt-1.5 text-[10.5px] text-ink-3">源成功</div>
                  </div>
                  <div className="flex-1 border-l border-rule pl-5">
                    <div className="text-[21px] font-bold leading-none tabular-nums text-ink">
                      {result?.nKept ?? 0}
                    </div>
                    <div className="mt-1.5 text-[10.5px] text-ink-3">条入库素材</div>
                  </div>
                  <div className="flex-1 border-l border-rule pl-5">
                    <div className="text-[21px] font-bold leading-none tabular-nums text-ink">
                      {hasLinkCheck ? `${result?.linkGood}/${result?.linkTotal}` : '—'}
                    </div>
                    <div className="mt-1.5 text-[10.5px] text-ink-3">链接校验</div>
                  </div>
                </div>

                {result?.notice && (
                  <p className="mt-4 rounded-[10px] bg-cream px-3 py-2.5 text-[11.5px] leading-[1.65] text-ink-2">
                    {result.notice}
                  </p>
                )}

                {!result?.notice && degraded && (kind === undefined || kind === 'aggregate') && (
                  <div className="mt-4 flex items-start gap-2.5 rounded-[10px] bg-cream px-3 py-2.5">
                    <span className="mt-0.5 inline-block rounded-[5px] bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold leading-[1.4] text-accent">
                      仅聚合
                    </span>
                    <p className="text-[11.5px] leading-[1.65] text-ink-2">
                      这次没接模型：先列标题、来源和链接。接上模型后，会写成三句话速览。
                    </p>
                  </div>
                )}

                {!result?.notice && failedSources > 0 && (
                  <p className="mt-3 text-[11.5px] leading-[1.65] text-ink-3">
                    {failedSources} 个源这次没成功，可在「设置」的「管理全部事实源」查看原因。
                  </p>
                )}
              </div>

              <div className="mt-7 flex items-center">
                <button
                  type="button"
                  onClick={() => onDone()}
                  className="ml-auto h-11 rounded-[11px] bg-ink px-6 text-[13px] font-semibold text-paper transition-opacity hover:opacity-90"
                >
                  {empty || kind === 'incomplete' ? '查看采集结果' : kind === 'preview' ? '查看本地预览' : '去读简报'}
                </button>
              </div>
            </>
          )}

          {phase === 'error' && (
            <>
              <h1 className="mt-9 text-[24px] font-bold leading-[1.35] tracking-[-0.02em] text-ink">
                这次没跑完
              </h1>
              <p className="mt-3 text-[13.5px] leading-[1.75] text-ink-2">
                采集过程中出错了。已经抓到的内容不会丢，可以重试；也可以先进入应用，之后在设置里再跑。
              </p>

              <div className="mt-7 rounded-[14px] border border-rule bg-white p-5">
                <div className="flex items-center gap-2.5">
                  <span className="h-[7px] w-[7px] rounded-full bg-alert" />
                  <span className="text-[12.5px] font-semibold text-alert">这次没有完成</span>
                </div>
                <p className="mt-3 text-[11.5px] leading-[1.7] text-ink-3">
                  {error || '请检查网络后重试。'}
                </p>
              </div>

              <div className="mt-7 flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => void skip()}
                  disabled={busy}
                  className="text-[12.5px] text-ink-3 transition-colors hover:text-ink disabled:opacity-40"
                >
                  跳过，先进入
                </button>
                <button
                  type="button"
                  onClick={() => setPhase('choose')}
                  disabled={busy}
                  className="text-[12.5px] text-ink-2 transition-colors hover:text-ink disabled:opacity-40"
                >
                  改选方向
                </button>
                <button
                  type="button"
                  onClick={() => void run()}
                  disabled={busy}
                  className="ml-auto h-11 rounded-[11px] bg-ink px-6 text-[13px] font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {busy ? '准备中…' : '重试'}
                </button>
              </div>
            </>
          )}
        </div>
      </main>

      <div className="relative z-10 pb-8 text-center text-[11px] text-ink-3">
        Meerkat · 只留真正变了的那几条
      </div>
    </div>
  )
}
