import { Activity, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  AutoLaunchState,
  ChatProviderPayload,
  DomainPayload,
  KeyStatusPayload,
  RunProgressPayload,
  StatsOverviewPayload,
  TopicPayload,
  UpdateCheckPayload
} from '../lib/ipc-types'
import { parseBrief } from '../lib/parseBrief'
import { renderBriefDocument } from '../lib/briefHtml'
import { TopicSources } from './TopicSources'
import { TopicSchedule } from './TopicSchedule'
import { PromptSettings } from './PromptSettings'
import { SelectionPolicySettings } from './SelectionPolicySettings'
import { TopicManager } from './TopicManager'
import type { TopicsState } from '../lib/useTopics'
import { DeliveryPanel } from './DeliveryPanel'
import { DataDisclosure } from './DataDisclosure'
import { PushPanel } from './PushPanel'
import { EmailPanel } from './EmailPanel'
import { AccountPanel } from './AccountPanel'
import { ChatMarkdown } from './ChatMarkdown'
import { SettingsNavigation, type SettingsSection } from './SettingsNavigation'
import { DomainManager } from './DomainManager'

const SECONDARY_BTN =
  'rounded-lg border border-cream px-4 py-2 text-[12px] text-ink/80 transition-colors hover:border-accent hover:text-ink'

interface ManualRun {
  topicId: string
  phase: 'running' | 'done' | 'error'
  message: string
}

