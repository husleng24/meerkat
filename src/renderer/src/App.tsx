import { useCallback, useEffect, useRef, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { isLibrary, LibraryNavigation, NavRail } from './components/NavRail'
import { ContextSidebar } from './components/ContextSidebar'
import { BriefView } from './components/BriefView'
import { SourcesPage } from './components/SourcesPage'
import { Onboarding } from './components/Onboarding'
import { SettingsPage } from './components/SettingsPage'
import { VideoPage } from './components/VideoPage'
import { ReviewPage } from './components/ReviewPage'
import { EntitiesPage } from './components/EntitiesPage'
import { TimelinePage } from './components/TimelinePage'
import { SearchPage } from './components/SearchPage'
import { useBriefData } from './lib/useBriefData'
import { useDecisions } from './lib/useDecisions'
import { useSortedSources, useSources } from './lib/useSources'
import { useFlags } from './lib/useFlags'
import { ShortcutHelp } from './components/ShortcutHelp'
import { NoChangeView } from './components/NoChangeView'
import { TrackingReview } from './components/TrackingReview'
import { StoryNotice } from './components/StoryNotice'
import { DeliveryNotice } from './components/DeliveryPanel'
import { NewProductTracking } from './components/ProductTracking'
import { StoriesPage } from './components/StoriesPage'
import { TodayTracking, topicProgress } from './components/PendingProgress'
import { SelectionAgent } from './components/SelectionAgent'
import { TimelineOverlay } from './components/TimelineOverlay'
import { TopicNames, useTopics } from './lib/useTopics'
import { useDomains } from './lib/useDomains'
import { StoryProvider, useStories } from './lib/useStories'
import { useOnboarding } from './lib/useOnboarding'
import { useRunStatus } from './lib/useRunStatus'
import { ModelPrompt } from './components/ModelPrompt'

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent)

const TITLES: Record<string, string> = {
  stories: '跟踪',
  review: '周回顾'
}

interface Destination {
  date?: string
  section?: 'model-keys' | 'delivery-settings' | 'create-topic'
}

export default function App(): React.JSX.Element {
  const topics = useTopics()
  return (
    <TopicNames.Provider value={topics.topics}>
      <StoryProvider><Workspace topicState={topics} /></StoryProvider>
    </TopicNames.Provider>
  )
}

