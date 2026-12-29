/**
 * 存储端口：接口由 core 拥有，适配器去实现（依赖倒置，见 ADR-1）。
 *
 * 设计取舍：方法全部同步。better-sqlite3 是同步 API，本地单文件库延迟在微秒级，
 * 引入 async 只会让调用方到处 await 而没有收益。将来若换远程存储再改端口。
 */
import type {
  Item, ItemFlags, Brief, RunRecord, Source, Topic, Domain, ChatThread, ChatStoredMessage, Story, PromptProfile, PromptProfileVersion, PromptEvaluation,
  VideoCreator, VideoReport, DecisionNote, Entity, EventNote, ManualEvent, StoryBasis, StoryEvidence, ItemOrigins, StorySubject, StoryUpdate
} from '../domain/types'
import type { PendingStoryUpdate, StoryUpdateId, StoryUpdateInfo } from '../domain/story'
import type { Fact } from '../domain/story-claim'
import type { ProductId, ReleaseObservation, ReleaseScan } from '../domain/product'

export interface SourceRemovalImpact {
  items: number
  decisions: number
  saved: number
  /** 关联事件判断、评论或跟踪的素材数，同一条只计一次。 */
  linkedItems: number
  action: 'archive' | 'delete'
}

export interface SourceStore {
  list(): Source[]
  get(id: string): Source | undefined
  upsert(source: Source): void
  upsertMany(sources: Source[]): void
  removalImpact(id: string): SourceRemovalImpact
  /** Archive referenced sources. Otherwise promote shared reports and their entity links atomically. */
  remove(id: string): SourceRemovalImpact
  /** Count parsed records before local filters. An empty list preserves lastContentAt. */
  recordSuccess(id: string, parsedCount: number, ms: number, observedAt?: number): void
  /** A failed request says nothing about the list. A rejected empty list counts toward both streaks. */
  recordFailure(id: string, error: string, cause?: 'empty'): void
}

export interface SearchOptions {
  limit?: number
  bucket?: string
  sourceId?: string
  /** 只返回此时间之后发布的条目；没有发布时间时按抓取时间算 */
  sinceTs?: number
  /** 相关度（默认）或最新 */
  sort?: 'score' | 'time'
}

/** Only a verified historical observation may supply an earlier change time. */
export type CollectedItem = Item & { changedAt?: number }

export interface ItemStore {
  /** Both write paths maintain entity links for the stored primary text in the same transaction. */
  upsertMany(items: Item[]): number
  /** Persist one collection and return all observed IDs, including reports merged for display. */
  recordCollection(observations: CollectedItem[], displayed: Item[], batchId?: number): string[]
  /** One entry per requested article ID, including disabled sources and empty lists for missing IDs. */
  origins(itemIds: string[]): ItemOrigins[]
  /** 历史引用可以长于原始条目，只有仍在库中的条目可以写标记。 */
  existingIds(ids: string[]): Set<string>
  /** Resolve live citation origins in one read, including other sources of a shared report. */
  citationSources(ids: string[]): Map<string, Pick<Source, 'name' | 'kind'>[]>
  /** An article is archived only when all its sources are disabled and detached. */
  archivedIds(ids: string[]): Set<string>
  /** Restrict collected articles to actual observations in the batch. Standalone imports have no batch. */
  trackingCandidates(ids: string[], sourceIds?: string[], batchId?: number): Array<Item & { changedAt: number }>
  /** One report per explicit ID. Prefer active topic sources, then the latest observation, then source ID. */
  representatives(ids: string[], topicId?: string): Map<string, Item & { changedAt: number }>
  /** Supplementary reports must match on the selected text and belong to the topic when specified. */
  relatedReports(keywords: string[], topicId?: string): Item[]
  /** With a topic, select its representative. Without one, return the stored primary report. */
  get(id: string, topicId?: string): Item | undefined
  recentTitles(sourceId: string, limit: number): string[]
  /** Without citation IDs, only an exact URL with one stored report can identify an item. */
  uniqueIdsByUrls(urls: string[]): Record<string, string>
  /** 按发布时间倒序，取窗口内的条目 */
  since(ts: number, limit?: number): Item[]
  /** 取主题窗口内所有候选，模型预算由选材策略统一处理。 */
  forTopicSince(topicId: string, ts: number): Item[]
  /** 已写过简报的条目 id；按主题过滤，不同主题互不吞并 */
  briefedIds(sinceTs: number, topicId?: string): Set<string>
  /** 在 beforeTs 之前推送过的条目（重新成稿时用来排除"以前推过"的旧闻） */
  briefedIdsBefore(sinceTs: number, beforeTs: number, topicId?: string): Set<string>
  markBriefed(ids: string[], ts: number, topicId?: string): void
  /** 全文检索；空查询返回空数组 */
  search(query: string, opts?: SearchOptions): Item[]
  /** 按发布时间倒序取所有条目（有上限，防止诊断页一次拉爆） */
  all(limit?: number): Item[]
  /** Read primary reports in key order for bounded entity reindexing. */
  textBatches(): Iterable<Array<Pick<Item, 'id' | 'title' | 'summary' | 'url'>>>
  count(): number
}

