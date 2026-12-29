/**
 * preload 暴露的 window.meerkat 的单一类型声明。
 *
 * 只能有一处 `declare global`：多处声明同名属性时 TypeScript 要求类型完全一致，
 * 实际开发中几乎必然漂移（P1-4 与 P1-5 就撞过一次）。
 */
import type { CheckHistory, WeekRequest } from '../../../core/domain/check-history'
import type { ReportIds } from '../../../app/brief-cards'
import type { EventTimeline } from '../../../app/event-timeline'
import type { StoryNotice } from '../../../app/story-reminder'
import type { WeeklyReview } from '../../../app/weekly-review'
import type { MaterialPage, ReplayFilter, ReplaySummary } from '../../../app/selection-replay'
import type { HistoryPage } from '../../../app/selection-history'
import type { SourceReplacement } from '../../../app/topics'
import type { AddSourceResult, NewSourceInput } from '../../../app/source-edit'
import type { ReviewedDecision, SourceRemovalImpact, TopicRemovalImpact } from '../../../core/ports/store'
import type { StorySummary } from '../../../core/ports/store'
import type { ItemWatchInput, PendingStoryUpdate, StoryUpdateId, StoryUpdateInfo } from '../../../core/domain/story'
import type { EvidencePage, EvidenceSearch, EvidencePreview, EvidenceSelection, ProductHistoryEntry, ProductPreview } from '../../../core/domain/product'
import type { ProductTarget } from '../../../app/product-watch'
import type { DecisionNote, VideoCreator, VideoReport, StoryWatch } from '../../../core/domain/types'
export type { StoryWatch, StoryUpdate } from '../../../core/domain/types'
import type { PromptSaveInput, PromptTrialInput, PromptTrialResult, TrialRating } from '../../../app/prompt-profile'
import type { BriefKind, BriefTrace, CollectionCoverage, PromptEvaluation, PromptProfile, PromptProfileVersion, SelectionPolicy, Source } from '../../../core/domain/types'

export interface ProbeProgress {
  id: string
  ok: boolean
  n: number
  ms: number
  error?: string
  done: number
  total: number
}

export interface SourceRecommendationPayload {
  id: string
  name: string
  kind: string
  score: number
  reason: string
}

import type { ImportPlan, SourcePack } from '../../../app/source-pack'

export type { ImportPlan, SourcePack }

export interface SourcePackExportResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export interface SourcePackImportResult extends SourcePackExportResult {
  pack?: SourcePack
  plan?: ImportPlan
}

export interface SourcePackApplyResult {
  ok: boolean
  plan?: ImportPlan
  error?: string
}

export type SourceRemovalResult = { ok: true; action: SourceRemovalImpact['action'] } | { ok: false; error: string }

export interface SourcesBridge {
  list: () => Promise<Source[]>
  onUpdated: (cb: () => void) => () => void
  recommend: (input: { topicId: string; limit?: number }) => Promise<SourceRecommendationPayload[]>
  toggle: (id: string, enabled: boolean) => Promise<{ ok: boolean; error?: string }>
  test: (id: string) => Promise<{ ok: boolean; n?: number; ms?: number; error?: string }>
  testAll: () => Promise<{ ok: boolean; summary: string }>
  add: (input: NewSourceInput) => Promise<AddSourceResult>
  recentTitles: (id: string) => Promise<string[]>
  removalImpact: (id: string) => Promise<SourceRemovalImpact | null>
  remove: (id: string) => Promise<SourceRemovalResult>
  update: (input: {
    id: string
    name: string
    url?: string
    tier: number
    bucketHint: string
  }) => Promise<{ ok: boolean; error?: string }>
  onProgress: (cb: (p: ProbeProgress) => void) => () => void
  exportPack: (input: { scope: 'all' | 'topic'; topicId?: string }) => Promise<SourcePackExportResult>
  importPack: () => Promise<SourcePackImportResult>
  applyPack: (pack: SourcePack) => Promise<SourcePackApplyResult>
}

export type SearchResult = SearchHit[] | { ok: false; error: string }

export interface SearchHit {
  id: string
  title: string
  url: string
  bucket: string
  summary: string
  score: number
  publishedAt?: number
  sourceName: string
}