function Workspace({ topicState }: { topicState: ReturnType<typeof useTopics> }): React.JSX.Element {
  // 指定日期时读历史简报；null 表示最新一期
  const [viewDate, setViewDate] = useState<string | null>(null)
  const {
    topics,
    activeId,
    setActiveId,
    create: createTopic,
    reload: reloadTopics,
    loading: topicsLoading,
    available: topicsAvailable
  } = topicState
  const {
    domains,
    create: createDomain,
    rename: renameDomain,
    remove: removeDomain,
    reload: reloadDomains
  } = useDomains()
  const onboarding = useOnboarding()

  // 只有一个选择状态：当前主题。领域由主题推导，不再单独选。
  const activeTopic = topics.find((t) => t.id === activeId)
  const activeDomain = activeTopic?.domainId ?? domains[0]?.id ?? ''

  const {
    brief,
    raw,
    date: briefDate,
    period,
    kind,
    loading,
    revision,
    origin,
    loadError: briefError,
    reload: reloadBrief,
    urlToIds,
    trace,
    comparison,
    previousDate
  } = useBriefData(viewDate, activeId || undefined)
  const flags = useFlags(brief, urlToIds, trace, reloadTopics)
  const tracking = useStories()
  const [focusStory, setFocusStory] = useState<{ id: string }>()
  const sourceState = useSources()
  const { sorted, summary } = useSortedSources(sourceState.sources)
  // 用 hash 做初始路由：便于深链，也便于无头浏览器直接截某一页
  const searchInput = useRef<HTMLInputElement>(null)
  const hashParts = (typeof location !== 'undefined' ? location.hash : '').replace(/^#+/, '').split('/')
  const [helpOpen, setHelpOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshResult, setRefreshResult] = useState<{ revision: string; text: string } | null>(null)
  const refreshError = refreshResult?.revision === revision ? refreshResult.text : ''
  const [modelPromptDismissed, setModelPromptDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('meerkat.modelPromptDismissed') === '1'
    } catch {
      return false
    }
  })
  const [nav, setNav] = useState<string>(() => {
    const head = hashParts[0]
    // 未知路由一律回落到今日，避免深链写错时界面一片空白
    return head && (isLibrary(head) || ['stories', 'sources', 'review', 'settings', 'onboarding'].includes(head)) ? head : 'today'
  })
  const [settingsEntry, setSettingsEntry] = useState<Destination['section']>()
  const decisions = useDecisions(nav === 'today' ? brief : null, urlToIds, activeId, briefDate)
  const subRoute = hashParts[1]
  const progress = nav === 'today' && !viewDate && activeId ? topicProgress(tracking.stories, activeId) : null
  const showGapActions = !tracking.failed && !!progress?.gaps.length
  const go = useCallback((id: string, destination?: Destination): void => {
    if (id === 'search') searchInput.current?.focus()
    if (id === 'today') setViewDate(destination?.date ?? null)
    setFocusStory(undefined)
    setSettingsEntry(destination?.section)
    setNav(id)
    if (typeof location !== 'undefined') history.replaceState(null, '', '#' + id)
  }, [])

  const openStory = useCallback((id: string) => {
    go('stories')
    setFocusStory({ id })
  }, [go])

  useEffect(() => window.meerkat?.stories?.onOpen?.(openStory), [openStory])

  // 今日页空状态：如果已有一轮在跑，显示“正在采集”而不是让用户再点一次
  const library = isLibrary(nav)
  const settings = nav === 'settings' || nav === 'sources'
  const runStatus = useRunStatus(nav === 'today' && !brief && !loading && !briefError)

  const cancelRun = async (): Promise<void> => {
    await window.meerkat?.cancelRun?.()
  }

  const openModelSettings = (): void => go('settings', { section: 'model-keys' })

  const dismissModelPrompt = (): void => {
    setModelPromptDismissed(true)
    try {
      localStorage.setItem('meerkat.modelPromptDismissed', '1')
    } catch {
      /* 隐私模式下写不进去，忽略 */
    }
  }

  /** 跳到源页并直接展开"新增源"表单（表单里会默认勾上当前主题） */
  const goAddSource = (): void => {
    if (typeof location !== 'undefined') history.replaceState(null, '', '#sources/add')
    setNav('sources')
  }

  /** 选主题：切到该主题，并回到今日简报 */
  const pickTopic = useCallback((id: string): void => {
    setActiveId(id)
    go('today')
  }, [setActiveId, go])

  /** 报头右侧的"更新"：和设置页走同一个 run:now，跑完靠 brief:updated 广播刷新界面 */
  const refresh = async (): Promise<void> => {
    const api = window.meerkat?.runNow
    if (!api || refreshing) return
    setRefreshing(true)
    setRefreshResult(null)
    try {
      const r = await api(activeId || undefined)
      // 取消是用户的动作，不是错误；不要在报头下面留一条红色横幅
      if (r && !r.ok && r.error !== '已取消') setRefreshResult({ revision, text: r.error ?? '更新失败' })
      if (r?.keptExisting && r.notice) setRefreshResult({ revision, text: r.notice })
    } catch (e) {
      setRefreshResult({ revision, text: e instanceof Error ? e.message : '更新失败' })
    } finally {
      setRefreshing(false)
    }
  }

  const reading = { date: briefDate, period, ...(!viewDate && { onRefresh: refresh, refreshing }) }
  const emptyBrief = kind === 'no-change' || kind === 'incomplete'

  useEffect(() => {
    setRefreshResult(null)
  }, [activeId, viewDate, nav])

  // ⌘1–9 直接切主题：侧栏是扁平列表，序号就是列表顺序（跨领域也成立）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (onboarding.shouldShow || nav === 'onboarding') return
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const n = Number(e.key)
      if (!Number.isInteger(n) || n < 1 || n > 9) return
      const t = topics[n - 1]
      if (!t) return
      e.preventDefault()
      pickTopic(t.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [topics, pickTopic, onboarding.shouldShow, nav])

  // Ctrl/Cmd+K 跳到搜索：这是阅读器里最常用的一个动作
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (onboarding.shouldShow || nav === 'onboarding') return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        go('search')
      }
      // 输入框里打问号是正常输入，不能抢
      const tag = (e.target as HTMLElement | null)?.tagName
      if (e.key === '?' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        e.preventDefault()
        setHelpOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, onboarding.shouldShow, nav])

  // 首启门禁：先等状态和主题列表，避免先闪一下今日页
  if (onboarding.loading || (topicsAvailable && topicsLoading && topics.length === 0)) {
    return (
      <div className="relative grid h-full place-items-center overflow-hidden bg-paper">
        {IS_MAC && <div className="app-drag-strip" aria-hidden="true" />}
        <div className="lumen-glow" />
        <div className="relative z-10 flex items-center gap-3 text-ink-3">
          <img src="./icon-meerkat-64.png" alt="" className="h-8 w-8 rounded-lg" />
          <span className="text-[12px]">正在打开…</span>
        </div>
      </div>
    )
  }

  // `#onboarding` 在已完成首启的用户上进入回看模式；新用户仍然走首启。
  const replayOnboarding = nav === 'onboarding' && !onboarding.shouldShow
  if (replayOnboarding || onboarding.shouldShow) {
    return (
      <Onboarding
        mode={replayOnboarding ? 'replay' : 'first-run'}
        sourcePreviews={onboarding.status?.sourcePreviews ?? null}
        onPickTopic={setActiveId}
        startRun={async (id) => {
          const result = await onboarding.start(id)
          reloadTopics()
          return result
        }}
        complete={onboarding.complete}
        onDone={(target) => {
          onboarding.hide()
          if (target === 'sources') goAddSource()
          else if (target === 'custom') go('settings', { section: 'create-topic' })
          else go('today')
        }}
      />
    )
  }

  const showBrief = nav === 'today' && !loading && brief && !emptyBrief
  const inline = !!(showBrief && period === 'today' && progress?.quietSummary && !tracking.loading && !tracking.failed)
  const checks = progress && (
    <TodayTracking key={activeId} progress={progress} inline={inline} onOpen={openStory} onManage={() => go('stories')}
      onRefresh={refresh} refreshing={refreshing || runStatus.running} onSources={() => go('sources')} />
  )

  return (
    <div className="flex h-full overflow-hidden">
      {/* 没有它，隐藏标题栏的窗口无法拖动 */}
      {IS_MAC && <div className="app-drag-strip" aria-hidden="true" />}
      <NavRail
        active={nav}
        attentionSources={summary.attention}
        tracking={tracking}
        onNavigate={go}
        chat={activeId ? {
          topicId: activeId, briefDate: loading ? null : briefDate, revision, hasPrevious: previousDate.length > 0
        } : undefined}
      />
      {nav === 'today' ? (
        <Sidebar
          topics={topics}
          activeTopic={activeId}
          onPickTopic={pickTopic}
          topicsAvailable={topicsAvailable}
          onCreateTopic={async (input) => createTopic({ ...input, domainId: activeDomain })}
        />
      ) : (
        <ContextSidebar nav={nav} />
      )}

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {nav !== 'today' && !settings && (
          <header className="flex items-center gap-4 px-10 pb-3 pt-6 max-[900px]:px-5">
            <h1 className="text-[20px] font-bold tracking-[-0.03em] text-ink">{library ? '资料库' : TITLES[nav]}</h1>
            {library ? (
              <LibraryNavigation active={nav} onNavigate={go} />
            ) : (
              <span className="hidden text-[11.5px] text-ink-3 md:inline">
                {nav === 'stories' ? '持续关注的产品和事件' : '过去 7 天的判断与跟踪进展'}
              </span>
            )}
          </header>
        )}

        {nav !== 'today' && <div className="lumen-glow" />}
        <div key={nav === 'today' ? activeId : undefined} className="relative min-h-0 flex-1 overflow-y-auto">
          {!inline && checks}
          {nav === 'today' && !viewDate && activeId && (
            <DeliveryNotice topicId={activeId} onOpen={() => go('settings', { section: 'delivery-settings' })} />
          )}
          {loading && nav === 'today' && <div className="px-10 py-16 text-[13px] text-ink-3">加载中…</div>}
          {nav === 'today' && origin === 'sample' && (
            <p className="px-10 pt-4 text-[12px] text-ink-3">当前是预览样例数据</p>
          )}
          {nav === 'today' && briefError && (
            <div role="alert" className="px-10 py-16 text-[13px] text-ink-2">
              {briefError}
              <button
                onClick={reloadBrief}
                className="ml-3 font-medium text-accent hover:underline"
              >
                重试
              </button>
            </div>
          )}

          {!loading && !briefError && nav === 'today' && !brief && !emptyBrief && (
            <div className="px-10 py-16">
              {viewDate && <h1 className="mb-2 text-[22px] font-bold text-ink">历史简报</h1>}
              <div className="text-[13px] text-ink-3">
                {viewDate ? `${viewDate} 没有简报` : `「${activeTopic?.name ?? '这个领域'}」还没有简报`}
              </div>
              {!viewDate && (runStatus.running ? (
                <>
                  <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-2">
                    <span className="h-[7px] w-[7px] rounded-full bg-accent" />
                    {runStatus.topicId && runStatus.topicId !== activeId
                      ? `「${topics.find((t) => t.id === runStatus.topicId)?.name ?? '另一个主题'}」正在采集`
                      : '正在采集，完成后会自动出现'}
                  </div>
                  <button
                    onClick={() => void cancelRun()}
                    className="mt-3 rounded-lg border border-cream px-4 py-2 text-[12px] text-ink-2 transition-colors hover:border-alert hover:text-alert"
                  >
                    取消
                  </button>
                </>
              ) : (
                <button
                  onClick={refresh}
                  disabled={refreshing}
                  className="mt-3 rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {refreshing ? '运行中…' : '立即采集'}
                </button>
              ))}
            </div>
          )}

          {nav === 'today' && refreshError && (
            <div className="mx-auto max-w-[780px] px-9 pt-4">
              <p className="rounded-lg bg-alert/10 px-3 py-2 text-[11.5px] leading-5 text-alert">
                {refreshError}
              </p>
            </div>
          )}

          {!loading && emptyBrief && nav === 'today' && (
            <NoChangeView
              {...reading}
              kind={kind}
              topicName={activeTopic?.name}
              trace={trace}
              onRefresh={showGapActions ? undefined : reading.onRefresh}
              onOpenSources={showGapActions ? undefined : () => go('sources')}
            />
          )}

          {!loading && brief && nav === 'today' && !viewDate && kind === 'aggregate' && !trace?.notice && !modelPromptDismissed && (
            <div className="mx-auto max-w-[780px] px-9 pt-4">
              <ModelPrompt onOpenSettings={openModelSettings} onDismiss={dismissModelPrompt} />
            </div>
          )}

          {showBrief && (
            <BriefView
              key={revision}
              trackingStatus={inline && checks}
              {...reading}
              decisions={decisions}
              brief={brief}
              flags={flags}
              urlToIds={urlToIds}
              trace={trace}
              comparison={comparison}
              previousDate={previousDate}
              topicId={activeId}
              topicName={activeTopic?.name}
              rawMarkdown={raw}
              kind={kind}
              onOpenStory={openStory}
            />
          )}

          {!loading && brief && nav === 'today' && !viewDate && activeId && !tracking.loading &&
            !tracking.stories.some(s => s.productId && s.topicId === activeId) && (
              <aside className="mx-auto max-w-[780px] px-9 pb-6">
                <NewProductTracking topics={topics} activeTopic={activeId} onOpen={id => {
                  openStory(id)
                  reloadTopics()
                  void sourceState.reload()
                }} />
              </aside>
            )}

          {nav === 'search' && <SearchPage inputRef={searchInput} />}

          {nav === 'videos' && <VideoPage />}
          {nav === 'review' && <ReviewPage onOpenProduct={openStory} storyRevision={tracking.revision} onGoToday={() => go('today')} />}
          {nav === 'entities' && <EntitiesPage topicId={activeId || undefined} />}

          {settings && (
            <SettingsPage
              initialSection={settingsEntry}
              managingSources={nav === 'sources'}
              onShowSources={open => go(open ? 'sources' : 'settings')}
              sourceManager={sourceState.loadError ? (
                <div role="alert" className="px-10 py-16 text-[13px] text-ink-2">
                  {sourceState.loadError}
                  <button onClick={sourceState.reload} className="ml-3 font-medium text-accent hover:underline">重试</button>
                </div>
              ) : (
                <SourcesPage state={sourceState} sorted={sorted} summary={summary}
                  initialAdding={subRoute === 'add'} initialEdit={subRoute === 'edit'}
                  domains={domains} topics={topics} activeDomain={activeDomain} activeTopic={activeId}
                  onCreateTopic={input => createTopic({ ...input, domainId: activeDomain })}
                  onTopicsChanged={reloadTopics}
                />
              )}
              topicId={activeId}
              topics={topics}
              domains={domains}
              onPickTopic={setActiveId}
              onCreateTopic={createTopic}
              onTopicsChanged={reloadTopics}
              onCreateDomain={createDomain}
              onRenameDomain={renameDomain}
              onRemoveDomain={removeDomain}
              onDomainsChanged={reloadDomains}
              onAddSource={goAddSource}
              onReplayOnboarding={() => go('onboarding')}
            />
          )}

          {nav === 'stories' && (
            <StoriesPage
              sources={sourceState.sources}
              topics={topics}
              activeTopic={activeId}
              onOpenProduct={id => {
                openStory(id)
                reloadTopics()
                void sourceState.reload()
              }}
              focusStory={focusStory}
              onOpen={(story) => {
                const { eventKey, itemId, title, topicId } = story
                if (eventKey) {
                  // 合并、拆分可能改变首篇报道。主进程按稳定事件键查找当前成员。
                  window.dispatchEvent(new CustomEvent('meerkat:comment-event', {
                    detail: { eventKey, title, topicId, note: story.judgment }
                  }))
                } else if (itemId) {
                  window.dispatchEvent(new CustomEvent('meerkat:comment-item', { detail: { itemId, title, topicId } }))
                }
                if (story.topicId && story.topicId !== activeId) setActiveId(story.topicId)
              }}
            />
          )}

          {nav === 'timeline' && (
            <TimelinePage
              topicId={activeId || undefined}
              current={briefDate}
              onOpen={date => go('today', { date })}
            />
          )}

          {nav === 'today' && viewDate && (
            <div className="mx-auto mt-5 flex max-w-[780px] items-center gap-2 rounded-lg bg-accent-soft/60 px-4 py-2 text-[11.5px] text-ink-2">
              正在回看 {viewDate}
              <button onClick={() => setViewDate(null)} className="ml-auto font-medium text-accent hover:underline">
                回到最新
              </button>
            </div>
          )}
        </div>
      </main>

      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />

      <SelectionAgent />
      <TimelineOverlay />
      <TrackingReview />
      <StoryNotice onOpen={openStory} />
    </div>
  )
}