export interface DomainStore {
  list(): Domain[]
  get(id: string): Domain | undefined
  upsert(domain: Domain): void
  remove(id: string): void
}

export interface TopicRemovalImpact {
  briefs: number
  evaluations: number
  threads: number
  stories: number
}

export interface TopicStore {
  list(): Topic[]
  get(id: string): Topic | undefined
  upsert(topic: Topic): void
  removalImpact(id: string): TopicRemovalImpact
  remove(id: string): void
  /** 主题收录的源 id；没有归属的源不会参与这个主题的采集 */
  sourceIds(topicId: string): string[]
  setSources(topicId: string, sourceIds: string[]): void
  addSource(topicId: string, sourceId: string): void
  removeSource(topicId: string, sourceId: string): void
}

export interface BriefStore {
  save(brief: Brief): void
  /** 不传 topicId 时不限主题（诊断与旧脚本用） */
  latest(topicId?: string): Brief | undefined
  byDate(date: string, topicId?: string): Brief | undefined
  list(limit?: number, topicId?: string): Brief[]
  /** 按业务日期闭区间取每个主题每天最后一期，不读取正文。 */
  editions(from: string, through: string): Pick<Brief, 'date' | 'topicId' | 'model' | 'irJson'>[]
  /** 全部简报期数，用于设置页的数据概览 */
  count(): number
}

export interface ChatStore {
  threads(topicId?: string): ChatThread[]
  get(id: string): ChatThread | undefined
  /** 同一主题同一天的会话（P0：一个位置一段对话） */
  findByDate(topicId: string, briefDate: string): ChatThread | undefined
  /** 某条新闻的评论串（一个条目一段） */
  findByItem(topicId: string, itemId: string): ChatThread | undefined
  /** 某个事件的评论串（一个事件一段） */
  findByEvent(topicId: string, eventKey: string): ChatThread | undefined
  create(thread: ChatThread): void
  update(id: string, patch: { title?: string; model?: string; updatedAt?: number }): void
  remove(id: string): void
  messages(threadId: string): ChatStoredMessage[]
  addMessage(message: ChatStoredMessage): void
}

/** Omit threadId to preserve the current thread. Explicit undefined detaches it. */
export type StoryPatch = Partial<Pick<Story,
  'status' | 'missCount' | 'lastMatchAt' | 'lastPromptAt' | 'updatedAt' | 'title' | 'aliases' |
  'threadId' | 'watch' | 'coverageWarning' | 'members' | 'check'
>>

export interface StorySummary extends Story {
  judgment?: string
  updates: StoryUpdateInfo[]
  /** All unacknowledged immediate changes, including those beyond the preview. */
  pendingCount: number
  /** The five newest pending changes. Neither delivery nor listing acknowledges them. */
  pending: PendingStoryUpdate[]
  hasEarlier: boolean
  itemCount: number
  nodeCount: number
  latest?: { title: string; at: number; url: string; sourceName: string }
  latestEvent?: { title: string; date: string }
}