export interface BriefPayload {
  date: string
  topicId: string
  createdAt: number
  revision: string
  kind: BriefKind
  markdown: string
  model: string
  linkCheck?: string
  /** Live reports for each link, in citation order. */
  urlToIds?: ReportIds
  /** 这期引用了哪些条目、各自来源；旧简报没有 */
  trace?: BriefTrace
  /** A different collection from the edition's evidence. Omitted in history. */
  latestCollection?: CollectionCoverage
  /** 上一期（日期更早的最近一份）；首期为 null，界面据此隐藏「和昨天比」 */
  previous?: { date: string; markdown: string } | null
}

export interface BriefListEntry extends Pick<BriefPayload, 'date' | 'createdAt' | 'kind' | 'model'> {
  linkCheck: string
  chars: number
  summary: string
}

export interface ItemFlagState {
  isRead: boolean
  isSaved: boolean
  isHidden: boolean
}

export type BriefTracePayload = NonNullable<BriefPayload['trace']>
export type BriefTraceEntryPayload = BriefTracePayload['cited'][number]

export interface FlagsBridge {
  get: (ids: string[]) => Promise<Record<string, ItemFlagState>>
  set: (itemId: string, patch: Partial<ItemFlagState>) => Promise<{ ok: boolean; error?: string }>
}

export interface SchedulePayload {
  enabled: boolean
  hour: number
  minute: number
  lastRunAt: number | null
}

export type ProviderId = 'deepseek' | 'openai' | 'anthropic'

export interface KeyStatusPayload {
  provider: ProviderId
  providerLabel: string
  hasKey: boolean
  source: 'store' | 'env' | 'dsh-file' | 'none'
  sourceLabel: string
  masked: string
  canEncrypt?: boolean
  dshAvailable: boolean
}

export interface AutoLaunchState {
  enabled: boolean
  supported: boolean
  reason?: string
}

export interface WatchResult {
  ok: boolean
  storyId?: string
  title?: string
  error?: string
  existing?: boolean
  /** The request needs user confirmation against this updated scope. */
  coverage?: WatchCoverage
}

/** One committed change per story and collection, with no private notes. */
export type StoryNoticePayload = StoryNotice

export interface WatchCoverage {
  topicId: string
  topics: Array<{ id: string; name: string; sourceCount: number; covered: number; total: number }>
}

export type WatchTarget = { topicId: string; itemId: string } | { topicId: string; key: string; entityId?: string }

export interface StoriesBridge {
  checkHistory(input: WeekRequest): Promise<CheckHistory | null>
  searchEvidence(input: EvidenceSearch): Promise<EvidencePage | null>
  previewEvidence(input: EvidenceSelection): Promise<EvidencePreview>
  recheck(input: { id: string }): Promise<import('../../../app/product-recheck').Recheck | null>
  reviewProduct(input: import('../../../app/product-recheck').ReviewCommand): Promise<{ ok: boolean; error?: string }>
  productPreview: (input: ProductTarget) => Promise<ProductPreview>
  startProduct: (input: ProductTarget & { token: string }) => Promise<
    { ok: true; storyId: string; title: string } | { ok: false; error: string }
  >
  productHistory: (input: { id: string; offset: number }) => Promise<{ entries: ProductHistoryEntry[]; hasMore: boolean }>
  coverage: (input: WatchTarget) => Promise<WatchCoverage | null>
  start: (input: ItemWatchInput) => Promise<WatchResult>
  configure: (input: { id: string; watch: StoryWatch }) => Promise<WatchResult>
  needsReview: () => Promise<StoryReviewPayload[]>
  setStatus: (input: { id: string; status: 'active' | 'paused' | 'archived' }) => Promise<StoryReviewPayload | null>
  list: () => Promise<StoryPayload[]>
  pendingPage: (input: { id: string; offset: number }) => Promise<PendingStoryUpdate[]>
  markRead: (input: StoryUpdateId) => Promise<boolean>
  history: (input: { id: string }) => Promise<StoryUpdateInfo[]>
  timeline: (input: { id: string }) => Promise<{
    timeline: EventTimeline
    storyId: string
  } | null>
  onReview?: (cb: () => void) => () => void
  onUpdated?: (cb: () => void) => () => void
  /** Only subscribed windows selected for in-app delivery receive notices. */
  onNotice?: (cb: (items: StoryNotice[]) => void) => () => void
  onOpen?: (cb: (id: string) => void) => () => void
}