export function SettingsPage({
  initialSection,
  managingSources = false,
  sourceManager,
  onShowSources,
  topicId,
  topics,
  domains,
  onPickTopic,
  onCreateTopic,
  onTopicsChanged,
  onCreateDomain,
  onRenameDomain,
  onRemoveDomain,
  onDomainsChanged,
  onAddSource,
  onReplayOnboarding
}: {
  initialSection?: SettingsSection | 'create-topic'
  managingSources?: boolean
  sourceManager?: React.ReactNode
  onShowSources?: (open: boolean) => void
  topicId: string
  topics: TopicPayload[]
  domains: DomainPayload[]
  onPickTopic: (id: string) => void
  onCreateTopic: TopicsState['create']
  onTopicsChanged: () => void
  onCreateDomain: (input: { id?: string; name: string }) => Promise<string | null>
  onRenameDomain: (id: string, name: string) => Promise<boolean>
  onRemoveDomain: (id: string) => Promise<boolean>
  onDomainsChanged: () => void
  onAddSource?: () => void
  /** 回看首启引导；只展示，不写状态、不建主题 */
  onReplayOnboarding?: () => void
}): React.JSX.Element {
  const topicName = topics.find((t) => t.id === topicId)?.name ?? topicId
  const [section, setSection] = useState<SettingsSection>(initialSection === 'create-topic' ? 'topics' : initialSection ?? 'topics')
  const active = managingSources ? 'all-sources' : section

  function select(next: SettingsSection): void {
    if (next !== 'all-sources') setSection(next)
    if (next === 'all-sources' || managingSources) onShowSources?.(next === 'all-sources')
  }
  const [diagnostic, setDiagnostic] = useState('')
  const content = useRef<HTMLDivElement>(null)
  const topicScoped = ['sources', 'selection', 'style', 'schedule', 'run'].includes(section)
  const focusSources = (id: string): void => {
    onPickTopic(id)
    // A pending topic creation may finish after the reader leaves the topic list.
    setSection(current => current === 'topics' ? 'sources' : current)
  }

  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0
  }, [active])

  const [run, setRun] = useState<ManualRun | null>(null)
  const [message, setMessage] = useState('')
  const [runProgress, setRunProgress] = useState<RunProgressPayload | null>(null)
  const [overview, setOverview] = useState<StatsOverviewPayload | null>(null)

  // 设置页打开时取一次全局计数；只读，不参与每日流程
  useEffect(() => {
    const api = window.meerkat?.stats
    if (!api) return
    let cancelled = false
    void api
      .overview()
      .then((r) => {
        if (!cancelled) setOverview(r)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const runningTopic = run?.phase === 'running' ? run.topicId : undefined
  const current = run?.topicId === topicId ? run : null
  const canStart = !!topicId && !runningTopic

  useEffect(() => {
    if (!runningTopic) return
    return window.meerkat?.onRunProgress?.((progress) => {
      if (progress.topicId === runningTopic) setRunProgress(progress)
    })
  }, [runningTopic])

  async function start(kind: 'collect' | 'compose'): Promise<void> {
    if (!canStart) return
    const collect = kind === 'collect'
    const api = collect ? window.meerkat?.runNow : window.meerkat?.composeNow
    setMessage('')
    if (!api) {
      setRun({ topicId, phase: 'error', message: '预览模式下不可用：需要在桌面应用内运行' })
      return
    }
    setRunProgress(null)
    setRun({
      topicId, phase: 'running',
      message: collect ? '正在采集并生成简报，可能需要 1–2 分钟…' : '正在用已有素材重新成稿，不重新抓取…'
    })
    try {
      const result = await api(topicId)
      if (!result.ok) {
        setRun({ topicId, phase: 'error', message: result.error ?? (collect ? '运行失败' : '重新成稿失败') })
        return
      }
      const summary = collect
        ? `${result.nOk}/${result.nSources} 源成功，入库 ${result.nKept} 条`
        : `复用 ${result.nKept} 条素材`
      const message = result.notice ?? `完成：${summary}${result.degraded ? '（简报已降级）' : ''}`
      setRun({ topicId, phase: 'done', message })
    } catch (e) {
      setRun({ topicId, phase: 'error', message: `失败：${e instanceof Error ? e.message : String(e)}` })
    }
  }

  async function cancel(): Promise<void> {
    const api = window.meerkat?.cancelRun
    if (!api || current?.phase !== 'running') return
    let message: string
    try {
      const result = await api()
      message = result.cancelled ? '已请求取消，正在收尾…' : '当前没有在跑的任务'
    } catch (e) {
      message = `取消失败：${e instanceof Error ? e.message : String(e)}`
    }
    // The request can finish before the cancellation acknowledgement arrives.
    setRun((active) => active === current ? { ...current, message } : active)
  }

  /**
   * 导出/复制当前主题的最新一期。
   *
   * 身份（topicId + date）必须一起传下去：主进程用它们查简报、拼文件名。
   * markdown 由主进程读；HTML/PDF 用渲染层同一份解析器渲染后回传。
   */
  const exportAs = useCallback(
    async (format: 'md' | 'html' | 'pdf' | 'richtext') => {
      const api = window.meerkat
      if (!api?.briefLatest || !api.exportBrief) {
        setMessage('预览模式下不可用：需要在桌面应用内运行')
        return
      }
      if (!topicId) {
        setMessage('先选择一个主题再导出')
        return
      }
      const res = await api.briefLatest(topicId || undefined)
      if (!res) {
        setMessage('还没有简报可导出')
        return
      }
      if (format === 'richtext') {
        const doc = renderBriefDocument(parseBrief(res.markdown), res.date, res.markdown)
        const r = (await api.copyRich?.({ html: doc.html, text: doc.text })) ?? { ok: false }
        setMessage(r.ok ? '已复制为富文本，可直接粘到邮件或文档里' : '复制失败')
        return
      }
      const r =
        format === 'md'
          ? await api.exportBrief({ format: 'md', topicId, date: res.date })
          : await api.exportBrief({
              format,
              topicId,
              date: res.date,
              html: renderBriefDocument(parseBrief(res.markdown), res.date, res.markdown).html
            })
      setMessage(r.ok ? `已导出到 ${r.path}` : (r.error ?? '导出失败'))
    },
    [topicId]
  )

  const doDiagnostic = useCallback(async () => {
    const api = window.meerkat?.exportDiagnostic
    if (!api) return setDiagnostic('请在桌面应用中导出诊断包。')
    try {
      const r = await api()
      setDiagnostic(r.ok ? `诊断包已导出到 ${r.path}\n\n${r.summary ?? ''}` : (r.error ?? '导出诊断包失败'))
    } catch {
      setDiagnostic('导出诊断包失败，请重试。')
    }
  }, [])

  return (
    <div className="flex h-full min-h-0 max-[880px]:flex-col">
      <SettingsNavigation active={active} onSelect={select} />
      <div ref={content} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {/* Keep source drafts local while suspending membership reads outside this section. */}
        <Activity mode={managingSources ? 'visible' : 'hidden'}>
          <div>
            <h2 className="px-10 pt-6 text-[19px] font-semibold tracking-tight">管理全部事实源</h2>
            <p className="px-10 pt-2 text-[13px] text-ink-2">修改或停用来源会影响订阅它的所有主题。只调整当前主题，请用「本主题订阅」。</p>
            {sourceManager}
          </div>
        </Activity>
        <div hidden={managingSources} className="mx-auto max-w-[822px] px-6 pb-12 pt-6 min-[880px]:px-10 min-[880px]:pt-10">
          {topicScoped && (
            <label className="float-right flex items-center gap-2 text-[12px] text-ink-2">
              当前主题
              <select aria-label="当前主题" value={topicId} onChange={e => onPickTopic(e.target.value)}
                disabled={!topics.length} className="max-w-[240px] rounded-lg border border-rule bg-white px-3 py-1.5 text-[13px] font-medium text-ink">
                {!topics.some(t => t.id === topicId) && <option value={topicId}>{topicName || '请选择主题'}</option>}
                {topics.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
          {/* Keep editors mounted so changing categories preserves drafts and running tasks. */}
          <section hidden={section !== 'topics'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">主题</h2>
            <p className="mb-5 text-[13px] text-ink-2">点击名称切换主题。每个主题有独立的来源和排程。</p>
            <TopicManager
              focusCreate={initialSection === 'create-topic'}
              topics={topics}
              domains={domains}
              activeId={topicId}
              onPick={onPickTopic}
              onCreate={onCreateTopic}
              onChanged={onTopicsChanged}
              onManageSources={focusSources}
            />
            <details className="mt-6 border-t border-rule pt-4">
              <summary className="cursor-pointer text-[13px] font-medium text-ink-2 hover:text-ink">
                管理领域<span className="font-normal text-ink-3">（{domains.length}）</span>
              </summary>
              <div className="mt-3">
                <DomainManager
                  domains={domains}
                  onCreate={onCreateDomain}
                  onRename={onRenameDomain}
                  onRemove={onRemoveDomain}
                  onChanged={onDomainsChanged}
                />
              </div>
            </details>
          </section>

          <section hidden={section !== 'sources'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">本主题的事实源</h2>
            <p className="mb-4 text-[13px] text-ink-2">只采集勾选的来源。来源健康度由各主题共享。</p>
            {active === 'sources' && (
              <TopicSources topicId={topicId} topicName={topicName} {...(onAddSource ? { onAddSource } : {})} />
            )}
          </section>

          <section hidden={section !== 'selection'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">选材策略</h2>
            <p className="mb-5 text-[13px] text-ink-2">保存后，下次采集或重新成稿时生效。</p>
            <SelectionPolicySettings topicId={topicId} topics={topics} onTopicsChanged={onTopicsChanged} />
          </section>

          <section hidden={section !== 'style'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">简报风格</h2>
            <p className="mb-4 text-[13px] text-ink-2">首次保存会创建自定义风格。恢复默认后仍可查看历史版本。</p>
            <PromptSettings topicId={topicId} topics={topics} onTopicsChanged={onTopicsChanged} />
          </section>

          <section hidden={section !== 'schedule'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">每日排程</h2>
            <p className="mb-4 text-[13px] text-ink-2">
              {topicName ? `定时生成「${topicName}」简报。错过后 6 小时内会补跑一次。` : '请先选择主题。'}
            </p>

            <div className="card px-5 py-4">
              <AutoLaunchRow />

              <TopicSchedule topicId={topicId} />
            </div>
          </section>

          <section hidden={section !== 'delivery-settings'} id="delivery-settings">
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">每日推送</h2>
            <p className="mb-4 text-[13px] text-ink-2">
              向指定渠道发送各主题的定时摘要或无新增说明。渠道接受后仍可能延迟送达。
            </p>
            <DeliveryPanel />
            <PushPanel />
            <div className="mt-3">
              <EmailPanel />
            </div>
          </section>

          <section hidden={section !== 'run'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">手动运行</h2>
            <p className="mb-4 text-[13px] text-ink-2">
              {topicName ? `立即采集会抓取「${topicName}」的新材料。重新成稿只用本地材料。` : '请先选择主题。'}
            </p>
            <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-7 shrink-0 text-[11px] text-ink-3">运行</span>
                {current?.phase === 'running' ? (
                  <>
                    <button
                      disabled
                      className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-paper opacity-40"
                    >
                      运行中…
                    </button>
                    <button
                      onClick={() => void cancel()}
                      className="rounded-lg border border-cream px-4 py-2 text-[12px] text-ink-2 transition-colors hover:border-alert hover:text-alert"
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      disabled={!canStart}
                      onClick={() => void start('collect')}
                      className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
                    >
                      立即采集
                    </button>
                    <button
                      disabled={!canStart}
                      onClick={() => void start('compose')}
                      className={SECONDARY_BTN + ' disabled:opacity-40'}
                    >
                      重新成稿
                    </button>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-7 shrink-0 text-[11px] text-ink-3">导出</span>
                <button onClick={() => void exportAs('md')} className={SECONDARY_BTN}>
                  导出 Markdown
                </button>
                <button onClick={() => void exportAs('richtext')} className={SECONDARY_BTN}>
                  复制富文本
                </button>
                <button onClick={() => void exportAs('html')} className={SECONDARY_BTN}>
                  导出 HTML
                </button>
                <button onClick={() => void exportAs('pdf')} className={SECONDARY_BTN}>
                  导出 PDF
                </button>
              </div>
            </div>
            <p className="mt-3 text-[12px] text-ink-3">文件导出至「文档/Meerkat」。</p>
            {runningTopic && runningTopic !== topicId && (
              <p className="mt-2 text-[11px] text-ink-3">
                「{topics.find((t) => t.id === runningTopic)?.name ?? runningTopic}」正在运行，完成后即可开始。
              </p>
            )}
            {current?.phase === 'running' && runProgress && (
              <p className="mt-2 text-[11px] leading-5 text-ink-3">
                {runProgress.done >= runProgress.total
                  ? '源抓取完成，正在写成简报…'
                  : `采集 ${runProgress.done}/${runProgress.total} · ${runProgress.name}`}
              </p>
            )}
            {current && (
              <p
                className={[
                  'mt-3 rounded-lg px-3 py-2 text-[11.5px]',
                  current.phase === 'error' ? 'bg-alert/10 text-alert' : 'bg-cream/60 text-ink/70'
                ].join(' ')}
              >
                {current.message}
              </p>
            )}
            {message && <p className="mt-3 text-[11.5px] text-ink-2">{message}</p>}
          </section>

          <section hidden={section !== 'model-keys'} id="model-keys">
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">模型与密钥</h2>
            <p className="mb-4 text-[13px] text-ink-2">
              使用模型会将候选材料发送给服务商。没有密钥时，仅在本机聚合标题和链接。
            </p>
            <details className="mb-4 rounded-xl border border-rule px-4 py-3">
              <summary className="cursor-pointer text-[12px] font-medium">密钥来源和数据去向</summary>
              <DataDisclosure />
            </details>
            <KeyPanel />
            <details className="mt-3 rounded-xl border border-rule px-4 py-3 text-[12px]">
              <summary className="cursor-pointer font-medium">成稿参数（只读）</summary>
              <Row k="成稿模型" v="自动（优先 DeepSeek）" />
              <Row k="温度" v="0.55" />
              <Row k="最大输出" v="32,000 tokens" />
            </details>
          </section>

          <section hidden={section !== 'account'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">账号</h2>
            <AccountPanel />
          </section>

          <section hidden={section !== 'about'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">关于</h2>
            <p className="mb-4 text-[13px] text-ink-2">
              通过 GitHub 检查更新。Windows 安装包尚未签名。
            </p>
            <AboutCard />
            {onReplayOnboarding && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button onClick={onReplayOnboarding} className={SECONDARY_BTN}>
                  查看使用引导
                </button>
                <p className="text-[12px] text-ink-3">不会修改设置或启动采集。</p>
              </div>
            )}
          </section>

          <section hidden={section !== 'about'} className="mt-8">
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">反馈</h2>
            <p className="mb-4 text-[13px] text-ink-2">
              反馈仅在本机生成。分享前请检查预览，删除私人描述或来源名称。
            </p>
            <FeedbackPanel />
          </section>

          <section hidden={section !== 'diagnostics'}>
            <h2 className="mb-2 text-[19px] font-semibold tracking-tight text-ink">排查问题</h2>
            <p className="mb-4 text-[13px] text-ink-2">
              包含版本、来源状态、最近运行和日志片段。已隐藏常见敏感信息，分享前请检查文件。
            </p>
            <button
              onClick={() => void doDiagnostic()}
              className="rounded-lg border border-cream px-4 py-2 text-[12px] text-ink/80 transition-colors hover:border-accent hover:text-ink"
            >
              导出诊断包
            </button>
            {diagnostic && <p role="status" className="mt-3 whitespace-pre-wrap break-words text-[12px] text-ink-2">{diagnostic}</p>}

            <div className="mt-5 rounded-xl border border-rule bg-white px-4 py-3">
              <div className="text-[11px] font-semibold tracking-[0.06em] text-ink-3">数据概览</div>
              <details className="my-3 text-[12px] leading-5 text-ink-2">
                <summary className="cursor-pointer font-medium text-accent">升级备份与恢复</summary>
                <p className="mt-2">旧库升级前会保存一致副本，最多保留 3 份。旧副本可能包含早期的明文推送地址，请勿分享。</p>
                <ol className="ml-4 mt-1 list-decimal space-y-1">
                  <li>遇到版本不兼容，优先使用支持当前数据库的应用。恢复副本会丢失备份之后的变更。</li>
                  <li>先从托盘彻底退出，保留整个数据目录。将 meerkat.db 和同名的 -wal、-shm、-journal 文件一起移到别处。</li>
                  <li>从 meerkat.db.backups 复制兼容的 .db 文件，改名为 meerkat.db。重开后检查判断、跟踪、待看和渠道凭据。</li>
                </ol>
              </details>
              {overview ? (
                <>
                  <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 text-[11.5px]">
                    <Stat label="条目" value={overview.items} />
                    <Stat label="简报期数" value={overview.briefs} />
                    <Stat label="已读" value={overview.read} />
                    <Stat label="已收藏" value={overview.saved} />
                    <Stat label="事实源" value={overview.totalSources} />
                    <Stat label="失效" value={overview.failingSources} warn={overview.failingSources > 0} />
                  </div>
                  <div className="mt-2 text-[11px] text-ink-3">数据库版本 v{overview.schemaVersion}</div>
                </>
              ) : (
                <p className="mt-2 text-[11px] text-ink-3">读取中…</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

/**
 * 开机自启。
 *
 * 这一项决定"每天自动"在重启后是否还成立——不做的话，用户重启一次电脑，
 * 第二天就没有简报，而且他不知道为什么。
 */
function AutoLaunchRow(): React.JSX.Element {
  const [st, setSt] = useState<AutoLaunchState | null>(null)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const api = window.meerkat?.prefs
    if (!api) return
    let cancelled = false
    void api
      .get()
      .then((r) => {
        if (!cancelled) setSt(r.autoLaunch)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const toggle = async (): Promise<void> => {
    const api = window.meerkat?.prefs
    if (!api || !st) return
    const r = await api.setAutoLaunch(!st.enabled)
    if (r.autoLaunch) setSt(r.autoLaunch)
    if (!r.ok) setMsg(r.error ?? '设置失败')
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-ink">开机自动启动</span>
        {st?.supported ? (
          <button
            onClick={() => void toggle()}
            className={['relative h-6 w-11 rounded-full transition-colors', st.enabled ? 'bg-ink' : 'bg-cream'].join(' ')}
            aria-pressed={st.enabled}
          >
            <span
              className={[
                'absolute top-0.5 h-5 w-5 rounded-full bg-paper transition-all',
                st.enabled ? 'left-[22px]' : 'left-0.5'
              ].join(' ')}
            />
          </button>
        ) : (
          <span className="text-[11.5px] text-ink-3/80">不可用</span>
        )}
      </div>
      {st && !st.supported && st.reason && (
        <p className="mt-1 text-[11px] leading-5 text-ink-3/80">{st.reason}</p>
      )}
      {st?.supported && !st.enabled && (
        <p className="mt-1 text-[11px] leading-5 text-alert/90">
          关闭后，重启电脑就不会自动采集——定时任务只在应用运行时生效。
        </p>
      )}
      {msg && <p className="mt-1 text-[11px] text-alert">{msg}</p>}
    </div>
  )
}

/**
 * 反馈面板。
 *
 * 刻意不做「提交」：没有后端，提交按钮只会往虚空里发。
 * 这里做的是"生成一份能直接贴给别人的材料"——复制、存文件、或（配置了仓库时）开 issue。
 */
function FeedbackPanel(): React.JSX.Element {
  const [category, setCategory] = useState<'bug' | 'idea' | 'source' | 'other'>('bug')
  const [message, setMessage] = useState('')
  const [includeDiag, setIncludeDiag] = useState(false)
  const [preview, setPreview] = useState<{ title: string; body: string; issueUrl?: string } | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const api = window.meerkat?.feedback
  const hasIpc = api !== undefined

  const compose = async (): Promise<void> => {
    if (!api) return
    setBusy(true)
    setMsg('')
    try {
      const r = await api.compose({ category, message, includeDiagnostics: includeDiag })
      if (!r.ok || !r.body || !r.title) {
        setMsg(r.error ?? '生成失败')
        setPreview(null)
        return
      }
      setPreview({ title: r.title, body: r.body, ...(r.issueUrl ? { issueUrl: r.issueUrl } : {}) })
    } finally {
      setBusy(false)
    }
  }

  const copy = async (): Promise<void> => {
    if (!api || !preview) return
    const r = await api.copy(`${preview.title}\n\n${preview.body}`)
    setMsg(r.ok ? '已复制到剪贴板，请在分享前核对' : (r.error ?? '复制失败'))
  }

  const save = async (): Promise<void> => {
    if (!api || !preview) return
    const r = await api.save({ title: preview.title, body: preview.body })
    setMsg(r.ok ? `已保存到 ${r.path}` : (r.error ?? '保存失败'))
  }

  return (
    <div className="card px-5 py-4">
      <div className="flex flex-wrap gap-1.5">
        {(['bug', 'idea', 'source', 'other'] as const).map((c) => (
          <button
            key={c}
            disabled={busy}
            onClick={() => { setCategory(c); setPreview(null) }}
            className={[
              'rounded-full border px-3 py-1 text-[11.5px] transition-colors',
              category === c ? 'border-accent bg-accent-soft text-accent' : 'border-cream text-ink/60 hover:border-accent'
            ].join(' ')}
          >
            {{ bug: '缺陷', idea: '功能建议', source: '事实源问题', other: '其他' }[c]}
          </button>
        ))}
      </div>

      <textarea
        value={message}
        disabled={busy}
        onChange={(e) => { setMessage(e.target.value); setPreview(null) }}
        rows={3}
        placeholder="发生了什么？你期望什么？（越具体越好，比如「点立即采集后停在运行中」）"
        className="mt-3 w-full resize-y rounded-lg border border-cream bg-white px-3 py-2 text-[12px] leading-5 outline-none focus:border-accent"
      />

      <label className="mt-2 flex items-center gap-2 text-[11.5px] text-ink/70">
        <input
          type="checkbox"
          checked={includeDiag}
          disabled={busy}
          onChange={(e) => { setIncludeDiag(e.target.checked); setPreview(null) }}
          className="accent-[#3A2921]"
        />
        附带诊断信息（版本、来源健康度、最近运行、日志尾部）
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          disabled={busy || !hasIpc || message.trim().length === 0}
          onClick={() => void compose()}
          className="rounded-lg bg-ink px-3.5 py-1.5 text-[12px] font-medium text-paper disabled:opacity-40"
        >
          {busy ? '生成中…' : '生成反馈材料'}
        </button>
        {preview && (
          <>
            <button onClick={() => void copy()} className="rounded-lg border border-cream px-3 py-1.5 text-[12px] hover:border-accent">
              复制
            </button>
            <button onClick={() => void save()} className="rounded-lg border border-cream px-3 py-1.5 text-[12px] hover:border-accent">
              保存为文件
            </button>
            {preview.issueUrl && (
              <a
                href={preview.issueUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-cream px-3 py-1.5 text-[12px] hover:border-accent"
              >
                在 GitHub 新建 issue
              </a>
            )}
          </>
        )}
      </div>

      {preview && (
        <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-cream/50 px-3 py-2 text-[11px] leading-5 text-ink/70">
          {preview.body}
        </pre>
      )}
      {msg && <p className="mt-2 text-[11.5px] text-ink/70">{msg}</p>}
      {!hasIpc && <p className="mt-2 text-[11px] text-ink-3/70">预览模式下不可用。</p>}
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }): React.JSX.Element {
  return (
    <div className="flex items-center justify-between border-b border-cream/60 py-1.5 last:border-b-0">
      <span className="text-ink-3">{k}</span>
      <span className="text-ink/80">{v}</span>
    </div>
  )
}

/**
 * 密钥面板（多供应商）。
 *
 * 每个供应商一把 key，存成各自的加密文件。界面上一次列全，是因为"我到底配了哪几家"
 * 这个问题在对话里会反复出现——模型选不出来的原因八成是这里少一把 key。
 */
function KeyPanel(): React.JSX.Element {
  const [statuses, setStatuses] = useState<KeyStatusPayload[]>([])
  const [providers, setProviders] = useState<ChatProviderPayload[]>([])
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [modelDrafts, setModelDrafts] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const api = window.meerkat?.key
  const chatApi = window.meerkat?.chat
  const hasIpc = api !== undefined

  const refresh = useCallback(async () => {
    if (!api) return
    try {
      const [list, provs] = await Promise.all([api.all(), chatApi?.providers?.() ?? Promise.resolve([])])
      setStatuses(list)
      setProviders(provs)
      // 只在第一次填充：用户正在输入时不要被刷新覆盖
      setModelDrafts((prev) => {
        const next = { ...prev }
        for (const p of provs) if (next[p.id] === undefined) next[p.id] = p.override
        return next
      })
    } catch {
      /* 预览模式忽略 */
    }
  }, [api, chatApi])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const run = useCallback(
    async (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string, provider: string) => {
      setBusy(true)
      setMsg('')
      try {
        const r = await fn()
        setMsg(r.ok ? okText : (r.error ?? '操作失败'))
        if (r.ok) {
          setInputs((prev) => ({ ...prev, [provider]: '' }))
          await refresh()
        }
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [refresh]
  )

  return (
    <div className="card px-5 py-4">
      <p className="mb-3 text-[11.5px] leading-relaxed text-ink-3">
        成稿按 DeepSeek、OpenAI、Anthropic 的顺序选择可用模型。对话可单独切换。
      </p>

      <div className="space-y-4">
        {statuses.map((st) => (
          <div key={st.provider} className="border-t border-rule pt-3 first:border-t-0 first:pt-0">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-ink">{st.providerLabel}</span>
              {st.hasKey ? (
                <span className="flex items-center gap-1.5 text-[11px] text-ink-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-ink/60" />
                  {st.sourceLabel} · {st.masked}
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
                  <span className="h-1.5 w-1.5 rounded-full bg-ink/20" />
                  未配置
                </span>
              )}
            </div>

            <div className="mt-2 flex gap-2">
              <input
                type="password"
                value={inputs[st.provider] ?? ''}
                onChange={(e) => setInputs((prev) => ({ ...prev, [st.provider]: e.target.value }))}
                placeholder={st.provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
                disabled={!hasIpc}
                className="flex-1 rounded-lg border border-cream bg-white px-3 py-1.5 text-[12px] outline-none focus:border-accent disabled:opacity-50"
              />
              <button
                disabled={busy || !hasIpc || !(inputs[st.provider] ?? '').trim()}
                onClick={() =>
                  void run(
                    () => api!.set({ provider: st.provider, value: inputs[st.provider]!.trim() }),
                    `已保存 ${st.providerLabel} 的密钥（加密）`,
                    st.provider
                  )
                }
                className="rounded-lg border border-cream px-3 py-1.5 text-[12px] text-ink/80 transition-colors hover:border-accent hover:text-ink disabled:opacity-40"
              >
                保存
              </button>
              {st.source === 'store' && (
                <button
                  disabled={busy || !hasIpc}
                  onClick={() =>
                    void run(
                      () => api!.clear(st.provider),
                      `已清除 ${st.providerLabel} 的本机密钥`,
                      st.provider
                    )
                  }
                  className="rounded-lg border border-cream px-3 py-1.5 text-[12px] text-ink/60 transition-colors hover:border-alert hover:text-alert disabled:opacity-40"
                >
                  清除
                </button>
              )}
            </div>

            {(() => {
              const p = providers.find((x) => x.id === st.provider)
              if (!p) return null
              return (
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="shrink-0 text-[10.5px] text-ink-3">模型 id</span>
                  <input
                    value={modelDrafts[st.provider] ?? ''}
                    onChange={(e) =>
                      setModelDrafts((prev) => ({ ...prev, [st.provider]: e.target.value }))
                    }
                    placeholder={`默认 ${p.defaultModel}`}
                    disabled={!hasIpc}
                    className="min-w-0 flex-1 rounded-lg border border-cream bg-white px-2.5 py-1 text-[11px] text-ink-2 outline-none focus:border-accent disabled:opacity-50"
                  />
                  <button
                    disabled={busy || !hasIpc}
                    onClick={() =>
                      void run(
                        () => chatApi!.setModel({ provider: st.provider, model: modelDrafts[st.provider] ?? '' }),
                        (modelDrafts[st.provider] ?? '').trim()
                          ? `已把 ${st.providerLabel} 的模型改为 ${modelDrafts[st.provider]}`
                          : `已恢复 ${st.providerLabel} 的默认模型`,
                        st.provider
                      )
                    }
                    className="shrink-0 rounded-lg border border-cream px-2.5 py-1 text-[11px] text-ink/70 transition-colors hover:border-accent hover:text-ink disabled:opacity-40"
                  >
                    保存
                  </button>
                </div>
              )
            })()}

            {st.provider === 'deepseek' && st.dshAvailable && st.source !== 'store' && (
              <div className="mt-2 flex items-center gap-2 rounded-lg bg-cream/50 px-3 py-2">
                <span className="flex-1 text-[11px] text-ink-2">
                  检测到本机的 DeepSeek Harness 凭据，可直接导入并加密保存
                </span>
                <button
                  disabled={busy || !hasIpc}
                  onClick={() => void run(() => api!.importDsh(), '已导入并加密保存', 'deepseek')}
                  className="shrink-0 rounded-md bg-ink px-2.5 py-1 text-[11px] font-medium text-paper disabled:opacity-40"
                >
                  一键导入
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {statuses.some((s) => s.canEncrypt === false) && (
        <p className="mt-3 text-[11px] text-alert">
          系统加密不可用，无法安全保存密钥。请改用环境变量（DEEPSEEK_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY）。
        </p>
      )}
      {msg && <p className="mt-2 text-[11.5px] text-ink/70">{msg}</p>}
      {!hasIpc && <p className="mt-2 text-[11px] text-ink-3/70">预览模式下不可用。</p>}
    </div>
  )
}


function AboutCard(): React.JSX.Element {
  const [version, setVersion] = useState('')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<UpdateCheckPayload | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    void window.meerkat?.update?.current().then((v) => setVersion(v))
  }, [])

  const check = async (): Promise<void> => {
    const api = window.meerkat?.update
    if (!api || checking) return
    setChecking(true)
    setError('')
    try {
      const r = await api.check()
      setResult(r)
      if (!r.ok) setError(r.error ?? '检查失败')
    } catch (e) {
      setError(e instanceof Error ? e.message : '检查失败')
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="card px-5 py-4 text-[12px]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-ink">
          Meerkat <span className="font-semibold tabular-nums">v{version || '…'}</span>
        </span>
        <button
          onClick={() => void check()}
          disabled={checking}
          className="rounded-lg border border-cream px-3 py-1.5 text-[12px] text-ink/80 transition-colors hover:border-accent hover:text-ink disabled:opacity-40"
        >
          {checking ? '检查中…' : '检查更新'}
        </button>
        {result?.ok && result.hasUpdate && result.url && (
          <button
            onClick={() => void window.meerkat?.update?.open(result.download?.url ?? result.url!)}
            title={result.download?.name}
            className="font-medium text-accent hover:underline"
          >
            下载 {result.latest}
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-[11.5px] text-alert">{error}</p>}
      {!error && result?.ok && (
        <p className="mt-2 text-[11.5px] text-ink-3">
          {result.hasUpdate
            ? `发现新版本 ${result.latest}（当前 v${result.current}）`
            : `已是最新版本（v${result.current}）`}
        </p>
      )}
      {!error && !result && (
        <p className="mt-2 text-[11.5px] text-ink-3">每天自动检查一次，失败后约 1 小时重试。</p>
      )}
      {!error && result?.ok && result.hasUpdate && result.notes && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11.5px] text-accent">更新内容</summary>
          <div className="mt-2 max-h-64 overflow-y-auto rounded-lg bg-cream/50 p-3 text-[11.5px] text-ink-2">
            <ChatMarkdown text={result.notes} />
          </div>
        </details>
      )}
    </div>
  )
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-ink-3">{label}</span>
      <span className={warn ? 'font-semibold tabular-nums text-alert' : 'tabular-nums text-ink-2'}>
        {value.toLocaleString('zh-CN')}
      </span>
    </div>
  )
}