export interface ReleaseStatus extends Omit<ReleaseScan, 'records'> {
  batchId: number
  observedAt: number
}

export interface StoryStore {
  /** Capture the current trigger revisions without any private text. */
  basis(id: string): StoryBasis
  /** Latest progress and a bounded pending preview. History and timelines load on demand. */
  summaries(): StorySummary[]
  /** Read up to five unacknowledged changes without advancing the read state. */
  pendingPage(id: string, offset: number): PendingStoryUpdate[]
  /** Four reminders before the latest, with the same interpretation as the summary. */
  earlierUpdates(id: string): StoryUpdateInfo[]
  timeline(id: string): { storyId: string; timeline: unknown } | undefined
  create(story: Story): void
  get(id: string): Story | undefined
  list(status?: Story['status']): Story[]
  byThread(threadId: string): Story | undefined
  update(id: string, patch: StoryPatch): void
  /** Commit one state per release ID with the scan status. A stale or repeated batch returns false. */
  recordReleases(productId: ProductId, scan: ReleaseScan, batchId: number, observedAt: number): boolean
  /** The latest accepted scan, including outstanding gaps even when it delivered no records. */
  releaseStatus(productId: ProductId): ReleaseStatus | undefined
  /** One observation interval per consecutive release state, oldest first, shared across topics. */
  releaseHistory(productId: ProductId, limit?: number): ReleaseObservation[]
  /** Immediate releases and corrections in commit order. Acknowledging an update retains it here. */
  releaseUpdates(storyId: string): StoryUpdate[]
  /** 已经挂到这条 story 上的条目 id */
  itemIds(storyId: string): string[]
  /** 最新挂上来的素材（跟踪页"最近进展"用） */
  latestItem(storyId: string): { title: string; at: number } | undefined
  /** Capture current articles as a baseline. Identical snapshots keep their original time. */
  addItems(storyId: string, itemIds: string[], ts: number): number
  /** Keep the latest article snapshot and each accepted fact independently. Reprints carry no new fact. */
  recordEvidence(storyId: string, observations: { evidence: StoryEvidence; fact: Fact | undefined }[], ts: number): number
  /** Latest accepted snapshot per article, newest first. */
  evidence(storyId: string, itemIds?: string[]): StoryEvidence[]
  /** Read distinct states in the requested scopes, plus the latest context and any named report's history. */
  comparison(storyId: string, input: { subjects: StorySubject[]; targetIds: string[]; reportUrls: string[] }): {
    known: StoryEvidence[]
    history: StoryUpdate[]
  }
  addUpdate(update: StoryUpdate): void
  /** Acknowledge exactly one change. Return false if it is absent or no longer pending. */
  markUpdateRead(id: StoryUpdateId): boolean
  updates(storyId: string, limit?: number): StoryUpdate[]
  updatesSince(since: number): Array<StoryUpdateInfo & { storyTitle: string }>
  remove(id: string): void
}

export interface PromptProfileStore {
  list(): PromptProfile[]
  get(id: string): PromptProfile | undefined
  create(profile: PromptProfile): void
  /** Archive the previous revision and write the new revision atomically. */
  update(id: string, patch: { name?: string; systemMd?: string }): PromptProfile | undefined
  versions(id: string): PromptProfileVersion[]
  /** Restore the historical text as a new revision, keeping the current name. */
  restore(id: string, version: number): PromptProfile | undefined
  /** Delete the profile and its history and return all bound topics to the built-in template. */
  remove(id: string): void
  /** 人工评测记录，按时间倒序 */
  evaluations(topicId: string, limit?: number): PromptEvaluation[]
  addEvaluation(evaluation: PromptEvaluation): void
}

export interface RunStore {
  start(record: RunRecord): void
  finish(id: string, patch: Partial<RunRecord>): void
  recent(limit?: number): RunRecord[]
}