export type StoryPayload = StorySummary

export interface StoryReviewPayload {
  id: string
  title: string
  missCount: number
  status: 'active' | 'paused' | 'archived'
}

export interface ChatThreadPayload {
  id: string
  title: string
  topicId: string
  /** brief：当天简报的对话；item：某条新闻的评论串；event：事件页评论串 */
  scope: 'brief' | 'item' | 'event'
  itemId?: string
  eventKey?: string
  briefDate?: string
  model: string
  createdAt: number
  updatedAt: number
  archived: boolean
  contextTokens: number
  /** 会话创建之后简报又被重写过：历史回答可能对不上当前内容 */
  briefStale?: boolean
}

export interface ChatMessagePayload {
  id: string
  threadId: string
  role: 'user' | 'assistant'
  content: string
  model?: string
  tokensIn?: number
  tokensOut?: number
  /** 时间线卡等结构化引用（JSON） */
  contextJson?: string
  createdAt: number
}

export interface ChatModelPayload {
  id: string
  label: string
  provider: string
  contextWindow: number
  tier: 'fast' | 'deep'
}

export interface ChatProviderPayload {
  id: ProviderId
  label: string
  protocol: string
  /** 该供应商的默认模型 id（输入框的 placeholder） */
  defaultModel: string
  /** 用户覆盖的模型 id；空串表示用默认 */
  override: string
  hasKey: boolean
}

export type VideoCreatorPayload = VideoCreator
export type VideoReportPayload = VideoReport
export type VideoEntryPayload = Pick<VideoReport, 'creatorId' | 'videoId' | 'title' | 'url' | 'publishedAt'> & {
  hasReport: boolean
}

export type DecisionNotePayload = DecisionNote
export type DecisionRecentPayload = ReviewedDecision

export interface DecisionsBridge {
  get: (itemId: string) => Promise<DecisionNotePayload | null>
  list: (itemIds: string[]) => Promise<DecisionNotePayload[]>
  recent: (days?: number) => Promise<DecisionRecentPayload[]>
  save: (input: { itemId: string; note: string; verifyAt?: number }) => Promise<{
    ok: boolean
    decision?: DecisionNotePayload
    error?: string
  }>
  remove: (itemId: string) => Promise<{ ok: boolean; error?: string }>
}

export type PushPlatform = 'feishu' | 'slack' | 'discord' | 'generic'

export interface PushStatePayload {
  enabled: boolean
  hasWebhook: boolean
  maskedWebhook?: string
  credentialError?: string
  platform: PushPlatform
  lastAt?: number
  lastError?: string
}

export interface PushBridge {
  get: () => Promise<PushStatePayload>
  set: (config: { enabled: boolean; webhookUrl?: string; platform: PushPlatform }) => Promise<{ ok: boolean; error?: string }>
  test: () => Promise<{ ok: boolean; error?: string }>
  detect: (url: string) => Promise<{ platform: PushPlatform }>
}

export interface EmailConfigPayload {
  enabled: boolean
  host: string
  port: number
  secure: boolean
  user: string
  from: string
  to: string
}

export interface EmailStatePayload extends EmailConfigPayload {
  hasPassword: boolean
  lastAt?: number
  lastError?: string
}

export interface EmailBridge {
  get: () => Promise<EmailStatePayload>
  set: (config: EmailConfigPayload & { password?: string }) => Promise<{ ok: boolean; error?: string }>
  test: () => Promise<{ ok: boolean; error?: string }>
}

export interface ShareBridge {
  start: (input: { title: string; html: string }) => Promise<{
    ok: boolean
    url?: string
    expiresAt?: number
    error?: string
  }>
  stop: () => Promise<{ ok: boolean }>
}

export interface EventNotePayload {
  eventKey: string
  note: string
  entityId?: string
  title?: string
  eventType?: string
  latestAt?: number
  createdAt: number
  updatedAt: number
}

export interface EntityPayload {
  id: string
  name: string
  kind: 'company' | 'person' | 'org' | 'technology'
  aliases: string[]
  count: number
  latestAt: number
}

export interface EntityItemPayload {
  id: string
  title: string
  url: string
  summary: string
  publishedAt?: number
  sourceName: string
}

export type EntityEvent =
  | 'funding'
  | 'product'
  | 'layoff'
  | 'regulation'
  | 'security'
  | 'research'
  | 'partnership'
  | 'other'

export interface EntityTimelineItemPayload {
  id: string
  title: string
  url: string
  summary: string
  at: number
  sourceName: string
  event: EntityEvent
}

export interface EntityPeriodPayload {
  current: number
  previous: number
  currentByEvent: Record<EntityEvent, number>
  previousByEvent: Record<EntityEvent, number>
}

export interface EntityTimelinePayload {
  items: EntityTimelineItemPayload[]
  period: EntityPeriodPayload
}

export interface EntityInputPayload {
  name: string
  kind: EntityPayload['kind']
  aliases: string[]
}

export interface MergeHistoryPayload {
  id: string
  entityId: string
  title: string
  newEventId: string
  at: number
}

export interface SemanticClaimPayload {
  id: string
  text: string
  candidates: Array<{ name: string; url: string }>
}

export interface SemanticBindingPayload {
  id: string
  sources: string[]
  confidence: number
  reason?: string
}

export interface ClaimsBridge {
  semanticBind: (claims: SemanticClaimPayload[]) => Promise<{
    ok: boolean
    bindings?: SemanticBindingPayload[]
    error?: string
  }>
}

export interface AuthUserPayload {
  id: string
  email: string
  provider: string
  createdAt?: string
}

export interface AuthStatusPayload {
  ok?: boolean
  configured: boolean
  signedIn: boolean
  user?: AuthUserPayload
  needsConfirmation?: boolean
  message?: string
  error?: string
}

export interface AuthBridge {
  status: () => Promise<AuthStatusPayload>
  config: () => Promise<{ configured: boolean; url: string; hasKey: boolean }>
  setConfig: (input: { url: string; key: string }) => Promise<AuthStatusPayload>
  signUp: (input: { email: string; password: string }) => Promise<AuthStatusPayload>
  signIn: (input: { email: string; password: string }) => Promise<AuthStatusPayload>
  github: () => Promise<AuthStatusPayload>
  signOut: () => Promise<AuthStatusPayload>
  onChanged: (cb: (status: AuthStatusPayload) => void) => () => void
}

export interface EventClusterPayload {
  key: string
  title: string
  event: EntityEvent
  items: EntityTimelineItemPayload[]
  sourceCount: number
  latestAt: number
  earliestAt: number
  manual?: boolean
}

export interface EventDetailPayload extends EventClusterPayload {
  decisions: DecisionNotePayload[]
  note: EventNotePayload | null
}

export interface EventsBridge {
  list: (input: { entityId: string }) => Promise<EventClusterPayload[]>
  get: (input: { entityId: string; key: string }) => Promise<EventDetailPayload | null>
  merge: (input: { entityId: string; keys: string[] }) => Promise<{ ok: boolean; key?: string; error?: string }>
  mergeHistory: () => Promise<MergeHistoryPayload[]>
  undoMerge: (input: { entityId: string; historyId: string }) => Promise<{ ok: boolean; error?: string }>
  split: (input: { entityId: string; key: string; itemIds: string[]; title?: string }) => Promise<{
    ok: boolean
    key?: string
    error?: string
  }>
  deleteManual: (eventKey: string) => Promise<{ ok: boolean; error?: string }>
  toStory: (input: { entityId: string; key: string; topicId: string; watch?: StoryWatch; allowUncovered?: boolean }) => Promise<WatchResult>
  noteSave: (input: {
    eventKey: string
    note: string
    entityId?: string
    title?: string
    eventType?: string
    latestAt?: number
  }) => Promise<{
    ok: boolean
    note?: EventNotePayload
    error?: string
  }>
  noteRemove: (eventKey: string) => Promise<{ ok: boolean; error?: string }>
  notesRecent: (days?: number) => Promise<EventNotePayload[]>
}