export interface FlagStore {
  get(itemId: string): ItemFlags | undefined
  getMany(itemIds: string[]): ItemFlags[]
  set(itemId: string, patch: Partial<Omit<ItemFlags, 'itemId'>>): void
  /** 已读/收藏列表，供界面筛选 */
  byFlag(flag: 'isRead' | 'isSaved' | 'isHidden', value: boolean): string[]
}

export interface SettingsStore {
  get<T = unknown>(key: string): T | undefined
  set(key: string, value: unknown): void
  all(): Record<string, unknown>
}

export interface VideoStore {
  listCreators(): VideoCreator[]
  getCreator(id: string): VideoCreator | undefined
  upsertCreator(creator: VideoCreator): void
  removeCreator(id: string): void
  listReports(creatorId?: string): VideoReport[]
  getReport(videoId: string): VideoReport | undefined
  saveReport(report: VideoReport): void
  removeReport(videoId: string): void
}

export interface ReviewedDecision extends DecisionNote {
  title?: string
  url?: string
  sourceName?: string
  publishedAt?: number
}

export interface DecisionStore {
  get(itemId: string): DecisionNote | undefined
  listByIds(itemIds: string[]): DecisionNote[]
  recent(sinceTs: number, limit?: number): DecisionNote[]
  /** 周回顾需要原文信息和完整的时间范围，左闭右开。 */
  review(from: number, until: number, limit?: number): ReviewedDecision[]
  upsert(note: DecisionNote): void
  remove(itemId: string): void
}

export interface TimelineQuery {
  /** 通常取最近若干条。恢复旧判断时只查业务日期附近的时间段，右端点不包含在内。 */
  limit?: number
  windows?: [number, number][]
  /** 已保存的成员即使不在当前倒排或时间范围内也需保留。 */
  extraIds: string[]
}

export interface TimelineEntry {
  id: string
  title: string
  summary: string
  url: string
  at: number
  sourceName: string
}

export interface EntityStore {
  list(): Entity[]
  get(id: string): Entity | undefined
  upsert(entity: Entity): void
  remove(id: string): void
  /** 批量建立「实体 → 条目」关系；重复插入忽略 */
  link(entityId: string, itemIds: string[]): void
  clearLinks(entityId?: string): void
  itemIds(entityId: string): string[]
  timeline(entityId: string, query: TimelineQuery): TimelineEntry[]
  counts(): Array<{ entityId: string; count: number; latestAt: number }>
  linkCount(): number
}

export interface EventNoteStore {
  get(eventKey: string): EventNote | undefined
  recent(sinceTs: number, limit?: number): EventNote[]
  review(from: number, until: number): EventNote[]
  upsert(note: EventNote): void
  remove(eventKey: string): void
}

export interface ManualEventStore {
  list(entityId?: string): ManualEvent[]
  get(id: string): ManualEvent | undefined
  byKey(eventKey: string): ManualEvent | undefined
  /** 当前仍有判断、评论或跟踪的事件，含尚未还原快照的旧键。 */
  referencedKeys(): Set<string>
  /** 旧版判断和评论已关联、尚未创建成员快照的键。 */
  unboundKeys(): string[]
  upsert(event: ManualEvent): void
  remove(id: string): void
}

export interface Store {
  checks: import('../domain/check-history').CheckStore
  rechecks: import('../domain/recheck').RecheckStore
  deliveries: import('../domain/delivery').DeliveryStore
  sources: SourceStore
  domains: DomainStore
  topics: TopicStore
  items: ItemStore
  briefs: BriefStore
  chat: ChatStore
  stories: StoryStore
  prompts: PromptProfileStore
  runs: RunStore
  flags: FlagStore
  settings: SettingsStore
  videos: VideoStore
  decisions: DecisionStore
  entities: EntityStore
  eventNotes: EventNoteStore
  manualEvents: ManualEventStore
  /** 当前 schema 版本，便于诊断包记录 */
  schemaVersion(): number
  /** 在单个事务里执行；导入配置这类多步写入必须原子完成 */
  transaction<T>(fn: () => T): T
  close(): void
}