export interface EntitiesBridge {
  list: () => Promise<EntityPayload[]>
  items: (input: { id: string; limit?: number }) => Promise<EntityItemPayload[]>
  timeline: (input: { id: string; limit?: number }) => Promise<EntityTimelinePayload>
  create: (input: EntityInputPayload) => Promise<{ ok: boolean; entity?: EntityPayload; error?: string }>
  update: (input: EntityInputPayload & { id: string }) => Promise<{ ok: boolean; entity?: EntityPayload; error?: string }>
  remove: (id: string) => Promise<{ ok: boolean; error?: string }>
  rebuild: () => Promise<{ ok: boolean; linked: number }>
}

interface VideoListResult {
  ok: boolean
  creator?: VideoCreatorPayload
  videos?: VideoEntryPayload[]
  error?: string
}

export interface VideosBridge {
  creators: () => Promise<VideoCreatorPayload[]>
  addCreator: (input: string) => Promise<VideoListResult>
  removeCreator: (id: string) => Promise<{ ok: boolean; error?: string }>
  list: (creatorId: string) => Promise<VideoListResult>
  export: (videoId: string) => Promise<{ ok: boolean; path?: string; error?: string }>
  generate: (input: Pick<VideoEntryPayload, 'creatorId' | 'videoId'>) => Promise<{
    ok: boolean
    report?: VideoReportPayload
    error?: string
  }>
  removeReport: (videoId: string) => Promise<{ ok: boolean; error?: string }>
}

export interface ChatBridge {
  onUpdated: (cb: (threadId: string) => void) => () => void
  models: () => Promise<ChatModelPayload[]>
  ensure: (input: { topicId: string; briefDate?: string; model?: string }) => Promise<ChatThreadPayload | null>
  ensureItem: (input: { topicId: string; itemId: string; model?: string }) => Promise<ChatThreadPayload | null>
  ensureEvent: (input: {
    topicId: string
    eventKey: string
    title: string
    itemId?: string
    model?: string
  }) => Promise<ChatThreadPayload | null>
  messages: (threadId: string) => Promise<ChatMessagePayload[]>
  send: (input: {
    threadId: string
    text: string
    actionId?: 'ask' | 'summarize5' | 'compare' | 'why' | 'reorder'
    model?: string
    includePrevious?: boolean
  }) => Promise<{
    ok: boolean
    user?: ChatMessagePayload
    assistant?: ChatMessagePayload
    error?: string
    estimatedTokens?: number
    model?: string
  }>
  cancel: () => Promise<{ cancelled: boolean }>
  reset: (threadId: string) => Promise<{ ok: boolean; error?: string }>
  providers: () => Promise<ChatProviderPayload[]>
  setModel: (input: { provider: ProviderId; model: string }) => Promise<{ ok: boolean; error?: string }>
}

export interface DomainPayload {
  id: string
  name: string
  createdAt: number
  topicCount: number
}

export type PromptProfilePayload = PromptProfile & { builtin: boolean }
export type PromptVersionPayload = PromptProfileVersion
export type PromptDryRunPayload = PromptTrialResult
export type PromptEvaluationPayload = PromptEvaluation

type PromptWriteResult = { ok: true; profile: PromptProfilePayload } | { ok: false; error: string }

type ReplayHandle = { topicId: string; id: string }
type ReplaySearch = ReplayHandle & { query?: string; offset: number }

export interface SelectionReplayBridge {
  open(input: { topicId: string; maxItems: number }): Promise<ReplaySummary>
  materials(input: ReplaySearch & { filter?: ReplayFilter }): Promise<MaterialPage>
  history(input: ReplaySearch & { itemId?: string }): Promise<HistoryPage>
  close(input: ReplayHandle): Promise<void>
}

export interface PromptsBridge {
  list: () => Promise<PromptProfilePayload[]>
  save: (input: PromptSaveInput) => Promise<PromptWriteResult>
  remove: (id: string) => Promise<{ ok: boolean; error?: string }>
  versions: (id: string) => Promise<PromptVersionPayload[]>
  restore: (input: { id: string; version: number }) => Promise<PromptWriteResult>
  dryRun: (input: PromptTrialInput) => Promise<{ ok: boolean; result?: PromptDryRunPayload; error?: string }>
  evaluate: (input: TrialRating) => Promise<{ ok: boolean; error?: string }>
  evaluations: (topicId: string) => Promise<PromptEvaluationPayload[]>
}

export interface TopicPayload {
  id: string
  name: string
  domainId: string
  enabled: boolean
  hour: number
  minute: number
  /** 这个主题的编辑重点；只影响选题与解读，不改变简报格式 */
  editorialFocus?: string
  promptProfileId?: string
  selectionPolicy?: SelectionPolicy
  sourceCount: number
  hasBrief: boolean
  /** 最新一期简报的条目数；没有简报为 0，界面显示「—」 */
  todayCount: number
  /** 最新一期里尚未标记已读的条目数 */
  unreadCount: number
}

export interface OnboardingStatusPayload {
  shouldShow: boolean
  /** 首跑可用源数和源名示例，按方向 id 索引 */
  sourcePreviews: Record<string, { count: number; examples: string[] }>
  /** 当前引导版本 */
  version: number
  /** 用户完成的版本；没完成过是 0 */
  completedVersion: number
  /** 这次是按老用户放行的 */
  grandfathered: boolean
}

export type RunKindPayload = 'collect' | 'compose' | 'scheduled'

export interface RunStatusPayload {
  running: boolean
  kind?: RunKindPayload
  topicId?: string
  startedAt?: number
}

export interface RunProgressPayload {
  topicId?: string
  done: number
  total: number
  name: string
  ok: boolean
  n: number
}

/** 手动采集 / 首启生成第一份简报的统一返回 */
export interface RunNowPayload {
  ok: boolean
  date?: string
  nKept?: number
  nOk?: number
  nSources?: number
  degraded?: boolean
  noChange?: boolean
  notice?: string
  keptExisting?: boolean
  retainedReason?: string
  briefKind?: BriefKind
  /** 链接校验通过数 / 总数；没有链接时为 0 */
  linkGood?: number
  linkTotal?: number
  error?: string
}

export interface StatsOverviewPayload {
  items: number
  briefs: number
  read: number
  saved: number
  failingSources: number
  totalSources: number
  schemaVersion: number
}

export interface UpdateAssetPayload {
  name: string
  url: string
  size?: number
}

export interface UpdateCheckPayload {
  ok: boolean
  current: string
  latest?: string
  hasUpdate: boolean
  url?: string
  publishedAt?: string
  notes?: string
  download?: UpdateAssetPayload
  error?: string
}

export interface MeerkatBridge {
  stats?: {
    overview: () => Promise<StatsOverviewPayload>
  }
  update?: {
    current: () => Promise<string>
    latest: () => Promise<UpdateCheckPayload | null>
    check: () => Promise<UpdateCheckPayload>
    open: (url: string) => Promise<{ ok: boolean; error?: string }>
    onAvailable: (cb: (info: UpdateCheckPayload) => void) => () => void
  }
  stories?: StoriesBridge
  chat?: ChatBridge
  videos?: VideosBridge
  decisions?: DecisionsBridge
  push?: PushBridge
  deliveries?: {
    list(): Promise<import('../../../core/domain/delivery').DeliverySummary[]>
    retry(input: { id: string; attempt: number; confirmDuplicate: boolean }): Promise<{ ok: boolean; error?: string }>
  }
  email?: EmailBridge
  share?: ShareBridge
  entities?: EntitiesBridge
  events?: EventsBridge
  claims?: ClaimsBridge
  auth?: AuthBridge
  domains?: {
    list: () => Promise<DomainPayload[]>
    create: (input: { id?: string; name: string }) => Promise<{ ok: boolean; id?: string; error?: string }>
    rename: (input: { id: string; name: string }) => Promise<{ ok: boolean; error?: string }>
    remove: (id: string) => Promise<{ ok: boolean; error?: string }>
  }
  prompts?: PromptsBridge
  selectionReplay?: SelectionReplayBridge
  topics?: {
    list: () => Promise<TopicPayload[]>
    create: (input: {
      id: string
      name: string
      domainId?: string
      sourceIds?: string[]
      editorialFocus?: string
    }) => Promise<{ ok: boolean; id?: string; sourceCount?: number; error?: string }>
    update: (input: {
      id: string
      name?: string
      enabled?: boolean
      editorialFocus?: string
      promptProfileId?: string | null
      selectionPolicy?: SelectionPolicy
    }) => Promise<{ ok: boolean; error?: string }>
    removalImpact: (id: string) => Promise<TopicRemovalImpact | null>
    remove: (id: string) => Promise<{ ok: boolean; error?: string }>
    replaceSource: (input: SourceReplacement) => Promise<{ ok: boolean; error?: string }>
    sourceIds: (id: string) => Promise<string[]>
    setSources: (input: { topicId: string; sourceIds: string[] }) => Promise<{ ok: boolean; error?: string }>
  }
  ping: () => Promise<{ ok: boolean; version: string; ts: number }>
  briefLatest?: (topicId?: string) => Promise<BriefPayload | null>
  reviewWeek?: () => Promise<WeeklyReview>
  briefByDate?: (date: string, topicId?: string) => Promise<BriefPayload | null>
  briefList?: (topicId?: string) => Promise<BriefListEntry[]>
  sources?: SourcesBridge
  flags?: FlagsBridge
  items?: {
    search: (input: {
      q: string
      bucket?: string
      sourceId?: string
      /** 只搜最近 N 天 */
      days?: number
      sort?: 'score' | 'time'
    }) => Promise<SearchResult>
  }
  key?: {
    all: () => Promise<KeyStatusPayload[]>
    status: (provider: ProviderId) => Promise<KeyStatusPayload>
    set: (input: { provider: ProviderId; value: string }) => Promise<{ ok: boolean; error?: string }>
    clear: (provider: ProviderId) => Promise<{ ok: boolean; error?: string }>
    importDsh: () => Promise<{ ok: boolean; masked?: string; error?: string }>
  }
  feedback?: {
    compose: (input: {
      category: 'bug' | 'idea' | 'source' | 'other'
      message: string
      includeDiagnostics: boolean
    }) => Promise<{ ok: boolean; title?: string; body?: string; issueUrl?: string; error?: string }>
    save: (text: { title: string; body: string }) => Promise<{ ok: boolean; path?: string; error?: string }>
    copy: (text: string) => Promise<{ ok: boolean; error?: string }>
  }
  schedule?: {
    get: (topicId: string) => Promise<SchedulePayload>
    set: (cfg: {
      topicId: string
      enabled: boolean
      hour: number
      minute: number
    }) => Promise<{ ok: boolean; error?: string }>
  }
  prefs?: {
    get: () => Promise<{ autoLaunch: AutoLaunchState }>
    setAutoLaunch: (enabled: boolean) => Promise<{ ok: boolean; error?: string; autoLaunch?: AutoLaunchState }>
  }
  onboarding?: {
    get: () => Promise<OnboardingStatusPayload>
    start: (input: { topicId: string }) => Promise<RunNowPayload>
    complete: (input: { skipped: true }) => Promise<{ ok: boolean; error?: string }>
  }
  runNow?: (topicId?: string) => Promise<RunNowPayload>
  composeNow?: (topicId?: string) => Promise<RunNowPayload>
  cancelRun?: () => Promise<{ ok: boolean; cancelled: boolean }>
  runStatus?: () => Promise<RunStatusPayload>
  onRunProgress?: (cb: (p: RunProgressPayload) => void) => () => void
  exportBrief?: (
    input:
      | { format: 'md'; topicId: string; date: string }
      | { format: 'html' | 'pdf'; topicId: string; date: string; html: string }
  ) => Promise<{ ok: boolean; path?: string; error?: string }>
  exportDiagnostic?: () => Promise<{ ok: boolean; path?: string; summary?: string; error?: string }>
  copyRich?: (input: { html: string; text: string }) => Promise<{ ok: boolean; error?: string }>
  onBriefUpdated?: (cb: () => void) => () => void
}

declare global {
  interface Window {
    meerkat?: MeerkatBridge
  }
}
