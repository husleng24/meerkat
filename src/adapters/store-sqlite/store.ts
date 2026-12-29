import { checkStore } from './checks'
import { recheckStore } from './rechecks'
import { deliveryStore } from './deliveries'
import type { DB } from './db'
import { openDatabase, schemaVersion } from './db'
import { lastRunKey, latestCollectionKey, skippedSlotKey } from '../../core/domain/schedule'
import { entityMatcher } from '../../core/domain/entity'
import { withoutEstimatedDate } from '../../core/pipeline/dates'
import type { ReleaseStatus, ReviewedDecision, StorySummary } from '../../core/ports/store'
import type { ProductId, ReleaseObservation, ReleaseRecord, ReleaseScan } from '../../core/domain/product'
import { basisStatus, comparisonKey, describeStoryUpdate, factIndex, storyChangeKey, type StoryUpdateId } from '../../core/domain/story'
import { inspect } from '../../core/domain/story-claim'
import type {
  Store, SourceStore, ItemStore, CollectedItem, BriefStore, RunStore, FlagStore, SettingsStore, SearchOptions, TopicStore,
  DomainStore, ChatStore, StoryStore, StoryPatch, VideoStore, DecisionStore, EntityStore, EventNoteStore, ManualEventStore,
  PromptProfileStore, SourceRemovalImpact, TopicRemovalImpact, TimelineEntry, TimelineQuery
} from '../../core/ports/store'
import type {
  Domain,
  Item, ItemFlags, Brief, RunRecord, Source, SourceKind, Bucket, Tier, Topic, ChatThread, ChatStoredMessage, ChatRole, Story, PromptProfile, PromptProfileVersion, PromptEvaluation,
  VideoCreator, VideoReport, DecisionNote, Entity, EventNote, ManualEvent, StoryBasis, StoryEvidence, StoryUpdate
} from '../../core/domain/types'

const now = (): number => Date.now()
const bool = (v: unknown): boolean => v === 1 || v === true
const int = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0))

interface SourceRow {
  id: string; name: string; kind: string; url: string | null; channel_id: string | null
  tier: number; bucket_hint: string; window_hours: number | null; always_keep: number
  insecure: number; parser: string | null; enabled: number; last_ok_at: number | null
  last_content_at: number | null; empty_streak: number
  fail_streak: number; last_error: string | null; avg_items: number | null; avg_ms: number | null
  created_at: number; updated_at: number
}
interface ItemRow {
  id: string; source_id: string; title: string; url: string; author: string | null
  published_at: number | null; summary: string; bucket: string; score: number
  formula_version: number; points: number | null; comments: number | null
  also_in: string; fetched_at: number
}
interface BriefRow {
  id: string; date: string; topic_id: string; markdown: string; ir_json: string | null
  model: string; tokens_in: number; tokens_out: number; link_check: string | null; created_at: number
}
interface RunRow {
  id: string; started_at: number; finished_at: number | null
  n_sources: number; n_raw: number; n_kept: number; errors_json: string | null
}
interface FlagRow {
  item_id: string; is_read: number; is_saved: number; is_hidden: number
  briefed_at: number | null; noted_at: number | null
}
interface SettingRow { key: string; value: string }
interface ChatThreadRow {
  id: string; title: string; topic_id: string; brief_date: string | null; brief_revision: string | null
  scope: string; item_id: string | null; event_key: string | null
  model: string; created_at: number; updated_at: number; archived: number
}
interface StoryRow extends BasisRow {
  id: string; title: string; query: string; aliases_json: string
  event_key: string | null; product_id: ProductId | null; members_json: string | null
  watch_json: string | null; coverage_warning: string | null; check_json: string | null
  topic_id: string; item_id: string | null; thread_id: string | null
  status: string; miss_count: number; last_match_at: number | null
  last_prompt_at: number | null; created_at: number; updated_at: number
}
interface StoryUpdateRow { story_id: string; batch_id: number; at: number; detail_json: string }
interface BasisRow { watch_revision: number; judgment_revision: string | null }
type StorySummaryRow = StoryRow & (StoryUpdateRow | { detail_json: null }) & {
  judgment: string | null; item_count: number; has_earlier: number
  pending_count: number; pending_json: string
  latest_title: string | null; latest_at: number | null; node_count: number
  latest_url: string | null; latest_source: string | null
  event_title: string | null; event_date: string | null
}

interface VideoCreatorRow {
  id: string; channel_id: string; name: string; handle: string | null
  created_at: number; updated_at: number
}

interface VideoReportRow {
  id: string; creator_id: string; video_id: string; title: string; url: string
  published_at: number | null; duration_sec: number | null; language: string | null
  transcript_md: string; summary_md: string; model: string
  created_at: number; updated_at: number
}

interface DecisionRow {
  item_id: string; note: string; verify_at: number | null
  created_at: number; updated_at: number
}

interface EntityRow {
  id: string; name: string; kind: string; aliases_json: string
  created_at: number; updated_at: number
}

interface EventNoteRow {
  event_key: string; note: string; created_at: number; updated_at: number
  entity_id: string | null; title: string | null; event_type: string | null; latest_at: number | null
}

interface ManualEventRow {
  id: string; entity_id: string; title: string; event: string
  event_key: string | null
  item_ids_json: string; created_at: number; updated_at: number
}

interface ChatMessageRow {
  id: string; thread_id: string; role: string; content: string; model: string | null
  tokens_in: number | null; tokens_out: number | null; context_json: string | null; created_at: number
}
interface TopicRow {
  id: string; name: string; domain_id: string; enabled: number; hour: number; minute: number
  editorial_focus: string | null
  prompt_profile_id: string | null
  selection_policy_json: string | null
  created_at: number; updated_at: number
}

interface DomainRow {
  id: string; name: string; created_at: number
}

const toSource = (r: SourceRow): Source => ({
  id: r.id,
  name: r.name,
  kind: r.kind as SourceKind,
  ...(r.url !== null ? { url: r.url } : {}),
  ...(r.channel_id !== null ? { channelId: r.channel_id } : {}),
  tier: r.tier as Tier,
  bucketHint: r.bucket_hint as Bucket,
  ...(r.window_hours !== null ? { windowHours: r.window_hours } : {}),
  ...(bool(r.always_keep) ? { alwaysKeep: true } : {}),
  ...(bool(r.insecure) ? { insecure: true } : {}),
  ...(r.parser !== null ? { parser: r.parser } : {}),
  enabled: bool(r.enabled),
  ...(r.last_ok_at !== null ? { lastOkAt: r.last_ok_at } : {}),
  ...(r.last_content_at !== null ? { lastContentAt: r.last_content_at } : {}),
  emptyStreak: r.empty_streak,
  failStreak: r.fail_streak,
  ...(r.last_error !== null ? { lastError: r.last_error } : {}),
  ...(r.avg_items !== null ? { avgItems: r.avg_items } : {}),
  ...(r.avg_ms !== null ? { avgMs: r.avg_ms } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toItem = (r: ItemRow): Item => ({
  id: r.id,
  sourceId: r.source_id,
  title: r.title,
  url: r.url,
  ...(r.author !== null ? { author: r.author } : {}),
  ...(r.published_at !== null ? { publishedAt: r.published_at } : {}),
  summary: r.summary,
  bucket: r.bucket as Bucket,
  score: r.score,
  formulaVersion: r.formula_version,
  ...(r.points !== null ? { points: r.points } : {}),
  ...(r.comments !== null ? { comments: r.comments } : {}),
  alsoIn: safeParseArray(r.also_in),
  fetchedAt: r.fetched_at
})

const toTopic = (r: TopicRow): Topic => ({
  id: r.id,
  name: r.name,
  domainId: r.domain_id,
  enabled: bool(r.enabled),
  hour: r.hour,
  minute: r.minute,
  ...(r.editorial_focus !== null && r.editorial_focus.trim() !== ''
    ? { editorialFocus: r.editorial_focus }
    : {}),
  ...(r.prompt_profile_id !== null ? { promptProfileId: r.prompt_profile_id } : {}),
  ...(r.selection_policy_json !== null
    ? { selectionPolicy: JSON.parse(r.selection_policy_json) as Topic['selectionPolicy'] }
    : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toChatThread = (r: ChatThreadRow): ChatThread => ({
  id: r.id,
  title: r.title,
  topicId: r.topic_id,
  scope: r.scope === 'item' ? 'item' : r.scope === 'event' ? 'event' : 'brief',
  ...(r.item_id !== null ? { itemId: r.item_id } : {}),
  ...(r.event_key !== null ? { eventKey: r.event_key } : {}),
  ...(r.brief_date !== null ? { briefDate: r.brief_date } : {}),
  ...(r.brief_revision !== null ? { briefRevision: r.brief_revision } : {}),
  model: r.model,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  archived: bool(r.archived)
})

function currentCheck(row: StoryRow) {
  const check = row.check_json ? JSON.parse(row.check_json) as Story['check'] : undefined
  // Older rows appended the rule outcome to the independent source warning.
  const warning = check?.outcome === 'unsupported'
    ? row.coverage_warning?.replace(/(?:^|。)无法核对跟踪对象或提醒条件，请检查目标和设置$/, '')
    : row.coverage_warning
  return {
    check: check && !basisStatus(check.basis, toBasis(row)) ? check : undefined,
    ...(warning ? { coverageWarning: warning } : {})
  }
}

const toStory = (r: StoryRow): Story => ({
  id: r.id,
  title: r.title,
  query: r.query,
  aliases: JSON.parse(r.aliases_json) as string[],
  topicId: r.topic_id,
  ...(r.item_id !== null ? { itemId: r.item_id } : {}),
  ...(r.thread_id !== null ? { threadId: r.thread_id } : {}),
  ...(r.event_key !== null ? { eventKey: r.event_key } : {}),
  ...(r.product_id !== null ? { productId: r.product_id } : {}),
  ...(r.members_json ? { members: JSON.parse(r.members_json) as Story['members'] } : {}),
  ...(r.watch_json ? { watch: JSON.parse(r.watch_json) as Story['watch'] } : {}),
  ...currentCheck(r),
  status: r.status === 'paused' || r.status === 'archived' ? r.status : 'active',
  missCount: r.miss_count,
  ...(r.last_match_at !== null ? { lastMatchAt: r.last_match_at } : {}),
  ...(r.last_prompt_at !== null ? { lastPromptAt: r.last_prompt_at } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toStoryUpdate = (r: StoryUpdateRow): StoryUpdate => ({
  ...JSON.parse(r.detail_json),
  storyId: r.story_id,
  batchId: r.batch_id,
  at: r.at
})

const toVideoCreator = (r: VideoCreatorRow): VideoCreator => ({
  id: r.id,
  channelId: r.channel_id,
  name: r.name,
  ...(r.handle !== null ? { handle: r.handle } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toVideoReport = (r: VideoReportRow): VideoReport => ({
  id: r.id,
  creatorId: r.creator_id,
  videoId: r.video_id,
  title: r.title,
  url: r.url,
  ...(r.published_at !== null ? { publishedAt: r.published_at } : {}),
  ...(r.duration_sec !== null ? { durationSec: r.duration_sec } : {}),
  ...(r.language !== null ? { language: r.language } : {}),
  transcriptMd: r.transcript_md,
  summaryMd: r.summary_md,
  model: r.model,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toDecision = (r: DecisionRow): DecisionNote => ({
  itemId: r.item_id,
  note: r.note,
  ...(r.verify_at !== null ? { verifyAt: r.verify_at } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toEntity = (r: EntityRow): Entity => ({
  id: r.id,
  name: r.name,
  kind: r.kind as Entity['kind'],
  aliases: safeParseArray(r.aliases_json),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toEventNote = (r: EventNoteRow): EventNote => ({
  eventKey: r.event_key,
  note: r.note,
  ...(r.entity_id !== null ? { entityId: r.entity_id } : {}),
  ...(r.title !== null ? { title: r.title } : {}),
  ...(r.event_type !== null ? { eventType: r.event_type } : {}),
  ...(r.latest_at !== null ? { latestAt: r.latest_at } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toManualEvent = (r: ManualEventRow): ManualEvent => ({
  id: r.id,
  entityId: r.entity_id,
  ...(r.event_key !== null ? { eventKey: r.event_key } : {}),
  title: r.title,
  event: r.event,
  itemIds: safeParseArray(r.item_ids_json),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const toChatMessage = (r: ChatMessageRow): ChatStoredMessage => ({
  id: r.id,
  threadId: r.thread_id,
  role: r.role as ChatRole,
  content: r.content,
  ...(r.model !== null ? { model: r.model } : {}),
  ...(r.tokens_in !== null ? { tokensIn: r.tokens_in } : {}),
  ...(r.tokens_out !== null ? { tokensOut: r.tokens_out } : {}),
  ...(r.context_json !== null ? { contextJson: r.context_json } : {}),
  createdAt: r.created_at
})

const toBrief = (r: BriefRow): Brief => ({
  id: r.id,
  date: r.date,
  topicId: r.topic_id,
  markdown: r.markdown,
  ...(r.ir_json !== null ? { irJson: r.ir_json } : {}),
  model: r.model,
  tokensIn: r.tokens_in,
  tokensOut: r.tokens_out,
  ...(r.link_check !== null ? { linkCheck: r.link_check } : {}),
  createdAt: r.created_at
})

const toRun = (r: RunRow): RunRecord => ({
  id: r.id,
  startedAt: r.started_at,
  ...(r.finished_at !== null ? { finishedAt: r.finished_at } : {}),
  nSources: r.n_sources,
  nRaw: r.n_raw,
  nKept: r.n_kept,
  ...(r.errors_json !== null ? { errorsJson: r.errors_json } : {})
})

const toFlags = (r: FlagRow): ItemFlags => ({
  itemId: r.item_id,
  isRead: bool(r.is_read),
  isSaved: bool(r.is_saved),
  isHidden: bool(r.is_hidden),
  ...(r.briefed_at !== null ? { briefedAt: r.briefed_at } : {}),
  ...(r.noted_at !== null ? { notedAt: r.noted_at } : {})
})

function safeParseArray(s: string): string[] {
  try {
    const v: unknown = JSON.parse(s)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** FTS5 查询串：整体当一个短语，避免用户输入里的运算符导致语法错误 */
function ftsPhrase(q: string): string {
  return `"${q.replace(/"/g, '""')}"`
}

/** 快照保留事件身份，是否仍有个人记录以引用方为准。 */
const REFERENCED_EVENT_KEYS = `
  SELECT event_key FROM event_notes
  UNION SELECT event_key FROM chat_threads WHERE event_key IS NOT NULL
  UNION SELECT event_key FROM stories WHERE event_key IS NOT NULL
`

class SqliteSourceStore implements SourceStore {
  constructor(private db: DB) {}

  list(): Source[] {
    return (this.db.prepare('SELECT * FROM sources ORDER BY tier ASC, id ASC').all() as SourceRow[]).map(toSource)
  }
  get(id: string): Source | undefined {
    const r = this.db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as SourceRow | undefined
    return r ? toSource(r) : undefined
  }
  upsert(s: Source): void {
    this.upsertMany([s])
  }
  upsertMany(list: Source[]): void {
    const stmt = this.db.prepare(`
      INSERT INTO sources (id,name,kind,url,channel_id,tier,bucket_hint,window_hours,always_keep,
                           insecure,parser,enabled,last_ok_at,fail_streak,last_error,avg_items,avg_ms,
                           last_content_at,empty_streak,created_at,updated_at)
      VALUES (@id,@name,@kind,@url,@channel_id,@tier,@bucket_hint,@window_hours,@always_keep,
              @insecure,@parser,@enabled,@last_ok_at,@fail_streak,@last_error,@avg_items,@avg_ms,
              @last_content_at,@empty_streak,@created_at,@updated_at)
      ON CONFLICT(id) DO UPDATE SET
        name=excluded.name, kind=excluded.kind, url=excluded.url, channel_id=excluded.channel_id,
        tier=excluded.tier, bucket_hint=excluded.bucket_hint, window_hours=excluded.window_hours,
        always_keep=excluded.always_keep, insecure=excluded.insecure, parser=excluded.parser,
        enabled=excluded.enabled, updated_at=excluded.updated_at
    `)
    const ts = now()
    this.db.transaction((rows: Source[]) => {
      for (const s of rows) {
        stmt.run({
          id: s.id, name: s.name, kind: s.kind,
          url: s.url ?? null, channel_id: s.channelId ?? null,
          tier: s.tier, bucket_hint: s.bucketHint,
          window_hours: s.windowHours ?? null,
          always_keep: s.alwaysKeep ? 1 : 0, insecure: s.insecure ? 1 : 0,
          parser: s.parser ?? null, enabled: s.enabled ? 1 : 0,
          last_ok_at: s.lastOkAt ?? null, fail_streak: s.failStreak,
          last_content_at: s.lastContentAt ?? null, empty_streak: s.emptyStreak ?? 0,
          last_error: s.lastError ?? null,
          avg_items: s.avgItems ?? null, avg_ms: s.avgMs ?? null,
          created_at: s.createdAt ?? ts, updated_at: ts
        })
      }
    })(list)
  }
  removalImpact(id: string): SourceRemovalImpact {
    // 同时保留事件全体成员、评论锚点和后续跟踪报道。旧手动事件的键由 id 派生。
    const counts = this.db.prepare(`
      WITH linked_items(item_id) AS (
        SELECT member.value FROM manual_events m, json_each(m.item_ids_json) member
        WHERE COALESCE(m.event_key, 'manual:' || m.id) IN (${REFERENCED_EVENT_KEYS})
        UNION SELECT item_id FROM chat_threads WHERE item_id IS NOT NULL
        UNION SELECT item_id FROM stories WHERE item_id IS NOT NULL
        UNION SELECT item_id FROM story_items
      )
      SELECT COUNT(*) AS items, COUNT(d.item_id) AS decisions,
             COALESCE(SUM(f.is_saved), 0) AS saved, COUNT(l.item_id) AS linkedItems
      FROM item_sources i
      LEFT JOIN decision_notes d ON d.item_id = i.item_id
      LEFT JOIN item_flags f ON f.item_id = i.item_id
      LEFT JOIN linked_items l ON l.item_id = i.item_id
      WHERE i.source_id = ?
    `).get(id) as Omit<SourceRemovalImpact, 'action'>
    return { ...counts, action: counts.decisions || counts.saved || counts.linkedItems ? 'archive' : 'delete' }
  }
  remove(id: string): SourceRemovalImpact {
    return this.db.transaction(() => {
      // 预览后可能新增个人记录，必须在删除事务内重新核实。
      const impact = this.removalImpact(id)
      if (impact.action === 'archive') {
        this.db.prepare('UPDATE sources SET enabled = 0, updated_at = ? WHERE id = ?').run(now(), id)
        this.db.prepare('DELETE FROM topic_sources WHERE source_id = ?').run(id)
      } else {
        new SqliteItemStore(this.db).replaceSource(id)
        this.db.prepare('DELETE FROM sources WHERE id = ?').run(id)
      }
      return impact
    })()
  }
  recordSuccess(id: string, parsedCount: number, ms: number, observedAt = now()): void {
    this.db
      .prepare(
        `UPDATE sources SET last_ok_at=@observedAt, fail_streak=0, last_error=NULL,
         last_content_at = CASE WHEN @parsedCount > 0 THEN @observedAt ELSE last_content_at END,
         empty_streak = CASE WHEN @parsedCount > 0 THEN 0 ELSE empty_streak + 1 END,
         avg_items = CASE WHEN avg_items IS NULL THEN @parsedCount ELSE (avg_items*0.7 + @parsedCount*0.3) END,
         avg_ms    = CASE WHEN avg_ms    IS NULL THEN @ms ELSE (avg_ms*0.7 + @ms*0.3) END,
         updated_at=@updatedAt WHERE id=@id`
      )
      .run({ id, parsedCount, ms, observedAt, updatedAt: now() })
  }
  recordFailure(id: string, error: string, cause?: 'empty'): void {
    this.db
      .prepare(`UPDATE sources SET fail_streak = fail_streak + 1, empty_streak = empty_streak + ?,
        last_error=?, updated_at=? WHERE id=?`)
      .run(cause === 'empty' ? 1 : 0, error.slice(0, 500), now(), id)
  }
}

type Observation = Item & { changedAt: number }

// Search and source previews use each source's representative, before collapsing article IDs.
const PRIMARY_REPORTS = `
  SELECT id, source_id, title, summary, score, bucket, COALESCE(published_at, fetched_at) AS at, NULL AS report
  FROM items`
const COPY_REPORTS = `
  SELECT item_id AS id, source_id, reports_json->>'$[0].title' AS title, reports_json->>'$[0].summary' AS summary,
         reports_json->>'$[0].score' AS score, reports_json->>'$[0].bucket' AS bucket,
         COALESCE(reports_json->>'$[0].publishedAt', reports_json->>'$[0].fetchedAt') AS at,
         reports_json->'$[0]' AS report
  FROM item_source_copies`

function sourceItemKey(item: Item): string {
  return JSON.stringify([item.id, item.sourceId])
}

type ReportBody = Pick<Item, 'title' | 'summary' | 'url'>

function sameIndexInputs(a: ReportBody, b: ReportBody): boolean {
  return a.title === b.title && a.summary === b.summary && a.url === b.url
}

function sameContent(a: Item, b: Item): boolean {
  return sameIndexInputs(a, b) && a.publishedAt === b.publishedAt
}

class SqliteItemStore implements ItemStore {
  constructor(private db: DB) {}

  recordCollection(observations: CollectedItem[], displayed: Item[], batchId?: number): string[] {
    if (!observations.length) return []
    const ids = [...new Set(observations.map((item) => item.id))]
    // The brief decides priority, never the text or merged attribution stored as evidence.
    const preferred = new Map(displayed.map(item => [sourceItemKey(item), item]))
    const bySource = new Map<string, CollectedItem[]>(displayed.map(item => [sourceItemKey(item), []]))
    for (const item of observations) {
      const key = sourceItemKey(item)
      const entries = bySource.get(key) ?? []
      if (entries.some(e => sameContent(e, item))) continue
      const chosen = preferred.get(key)
      if (chosen && sameContent(chosen, item)) entries.unshift(item)
      else entries.push(item)
      bySource.set(key, entries)
    }
    this.db.transaction(() => {
      const prior = new Map<string, Observation[]>()
      for (const item of this.trackingCandidates(ids)) {
        const key = sourceItemKey(item)
        const previous = prior.get(key) ?? []
        previous.push(item)
        prior.set(key, previous)
      }
      const save = this.reportWriter()
      for (const [key, items] of bySource) {
        if (!items.length) continue
        const previous = prior.get(key)
        const reports = items.map((item) => ({
          ...item, changedAt: previous?.find((p) => sameContent(p, item))?.changedAt ?? item.changedAt ?? item.fetchedAt
        }))
        save(reports, previous?.[0], batchId)
      }
    })()
    return ids
  }

  upsertMany(items: Item[]): number {
    this.recordCollection(items, [])
    return items.length
  }

  private reportWriter() {
    const primary = this.db.prepare(`
      INSERT INTO items (id,source_id,title,url,author,published_at,summary,bucket,score,
                         formula_version,points,comments,also_in,fetched_at,variants_json,content_updated_at,batch_id)
      VALUES (@id,@sourceId,@title,@url,@author,@publishedAt,@summary,@bucket,@score,
              @formulaVersion,@points,@comments,@alsoIn,@fetchedAt,@variants,@changedAt,@batchId)
      ON CONFLICT(id) DO UPDATE SET
        variants_json=excluded.variants_json, content_updated_at=excluded.content_updated_at,
        title=excluded.title, url=excluded.url, author=excluded.author,
        published_at=excluded.published_at, summary=excluded.summary, bucket=excluded.bucket,
        score=excluded.score, formula_version=excluded.formula_version,
        points=excluded.points, comments=excluded.comments, also_in=excluded.also_in,
        fetched_at=excluded.fetched_at, batch_id=excluded.batch_id
      WHERE items.source_id = excluded.source_id
    `)
    const copy = this.db.prepare(`
      INSERT INTO item_source_copies(item_id, source_id, batch_id, reports_json) VALUES (?, ?, ?, ?)
      ON CONFLICT(item_id, source_id) DO UPDATE SET
        batch_id=excluded.batch_id, reports_json=excluded.reports_json
    `)
    let index: ((item: Item) => void) | undefined
    return (reports: Observation[], previous: ReportBody | undefined, batchId?: number) => {
      const item = reports[0]!
      const result = primary.run({
        ...item, author: item.author ?? null, publishedAt: item.publishedAt ?? null,
        points: item.points ?? null, comments: item.comments ?? null, alsoIn: JSON.stringify(item.alsoIn),
        variants: reports.length > 1 ? JSON.stringify(reports.slice(1)) : null, batchId: batchId ?? null
      })
      if (!result.changes) {
        copy.run(item.id, item.sourceId, batchId ?? null, JSON.stringify(reports))
      } else if (!previous || !sameIndexInputs(previous, item)) {
        index ??= new SqliteEntityStore(this.db).itemIndexer()
        index(item)
      }
    }
  }

  /** Preserve shared articles before cascading a source deletion. */
  replaceSource(id: string): void {
    const rows = this.db.prepare(`
      SELECT i.title, i.summary, i.url, c.* FROM items i JOIN item_source_copies c ON c.item_id = i.id
      WHERE i.source_id = ? ORDER BY c.item_id, c.source_id
    `).all(id) as Array<ReportBody & {
      item_id: string; source_id: string; batch_id: number | null; reports_json: string
    }>
    if (!rows.length) return
    const promote = this.db.prepare('UPDATE items SET source_id = ? WHERE id = ? AND source_id = ?')
    const remove = this.db.prepare('DELETE FROM item_source_copies WHERE item_id = ? AND source_id = ?')
    const save = this.reportWriter()
    for (const row of rows) {
      if (!promote.run(row.source_id, row.item_id, id).changes) continue
      save(JSON.parse(row.reports_json), row, row.batch_id ?? undefined)
      remove.run(row.item_id, row.source_id)
    }
  }

  get(id: string, topicId?: string): Item | undefined {
    if (topicId !== undefined) return this.representatives([id], topicId).get(id)
    const r = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as ItemRow | undefined
    return r ? toItem(r) : undefined
  }

  uniqueIdsByUrls(urls: string[]): Record<string, string> {
    if (!urls.length) return {}
    const rows = this.db.prepare(`
      SELECT url, MIN(id) AS id FROM items WHERE url IN (SELECT value FROM json_each(?))
      GROUP BY url HAVING COUNT(*) = 1
    `).all(JSON.stringify(urls)) as { url: string; id: string }[]
    return Object.fromEntries(rows.map(({ url, id }) => [url, id]))
  }

  since(ts: number, limit = 500): Item[] {
    const rows = this.db
      .prepare('SELECT * FROM items WHERE COALESCE(published_at, fetched_at) >= ? ORDER BY score DESC LIMIT ?')
      .all(ts, limit) as ItemRow[]
    return rows.map(toItem)
  }

  existingIds(ids: string[]): Set<string> {
    if (!ids.length) return new Set()
    const rows = this.db.prepare('SELECT id FROM items WHERE id IN (SELECT value FROM json_each(?))')
      .pluck().all(JSON.stringify(ids)) as string[]
    return new Set(rows)
  }

  citationSources(ids: string[]) {
    const origins = new Map<string, Pick<Source, 'name' | 'kind'>[]>()
    if (!ids.length) return origins
    const rows = this.db.prepare(`
      SELECT r.item_id, s.name, s.kind FROM item_sources r JOIN sources s ON s.id = r.source_id
      WHERE r.item_id IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(ids)) as Array<{ item_id: string; name: string; kind: SourceKind }>
    for (const { item_id, name, kind } of rows) {
      const sources = origins.get(item_id) ?? []
      sources.push({ name, kind })
      origins.set(item_id, sources)
    }
    return origins
  }

  archivedIds(ids: string[]): Set<string> {
    if (!ids.length) return new Set()
    const rows = this.db.prepare(`
      SELECT i.item_id AS id FROM item_sources i JOIN sources s ON s.id = i.source_id
      WHERE i.item_id IN (SELECT value FROM json_each(?))
      GROUP BY i.item_id
      HAVING MAX(s.enabled OR EXISTS (SELECT 1 FROM topic_sources WHERE source_id = s.id)) = 0
    `).all(JSON.stringify(ids)) as Array<{ id: string }>
    return new Set(rows.map((row) => row.id))
  }

  origins(ids: string[]) {
    if (!ids.length) return []
    const rows = this.db.prepare(`
      SELECT item_id, source_id FROM item_sources WHERE item_id IN (SELECT value FROM json_each(?))
      ORDER BY item_id, source_id
    `).all(JSON.stringify(ids)) as Array<{ item_id: string; source_id: string }>
    const sources = new Map(ids.map((id) => [id, [] as string[]]))
    for (const row of rows) sources.get(row.item_id)!.push(row.source_id)
    return [...sources].map(([itemId, sourceIds]) => ({ itemId, sourceIds }))
  }

  trackingCandidates(ids: string[], sourceIds?: string[], batchId?: number): Observation[] {
    if (!ids.length) return []
    const rows = this.db.prepare(`
      SELECT i.*, r.reports_json, s.kind FROM item_sources r JOIN items i ON i.id = r.item_id
      JOIN sources s ON s.id = r.source_id
      WHERE r.item_id IN (SELECT value FROM json_each(@ids))
        AND (@sources IS NULL OR r.source_id IN (SELECT value FROM json_each(@sources)))
        AND (@batch IS NULL OR r.batch_id = @batch OR (
          r.batch_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM item_sources other WHERE other.item_id = r.item_id AND other.batch_id IS NOT NULL
          )
        ))
      ORDER BY r.item_id, r.source_id
    `).all({
      ids: JSON.stringify(ids), sources: sourceIds ? JSON.stringify(sourceIds) : null, batch: batchId ?? null
    }) as Array<ItemRow & { kind: SourceKind; content_updated_at: number | null; variants_json: string | null; reports_json: string | null }>
    return rows.flatMap((row) => {
      const reports: Observation[] = row.reports_json ? JSON.parse(row.reports_json) : [
        { ...toItem(row), changedAt: row.content_updated_at ?? row.fetched_at },
        ...(row.variants_json ? JSON.parse(row.variants_json) : [])
      ]
      return reports.map(report => withoutEstimatedDate(report, row.kind))
    })
  }

  private activeSources(topicId?: string): string[] | undefined {
    if (topicId === undefined) return
    return this.db.prepare(
      'SELECT s.id FROM topic_sources t JOIN sources s ON s.id = t.source_id WHERE t.topic_id = ? AND s.enabled = 1'
    ).pluck().all(topicId) as string[]
  }

  representatives(ids: string[], topicId?: string): Map<string, Observation> {
    const sources = new Set(this.activeSources(topicId))
    const byId = new Map<string, Observation>()
    // Candidates are ordered by source ID, with the displayed variant first on a tie.
    for (const item of this.trackingCandidates(ids)) {
      const prior = byId.get(item.id)
      if (prior) {
        const preferred = Number(sources.has(item.sourceId)) - Number(sources.has(prior.sourceId))
        if (preferred < 0 || (preferred === 0 && item.fetchedAt <= prior.fetchedAt)) continue
      }
      byId.set(item.id, item)
    }
    return byId
  }

  relatedReports(keywords: string[], topicId?: string): Item[] {
    if (!keywords.length) return []
    const sources = this.activeSources(topicId)
    if (sources?.length === 0) return []
    const perKeyword = 50
    const terms = keywords.map(k => k.toLowerCase())
    const ids = new Set<string>()
    for (const keyword of keywords) {
      for (const hit of this.search(keyword, { limit: perKeyword, sort: 'time' }, sources)) ids.add(hit.id)
    }
    // A matching older copy must not pull in an unrelated revision.
    return [...this.representatives([...ids], topicId).values()].filter(item => {
      const text = (item.title + '\n' + item.summary).toLowerCase()
      return terms.some(term => text.includes(term))
    })
  }

  forTopicSince(topicId: string, ts: number): Item[] {
    const rows = this.db.prepare(`
      SELECT i.*, r.reports_json, origin.kind FROM item_sources r JOIN items i ON i.id = r.item_id
      JOIN sources origin ON origin.id = r.source_id
      JOIN topic_sources s ON s.source_id = r.source_id
      WHERE s.topic_id = ? AND COALESCE(r.reports_json->>'$[0].publishedAt',
        r.reports_json->>'$[0].fetchedAt', i.published_at, i.fetched_at) >= ?
    `).all(topicId, ts) as Array<ItemRow & { kind: SourceKind; reports_json: string | null }>
    return rows.map(row => {
      const report = row.reports_json ? JSON.parse(row.reports_json)[0] as Item : toItem(row)
      return withoutEstimatedDate(report, row.kind)
    })
  }

  /** 已推送按 (主题, 条目) 记：A 主题推过的，B 主题仍可以推 */
  briefedIds(sinceTs: number, topicId?: string): Set<string> {
    const rows = (
      topicId
        ? this.db
            .prepare('SELECT item_id FROM brief_items WHERE topic_id = ? AND briefed_at >= ?')
            .all(topicId, sinceTs)
        : this.db.prepare('SELECT item_id FROM brief_items WHERE briefed_at >= ?').all(sinceTs)
    ) as { item_id: string }[]
    return new Set(rows.map((r) => r.item_id))
  }

  briefedIdsBefore(sinceTs: number, beforeTs: number, topicId?: string): Set<string> {
    const rows = (
      topicId
        ? this.db
            .prepare(
              'SELECT item_id FROM brief_items WHERE topic_id = ? AND briefed_at >= ? AND briefed_at < ?'
            )
            .all(topicId, sinceTs, beforeTs)
        : this.db
            .prepare('SELECT item_id FROM brief_items WHERE briefed_at >= ? AND briefed_at < ?')
            .all(sinceTs, beforeTs)
    ) as { item_id: string }[]
    return new Set(rows.map((r) => r.item_id))
  }

  markBriefed(ids: string[], ts: number, topicId = 'ai'): void {
    if (ids.length === 0) return
    const stmt = this.db.prepare(`
      INSERT INTO brief_items (topic_id, item_id, briefed_at) VALUES (?, ?, ?)
      ON CONFLICT(topic_id, item_id) DO UPDATE SET briefed_at=excluded.briefed_at
    `)
    // 冗余写一份到 item_flags：界面与诊断包还在读它（"这条属于哪一期"由 brief_items 负责）
    const flag = this.db.prepare(`
      INSERT INTO item_flags (item_id, briefed_at, noted_at) VALUES (?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET briefed_at=excluded.briefed_at
    `)
    this.db.transaction((list: string[]) => {
      for (const id of list) {
        stmt.run(topicId, id, ts)
        flag.run(id, ts, ts)
      }
    })(ids)
  }

  recentTitles(sourceId: string, limit: number): string[] {
    return this.db.prepare(`
      SELECT title FROM (${PRIMARY_REPORTS} UNION ALL ${COPY_REPORTS})
      WHERE source_id = ? ORDER BY at DESC, id LIMIT ?
    `).pluck().all(sourceId, limit) as string[]
  }

  search(query: string, opts: SearchOptions = {}, sources?: string[]): Item[] {
    const q = query.trim()
    if (!q) return []

    // Trigrams count code points. Secondary reports and shorter queries need a literal match.
    const literal = 'instr(lower(title), lower(@q)) OR instr(lower(summary), lower(@q))'
    const primaryMatch = Array.from(q).length < 3 || q.includes('\0')
      ? literal
      : 'rowid IN (SELECT rowid FROM items_fts WHERE items_fts MATCH @phrase)'
    const order = opts.sort === 'time' ? 'at' : 'score'
    const rows = this.db.prepare(`
      WITH reports AS (
        ${PRIMARY_REPORTS} WHERE ${primaryMatch}
        UNION ALL
        SELECT * FROM (${COPY_REPORTS}) WHERE ${literal}
      ), ranked AS (
        SELECT id, report, ${order}, ROW_NUMBER() OVER (
          PARTITION BY id ORDER BY ${order} DESC, report IS NOT NULL, source_id
        ) AS rank
        FROM reports
        WHERE (@sources IS NULL OR source_id IN (SELECT value FROM json_each(@sources)))
          AND (@source IS NULL OR source_id = @source)
          AND (@bucket IS NULL OR bucket = @bucket)
          AND (@since IS NULL OR at >= @since)
      )
      SELECT i.*, r.report FROM ranked r JOIN items i ON i.id = r.id
      WHERE rank = 1 ORDER BY r.${order} DESC, r.id LIMIT @limit
    `).all({
      q, phrase: ftsPhrase(q), sources: sources ? JSON.stringify(sources) : null,
      source: opts.sourceId ?? null, bucket: opts.bucket ?? null,
      since: opts.sinceTs ?? null, limit: opts.limit ?? 50
    }) as Array<ItemRow & { report: string | null }>
    return rows.map(row => {
      if (!row.report) return toItem(row)
      const { changedAt, ...item } = JSON.parse(row.report) as Observation
      return item
    })
  }

  all(limit = 5000): Item[] {
    const rows = this.db
      .prepare('SELECT * FROM items ORDER BY COALESCE(published_at, fetched_at) DESC LIMIT ?')
      .all(limit) as ItemRow[]
    return rows.map(toItem)
  }

  *textBatches() {
    // The primary key gives a stable cursor even for identical publication times.
    const next = this.db.prepare('SELECT id, title, summary, url FROM items WHERE id > ? ORDER BY id LIMIT 500')
    let after = ''
    while (true) {
      const rows = next.all(after) as Array<ReportBody & { id: string }>
      if (!rows.length) return
      yield rows
      after = rows[rows.length - 1]!.id
    }
  }

  count(): number {
    return int((this.db.prepare('SELECT COUNT(*) c FROM items').get() as { c: number }).c)
  }
}

class SqliteBriefStore implements BriefStore {
  constructor(private db: DB) {}
  save(b: Brief): void {
    this.db
      .prepare(
        `INSERT INTO briefs (id,date,topic_id,markdown,ir_json,model,tokens_in,tokens_out,link_check,created_at)
         VALUES (@id,@date,@topic_id,@markdown,@ir_json,@model,@tokens_in,@tokens_out,@link_check,@created_at)
         ON CONFLICT(id) DO UPDATE SET topic_id=excluded.topic_id, markdown=excluded.markdown,
           ir_json=excluded.ir_json, model=excluded.model, tokens_in=excluded.tokens_in,
           tokens_out=excluded.tokens_out, link_check=excluded.link_check,
           -- createdAt 记的是"这一版内容什么时候写的"：重新成稿后必须跟着更新，
           -- 否则界面和时间线会拿旧时间描述新内容
           created_at=excluded.created_at`
      )
      .run({
        id: b.id, date: b.date, topic_id: b.topicId, markdown: b.markdown,
        ir_json: b.irJson ?? null, model: b.model,
        tokens_in: b.tokensIn, tokens_out: b.tokensOut,
        link_check: b.linkCheck ?? null, created_at: b.createdAt
      })
  }
  latest(topicId?: string): Brief | undefined {
    const r = (
      topicId
        ? this.db
            .prepare('SELECT * FROM briefs WHERE topic_id = ? ORDER BY date DESC, created_at DESC LIMIT 1')
            .get(topicId)
        : this.db.prepare('SELECT * FROM briefs ORDER BY date DESC, created_at DESC LIMIT 1').get()
    ) as BriefRow | undefined
    return r ? toBrief(r) : undefined
  }
  byDate(date: string, topicId?: string): Brief | undefined {
    const r = (
      topicId
        ? this.db
            .prepare('SELECT * FROM briefs WHERE date = ? AND topic_id = ? ORDER BY created_at DESC LIMIT 1')
            .get(date, topicId)
        : this.db.prepare('SELECT * FROM briefs WHERE date = ? ORDER BY created_at DESC LIMIT 1').get(date)
    ) as BriefRow | undefined
    return r ? toBrief(r) : undefined
  }
  list(limit = 30, topicId?: string): Brief[] {
    const rows = (
      topicId
        ? this.db
            .prepare('SELECT * FROM briefs WHERE topic_id = ? ORDER BY date DESC, created_at DESC LIMIT ?')
            .all(topicId, limit)
        : this.db.prepare('SELECT * FROM briefs ORDER BY date DESC, created_at DESC LIMIT ?').all(limit)
    ) as BriefRow[]
    return rows.map(toBrief)
  }
  editions(from: string, through: string): Pick<Brief, 'date' | 'topicId' | 'model' | 'irJson'>[] {
    const rows = this.db.prepare(`
      SELECT date, topic_id, model, ir_json FROM (
        SELECT date, topic_id, model, ir_json,
               ROW_NUMBER() OVER (PARTITION BY date, topic_id ORDER BY created_at DESC, rowid DESC) AS revision
        FROM briefs WHERE date BETWEEN ? AND ?
      ) WHERE revision = 1
    `).all(from, through) as Pick<BriefRow, 'date' | 'topic_id' | 'model' | 'ir_json'>[]
    return rows.map((row) => ({
      date: row.date,
      topicId: row.topic_id,
      model: row.model,
      ...(row.ir_json !== null ? { irJson: row.ir_json } : {})
    }))
  }
  count(): number {
    return int((this.db.prepare('SELECT COUNT(*) c FROM briefs').get() as { c: number }).c)
  }
}

class SqliteTopicStore implements TopicStore {
  constructor(private db: DB) {}
  list(): Topic[] {
    const rows = this.db.prepare('SELECT * FROM topics ORDER BY created_at ASC').all() as TopicRow[]
    return rows.map(toTopic)
  }
  get(id: string): Topic | undefined {
    const r = this.db.prepare('SELECT * FROM topics WHERE id = ?').get(id) as TopicRow | undefined
    return r ? toTopic(r) : undefined
  }
  upsert(t: Topic): void {
    this.db
      .prepare(
        `INSERT INTO topics
           (id,name,domain_id,enabled,hour,minute,editorial_focus,prompt_profile_id,selection_policy_json,created_at,updated_at)
         VALUES
           (@id,@name,@domain_id,@enabled,@hour,@minute,@editorial_focus,@prompt_profile_id,@selection_policy_json,@created_at,@updated_at)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, domain_id=excluded.domain_id,
           enabled=excluded.enabled, hour=excluded.hour, minute=excluded.minute,
           editorial_focus=excluded.editorial_focus,
           prompt_profile_id=excluded.prompt_profile_id,
           selection_policy_json=excluded.selection_policy_json,
           updated_at=excluded.updated_at`
      )
      .run({
        id: t.id, name: t.name, domain_id: t.domainId, enabled: t.enabled ? 1 : 0, hour: t.hour, minute: t.minute,
        editorial_focus: t.editorialFocus ?? null,
        prompt_profile_id: t.promptProfileId ?? null,
        selection_policy_json: t.selectionPolicy ? JSON.stringify(t.selectionPolicy) : null,
        created_at: t.createdAt, updated_at: t.updatedAt
      })
  }
  removalImpact(id: string): TopicRemovalImpact {
    return this.db.prepare(`
      SELECT (SELECT COUNT(*) FROM briefs WHERE topic_id = @id) AS briefs,
             (SELECT COUNT(*) FROM prompt_evaluations WHERE topic_id = @id) AS evaluations,
             (SELECT COUNT(*) FROM chat_threads WHERE topic_id = @id) AS threads,
             (SELECT COUNT(*) FROM stories WHERE topic_id = @id) AS stories
    `).get({ id }) as TopicRemovalImpact
  }
  remove(id: string): void {
    this.db.transaction(() => {
      // 旧表未通过外键关联主题，显式清除。会话、跟踪和条目关联由外键级联删除。
      this.db.prepare('DELETE FROM briefs WHERE topic_id = ?').run(id)
      this.db.prepare('DELETE FROM prompt_evaluations WHERE topic_id = ?').run(id)
      this.db.prepare('DELETE FROM settings WHERE key IN (?, ?, ?)').run(lastRunKey(id), skippedSlotKey(id), latestCollectionKey(id))
      this.db.prepare('DELETE FROM topics WHERE id = ?').run(id)
    })()
  }
  sourceIds(topicId: string): string[] {
    const rows = this.db.prepare('SELECT source_id FROM topic_sources WHERE topic_id = ?').all(topicId) as {
      source_id: string
    }[]
    return rows.map((r) => r.source_id)
  }
  setSources(topicId: string, sourceIds: string[]): void {
    const ins = this.db.prepare('INSERT OR IGNORE INTO topic_sources (topic_id, source_id) VALUES (?, ?)')
    this.db.transaction((ids: string[]) => {
      this.db.prepare('DELETE FROM topic_sources WHERE topic_id = ?').run(topicId)
      for (const id of ids) ins.run(topicId, id)
    })(sourceIds)
  }
  addSource(topicId: string, sourceId: string): void {
    this.db.prepare('INSERT OR IGNORE INTO topic_sources (topic_id, source_id) VALUES (?, ?)').run(topicId, sourceId)
  }
  removeSource(topicId: string, sourceId: string): void {
    this.db.prepare('DELETE FROM topic_sources WHERE topic_id = ? AND source_id = ?').run(topicId, sourceId)
  }
}

class SqliteDomainStore implements DomainStore {
  constructor(private db: DB) {}
  list(): Domain[] {
    const rows = this.db.prepare('SELECT * FROM domains ORDER BY created_at ASC').all() as DomainRow[]
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }))
  }
  get(id: string): Domain | undefined {
    const r = this.db.prepare('SELECT * FROM domains WHERE id = ?').get(id) as DomainRow | undefined
    return r ? { id: r.id, name: r.name, createdAt: r.created_at } : undefined
  }
  upsert(d: Domain): void {
    this.db
      .prepare(
        `INSERT INTO domains (id,name,created_at) VALUES (@id,@name,@created_at)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name`
      )
      .run({ id: d.id, name: d.name, created_at: d.createdAt })
  }
  remove(id: string): void {
    this.db.prepare('DELETE FROM domains WHERE id = ?').run(id)
  }
}

class SqliteRunStore implements RunStore {
  constructor(private db: DB) {}
  start(r: RunRecord): void {
    this.db
      .prepare('INSERT INTO runs (id,started_at,n_sources,n_raw,n_kept,errors_json) VALUES (?,?,?,?,?,?)')
      .run(r.id, r.startedAt, r.nSources, r.nRaw, r.nKept, r.errorsJson ?? null)
  }
  finish(id: string, patch: Partial<RunRecord>): void {
    const cur = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as RunRow | undefined
    if (!cur) return
    this.db
      .prepare('UPDATE runs SET finished_at=?, n_sources=?, n_raw=?, n_kept=?, errors_json=? WHERE id=?')
      .run(
        patch.finishedAt ?? now(),
        patch.nSources ?? cur.n_sources,
        patch.nRaw ?? cur.n_raw,
        patch.nKept ?? cur.n_kept,
        patch.errorsJson ?? cur.errors_json,
        id
      )
  }
  recent(limit = 10): RunRecord[] {
    const rows = this.db.prepare('SELECT * FROM runs ORDER BY started_at DESC LIMIT ?').all(limit) as RunRow[]
    return rows.map(toRun)
  }
}

class SqliteFlagStore implements FlagStore {
  constructor(private db: DB) {}
  get(itemId: string): ItemFlags | undefined {
    const r = this.db.prepare('SELECT * FROM item_flags WHERE item_id = ?').get(itemId) as FlagRow | undefined
    return r ? toFlags(r) : undefined
  }
  getMany(itemIds: string[]): ItemFlags[] {
    if (!itemIds.length) return []
    const rows = this.db.prepare('SELECT * FROM item_flags WHERE item_id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(itemIds)) as FlagRow[]
    return rows.map(toFlags)
  }
  set(itemId: string, patch: Partial<Omit<ItemFlags, 'itemId'>>): void {
    const cur = this.get(itemId) ?? { itemId, isRead: false, isSaved: false, isHidden: false }
    this.db
      .prepare(
        `INSERT INTO item_flags (item_id,is_read,is_saved,is_hidden,briefed_at,noted_at)
         VALUES (@item_id,@is_read,@is_saved,@is_hidden,@briefed_at,@noted_at)
         ON CONFLICT(item_id) DO UPDATE SET is_read=excluded.is_read, is_saved=excluded.is_saved,
           is_hidden=excluded.is_hidden, briefed_at=excluded.briefed_at, noted_at=excluded.noted_at`
      )
      .run({
        item_id: itemId,
        is_read: (patch.isRead ?? cur.isRead) ? 1 : 0,
        is_saved: (patch.isSaved ?? cur.isSaved) ? 1 : 0,
        is_hidden: (patch.isHidden ?? cur.isHidden) ? 1 : 0,
        briefed_at: patch.briefedAt ?? cur.briefedAt ?? null,
        noted_at: now()
      })
  }
  byFlag(flag: 'isRead' | 'isSaved' | 'isHidden', value: boolean): string[] {
    const col = flag === 'isRead' ? 'is_read' : flag === 'isSaved' ? 'is_saved' : 'is_hidden'
    const rows = this.db
      .prepare(`SELECT item_id FROM item_flags WHERE ${col} = ?`)
      .all(value ? 1 : 0) as { item_id: string }[]
    return rows.map((r) => r.item_id)
  }
}

class SqliteSettingsStore implements SettingsStore {
  constructor(private db: DB) {}
  get<T = unknown>(key: string): T | undefined {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as SettingRow | undefined
    if (!r) return undefined
    try {
      return JSON.parse(r.value) as T
    } catch {
      return undefined
    }
  }
  set(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, JSON.stringify(value))
  }
  all(): Record<string, unknown> {
    const rows = this.db.prepare('SELECT key,value FROM settings').all() as SettingRow[]
    const out: Record<string, unknown> = {}
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value)
      } catch {
        out[r.key] = r.value
      }
    }
    return out
  }
}

class SqliteChatStore implements ChatStore {
  constructor(private db: DB) {}
  threads(topicId?: string): ChatThread[] {
    const rows = (
      topicId
        ? this.db
            .prepare('SELECT * FROM chat_threads WHERE topic_id = ? ORDER BY updated_at DESC')
            .all(topicId)
        : this.db.prepare('SELECT * FROM chat_threads ORDER BY updated_at DESC').all()
    ) as ChatThreadRow[]
    return rows.map(toChatThread)
  }
  get(id: string): ChatThread | undefined {
    const r = this.db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(id) as ChatThreadRow | undefined
    return r ? toChatThread(r) : undefined
  }
  findByDate(topicId: string, briefDate: string): ChatThread | undefined {
    const r = this.db
      .prepare(
        `SELECT * FROM chat_threads
         WHERE topic_id = ? AND brief_date = ? AND scope = 'brief'
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(topicId, briefDate) as ChatThreadRow | undefined
    return r ? toChatThread(r) : undefined
  }
  findByItem(topicId: string, itemId: string): ChatThread | undefined {
    const r = this.db
      .prepare(
        `SELECT * FROM chat_threads
         WHERE topic_id = ? AND item_id = ? AND scope = 'item'
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(topicId, itemId) as ChatThreadRow | undefined
    return r ? toChatThread(r) : undefined
  }
  findByEvent(topicId: string, eventKey: string): ChatThread | undefined {
    const r = this.db
      .prepare(
        `SELECT * FROM chat_threads
         WHERE topic_id = ? AND event_key = ? AND scope = 'event'
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(topicId, eventKey) as ChatThreadRow | undefined
    return r ? toChatThread(r) : undefined
  }
  create(t: ChatThread): void {
    this.db
      .prepare(
        `INSERT INTO chat_threads (id,title,topic_id,scope,item_id,event_key,brief_date,brief_revision,model,created_at,updated_at,archived)
         VALUES (@id,@title,@topic_id,@scope,@item_id,@event_key,@brief_date,@brief_revision,@model,@created_at,@updated_at,@archived)`
      )
      .run({
        id: t.id,
        title: t.title,
        topic_id: t.topicId,
        scope: t.scope ?? 'brief',
        item_id: t.itemId ?? null,
        event_key: t.eventKey ?? null,
        brief_date: t.briefDate ?? null,
        brief_revision: t.briefRevision ?? null,
        model: t.model,
        created_at: t.createdAt,
        updated_at: t.updatedAt,
        archived: t.archived ? 1 : 0
      })
  }
  update(id: string, patch: { title?: string; model?: string; updatedAt?: number }): void {
    const cur = this.get(id)
    if (!cur) return
    this.db
      .prepare('UPDATE chat_threads SET title = ?, model = ?, updated_at = ? WHERE id = ?')
      .run(patch.title ?? cur.title, patch.model ?? cur.model, patch.updatedAt ?? Date.now(), id)
  }
  remove(id: string): void {
    this.db.transaction(() => {
      this.db.prepare('UPDATE stories SET thread_id = NULL WHERE thread_id = ?').run(id)
      this.db.prepare('DELETE FROM chat_threads WHERE id = ?').run(id)
    })()
  }
  messages(threadId: string): ChatStoredMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at, rowid')
      .all(threadId) as ChatMessageRow[]
    return rows.map(toChatMessage)
  }
  addMessage(m: ChatStoredMessage): void {
    this.db
      .prepare(
        `INSERT INTO chat_messages (id,thread_id,role,content,model,tokens_in,tokens_out,context_json,created_at)
         VALUES (@id,@thread_id,@role,@content,@model,@tokens_in,@tokens_out,@context_json,@created_at)`
      )
      .run({
        id: m.id,
        thread_id: m.threadId,
        role: m.role,
        content: m.content,
        model: m.model ?? null,
        tokens_in: m.tokensIn ?? null,
        tokens_out: m.tokensOut ?? null,
        context_json: m.contextJson ?? null,
        created_at: m.createdAt
      })
  }
}

function toBasis(row: BasisRow): StoryBasis {
  return { ruleRevision: row.watch_revision, ...(row.judgment_revision ? { judgmentRevision: row.judgment_revision } : {}) }
}

const storiesWithBasis = `
  SELECT s.*, c.judgment_revision FROM stories s JOIN story_context c ON c.story_id = s.id
`

const updatesWithBasis = `
  SELECT u.story_id, u.batch_id, u.at, u.detail_json, c.story_title, c.watch_revision, c.judgment_revision
  FROM story_updates u JOIN story_context c ON c.story_id = u.story_id
`

function toUpdateInfo(row: StoryUpdateRow & BasisRow) {
  return describeStoryUpdate(toStoryUpdate(row), toBasis(row))
}

const pendingPageSql = `(
  SELECT json_group_array(json_patch(detail_json, json_object(
    'storyId', story_id, 'batchId', batch_id, 'at', at, 'changeKey', change_key
  ))) FROM (
    SELECT story_id, batch_id, at, change_key, detail_json FROM story_updates
    WHERE story_id = c.story_id AND pending = 1 ORDER BY batch_id DESC, rowid DESC LIMIT 5 OFFSET @offset
  )
) AS pending_json`

function pendingPreview(row: BasisRow & { pending_json: string }) {
  const updates = JSON.parse(row.pending_json) as (StoryUpdate & StoryUpdateId)[]
  const current = toBasis(row)
  return updates.map(({ changeKey, ...update }) => ({ ...describeStoryUpdate(update, current), changeKey }))
}

// The partial index skips messages without a timeline, including malformed legacy JSON.
const latestTimeline = `JOIN chat_messages m ON m.rowid = (
  SELECT rowid FROM chat_messages WHERE thread_id = s.thread_id AND has_timeline
  ORDER BY created_at DESC, rowid DESC LIMIT 1
)`

function sameReleaseState(a: ReleaseRecord, b: ReleaseRecord): boolean {
  return a.tag === b.tag && a.phase === b.phase && a.publishedAt === b.publishedAt &&
    a.title === b.title && a.summary === b.summary && a.url === b.url
}

class SqliteStoryStore implements StoryStore {
  constructor(private db: DB) {}
  basis(id: string): StoryBasis {
    const row = this.db.prepare('SELECT watch_revision, judgment_revision FROM story_context WHERE story_id = ?')
      .get(id) as BasisRow | undefined
    if (!row) throw new Error('跟踪不存在')
    return toBasis(row)
  }
  summaries(): StorySummary[] {
    const rows = this.db.prepare(`
      SELECT s.*, c.judgment, c.judgment_revision,
        (SELECT COUNT(*) FROM story_items WHERE story_id = s.id) AS item_count,
        i.title AS latest_title, i.added_at AS latest_at, i.url AS latest_url, i.source_name AS latest_source,
        u.story_id, u.batch_id, u.at, u.detail_json,
        EXISTS(SELECT 1 FROM story_updates WHERE story_id = s.id LIMIT 1 OFFSET 1) AS has_earlier,
        (SELECT COUNT(*) FROM story_updates WHERE story_id = s.id AND pending = 1) AS pending_count,
        ${pendingPageSql},
        COALESCE(json_array_length(m.context_json, '$.timeline.phases'), 0) AS node_count,
        json_extract(m.context_json, '$.timeline.phases[#-1].headline') AS event_title,
        json_extract(m.context_json, '$.timeline.phases[#-1].date') AS event_date
      FROM stories s
      JOIN story_context c ON c.story_id = s.id
      LEFT JOIN story_items i ON i.rowid = (
        SELECT rowid FROM story_items WHERE story_id = s.id ORDER BY added_at DESC, rowid DESC LIMIT 1
      )
      LEFT JOIN story_updates u ON u.rowid = (
        SELECT rowid FROM story_updates WHERE story_id = s.id ORDER BY batch_id DESC, rowid DESC LIMIT 1
      )
      LEFT ${latestTimeline}
      ORDER BY s.updated_at DESC
    `).all({ offset: 0 }) as StorySummaryRow[]
    return rows.map((r) => ({
      ...toStory(r),
      ...(r.judgment ? { judgment: r.judgment } : {}),
      updates: r.detail_json !== null ? [toUpdateInfo(r)] : [],
      pendingCount: r.pending_count,
      pending: pendingPreview(r),
      hasEarlier: bool(r.has_earlier),
      itemCount: r.item_count,
      nodeCount: r.node_count,
      ...(r.latest_title !== null && r.latest_at !== null ? {
        latest: { title: r.latest_title, at: r.latest_at, url: r.latest_url ?? '', sourceName: r.latest_source ?? '' }
      } : {}),
      ...(typeof r.event_title === 'string' ? {
        latestEvent: { title: r.event_title, date: typeof r.event_date === 'string' ? r.event_date : '' }
      } : {})
    }))
  }
  earlierUpdates(id: string) {
    const rows = this.db.prepare(`
      ${updatesWithBasis}
      WHERE u.story_id = ? ORDER BY u.batch_id DESC, u.rowid DESC LIMIT 4 OFFSET 1
    `).all(id) as Array<StoryUpdateRow & BasisRow>
    return rows.map(toUpdateInfo)
  }
  timeline(id: string) {
    const row = this.db.prepare(`
      SELECT json_extract(m.context_json, '$.timeline') AS timeline
      FROM stories s ${latestTimeline} WHERE s.id = ?
    `).get(id) as { timeline: string } | undefined
    return row && { storyId: id, timeline: JSON.parse(row.timeline) as unknown }
  }
  create(story: Story): void {
    this.db
      .prepare(
        `INSERT INTO stories
         (id,title,query,aliases_json,topic_id,item_id,thread_id,event_key,product_id,members_json,watch_json,coverage_warning,check_json,
          status,miss_count,last_match_at,last_prompt_at,created_at,updated_at)
         VALUES (@id,@title,@query,@aliases_json,@topic_id,@item_id,@thread_id,@event_key,@product_id,@members,@watch_json,@coverage_warning,@check_json,
          @status,@miss_count,@last_match_at,@last_prompt_at,@created_at,@updated_at)`
      )
      .run({
        id: story.id,
        title: story.title,
        query: story.query,
        aliases_json: JSON.stringify(story.aliases),
        topic_id: story.topicId,
        item_id: story.itemId ?? null,
        thread_id: story.threadId ?? null,
        event_key: story.eventKey ?? null,
        product_id: story.productId ?? null,
        members: story.members ? JSON.stringify(story.members) : null,
        watch_json: story.watch ? JSON.stringify(story.watch) : null,
        coverage_warning: story.coverageWarning || null,
        check_json: story.check ? JSON.stringify(story.check) : null,
        status: story.status,
        miss_count: story.missCount,
        last_match_at: story.lastMatchAt ?? null,
        last_prompt_at: story.lastPromptAt ?? null,
        created_at: story.createdAt,
        updated_at: story.updatedAt
      })
  }
  get(id: string): Story | undefined {
    const r = this.db.prepare(storiesWithBasis + ' WHERE s.id = ?').get(id) as StoryRow | undefined
    return r ? toStory(r) : undefined
  }
  list(status?: Story['status']): Story[] {
    const rows = (
      status
        ? this.db.prepare(storiesWithBasis + ' WHERE s.status = ? ORDER BY s.updated_at DESC').all(status)
        : this.db.prepare(storiesWithBasis + ' ORDER BY s.updated_at DESC').all()
    ) as StoryRow[]
    return rows.map(toStory)
  }
  byThread(threadId: string): Story | undefined {
    const r = this.db
      .prepare(storiesWithBasis + " WHERE s.thread_id = ? AND s.status != 'archived' ORDER BY s.updated_at DESC LIMIT 1")
      .get(threadId) as StoryRow | undefined
    return r ? toStory(r) : undefined
  }
  update(id: string, patch: StoryPatch): void {
    const scopeChanged = `(@members IS NOT NULL AND @members IS NOT members_json)
      OR (@watch IS NOT NULL AND json_extract(@watch, '$.criticalSourceIds') IS NOT json_extract(watch_json, '$.criticalSourceIds'))`
    this.db.prepare(`
      UPDATE stories SET status=COALESCE(@status,status), miss_count=COALESCE(@missCount,miss_count),
        last_match_at=COALESCE(@lastMatchAt,last_match_at), last_prompt_at=COALESCE(@lastPromptAt,last_prompt_at),
        title=COALESCE(@title,title), aliases_json=COALESCE(@aliases,aliases_json),
        thread_id=CASE WHEN @setThread THEN @threadId ELSE thread_id END,
        watch_revision=watch_revision + (@watch IS NOT NULL AND
          json_extract(@watch, '$.mode', '$.condition', '$.criticalSourceIds') IS NOT
          json_extract(watch_json, '$.mode', '$.condition', '$.criticalSourceIds')),
        watch_json=COALESCE(@watch,watch_json),
        coverage_warning=NULLIF(COALESCE(@warning,CASE WHEN ${scopeChanged} THEN NULL ELSE coverage_warning END),''),
        check_json=COALESCE(@check,CASE WHEN ${scopeChanged} THEN NULL ELSE check_json END),
        members_json=COALESCE(@members,members_json),
        updated_at=@updatedAt
      WHERE id=@id
    `).run({
      id, status: patch.status ?? null, missCount: patch.missCount ?? null,
      lastMatchAt: patch.lastMatchAt ?? null, lastPromptAt: patch.lastPromptAt ?? null,
      title: patch.title ?? null, aliases: patch.aliases ? JSON.stringify(patch.aliases) : null,
      setThread: Number('threadId' in patch), threadId: patch.threadId ?? null,
      watch: patch.watch ? JSON.stringify(patch.watch) : null,
      members: patch.members ? JSON.stringify(patch.members) : null,
      check: patch.check ? JSON.stringify(patch.check) : null,
      warning: patch.coverageWarning ?? null, updatedAt: patch.updatedAt ?? Date.now()
    })
  }
  recordReleases(productId: ProductId, { records, ...status }: ReleaseScan, batchId: number, observedAt: number): boolean {
    return this.db.transaction(() => {
      const accepted = this.db.prepare(`
        INSERT INTO release_scans(product_id, batch_id, observed_at, status_json) VALUES (?, ?, ?, ?)
        ON CONFLICT(product_id) DO UPDATE SET batch_id = excluded.batch_id, observed_at = excluded.observed_at,
          status_json = excluded.status_json
        WHERE excluded.batch_id > release_scans.batch_id AND excluded.observed_at >= release_scans.observed_at
      `).run(productId, batchId, observedAt, JSON.stringify(status))
      if (!accepted.changes) return false

      // A promotion can retain the preview date, so keep both endpoints of each observed state.
      const latest = this.db.prepare(`
        SELECT id, record_json FROM release_observations
        WHERE product_id = ? AND release_id = ? ORDER BY id DESC LIMIT 1
      `)
      const insert = this.db.prepare(`
        INSERT INTO release_observations(product_id, record_json, observed_at, last_observed_at) VALUES (?, ?, ?, ?)
      `)
      const extend = this.db.prepare('UPDATE release_observations SET record_json = ?, last_observed_at = ? WHERE id = ?')
      const observed = new Set<string>()
      for (const record of records) {
        const row = latest.get(productId, record.releaseId) as { id: number; record_json: string } | undefined
        if (row) {
          const previous = JSON.parse(row.record_json) as ReleaseRecord
          if (previous.revisedAt !== undefined && record.revisedAt !== undefined && record.revisedAt < previous.revisedAt) continue
          if (sameReleaseState(previous, record)) {
            observed.add(record.releaseId)
            extend.run(record.revisedAt === undefined ? row.record_json : JSON.stringify(record), observedAt, row.id)
            continue
          }
        }
        observed.add(record.releaseId)
        insert.run(productId, JSON.stringify(record), observedAt, observedAt)
      }
      this.db.prepare('UPDATE release_scans SET observed_ids=? WHERE product_id=?')
        .run(JSON.stringify([...observed]), productId)
      return true
    })()
  }
  releaseStatus(productId: ProductId): ReleaseStatus | undefined {
    const row = this.db.prepare(`
      SELECT batch_id, observed_at, status_json FROM release_scans WHERE product_id = ?
    `).get(productId) as { batch_id: number; observed_at: number; status_json: string } | undefined
    return row && { ...JSON.parse(row.status_json), batchId: row.batch_id, observedAt: row.observed_at }
  }
  releaseHistory(productId: ProductId, limit = -1): ReleaseObservation[] {
    const rows = this.db.prepare(`
      SELECT record_json, observed_at, last_observed_at FROM release_observations WHERE product_id = ? ORDER BY id LIMIT ?
    `).all(productId, limit) as { record_json: string; observed_at: number; last_observed_at: number }[]
    return rows.map(row => ({
      ...JSON.parse(row.record_json), observedAt: row.observed_at, lastObservedAt: row.last_observed_at
    }))
  }
  releaseUpdates(storyId: string): StoryUpdate[] {
    const rows = this.db.prepare(`
      SELECT story_id, batch_id, at, detail_json FROM story_updates
      WHERE story_id = ? AND json_type(detail_json, '$.evidence.release') = 'object'
        AND COALESCE(detail_json->>'weekly', 0) = 0
      ORDER BY rowid
    `).all(storyId) as StoryUpdateRow[]
    return rows.map(toStoryUpdate)
  }
  itemIds(storyId: string): string[] {
    return (this.db.prepare('SELECT item_id FROM story_items WHERE story_id = ?').all(storyId) as Array<{ item_id: string }>).map(
      (r) => r.item_id
    )
  }
  latestItem(storyId: string): { title: string; at: number } | undefined {
    return this.db.prepare(`
      SELECT title, added_at AS at FROM story_items
      WHERE story_id = ? ORDER BY added_at DESC, rowid DESC LIMIT 1
    `).get(storyId) as { title: string; at: number } | undefined
  }
  addItems(storyId: string, itemIds: string[], ts: number): number {
    if (!itemIds.length) return 0
    const topicId = this.get(storyId)?.topicId
    const byId = new SqliteItemStore(this.db).representatives(itemIds, topicId)
    const names = new Map((this.db.prepare('SELECT id,name FROM sources').all() as Array<{ id: string; name: string }>)
      .map((row) => [row.id, row.name]))
    if (byId.size !== new Set(itemIds).size) throw new Error('跟踪的原始条目已不存在')
    const evidence = [...byId.values()].sort((a, b) =>
      (a.publishedAt ?? a.fetchedAt) - (b.publishedAt ?? b.fetchedAt) || a.id.localeCompare(b.id)
    ).map((item) => ({
      itemId: item.id, title: item.title, summary: item.summary, url: item.url,
      sourceId: item.sourceId, sourceName: names.get(item.sourceId) ?? item.sourceId,
      observedAt: item.changedAt, ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt })
    }))
    return this.recordEvidence(storyId, evidence.map(row => ({ evidence: row, fact: inspect(row) })), ts)
  }
  recordEvidence(storyId: string, observations: Parameters<StoryStore['recordEvidence']>[1], ts: number): number {
    if (!observations.length) return 0
    const saveItems = this.db.prepare(`
      INSERT INTO story_items (story_id, item_id, added_at, title, summary, url, source_name, published_at,
                               observed_at, source_id, origin_source_id)
      SELECT ?, value->>'itemId', ?, value->>'title', value->>'summary', value->>'url',
             value->>'sourceName', value->>'publishedAt', value->>'observedAt', value->>'sourceId', value->>'sourceId'
      FROM json_each(?) WHERE true
      ON CONFLICT(story_id, item_id) DO UPDATE SET
        added_at = excluded.added_at, title = excluded.title, summary = excluded.summary,
        url = excluded.url, source_name = excluded.source_name, source_id = excluded.source_id,
        published_at = excluded.published_at, observed_at = excluded.observed_at
      WHERE excluded.added_at >= story_items.added_at AND
        ((story_items.title, story_items.summary, story_items.url) <> (excluded.title, excluded.summary, excluded.url)
         OR excluded.published_at > story_items.published_at)
    `)
    const saveFact = this.db.prepare(`
      INSERT INTO story_facts (story_id, comparison_key, state_key, evidence_json) VALUES (?, ?, ?, ?)
      ON CONFLICT(story_id, comparison_key, state_key) DO UPDATE SET evidence_json = excluded.evidence_json
      WHERE excluded.evidence_json->>'observedAt' > story_facts.evidence_json->>'observedAt'
    `)
    return this.db.transaction(() => {
      for (const { evidence, fact } of observations) {
        const index = factIndex(fact)
        if (index) saveFact.run(storyId, index.comparisonKey, index.stateKey, JSON.stringify(evidence))
      }
      return saveItems.run(storyId, ts, JSON.stringify(observations.map(row => row.evidence))).changes
    })()
  }
  evidence(storyId: string, itemIds?: string[]): StoryEvidence[] {
    if (!itemIds) return this.snapshots(storyId)
    if (!itemIds.length) return []
    return this.snapshots(storyId, `rowid IN (
      SELECT rowid FROM story_items WHERE story_id = @storyId AND item_id IN (SELECT value FROM json_each(@keys))
    )`, itemIds)
  }
  // For a subset, resolve rowids before sorting. An outer story_id predicate can
  // otherwise make SQLite walk the watch's entire chronological index.
  private snapshots(storyId: string, filter = 'story_id = @storyId', keys?: string[]): StoryEvidence[] {
    const rows = this.db.prepare(`
      SELECT item_id AS itemId, title, summary, url, source_name AS sourceName, source_id AS sourceId,
             origin_source_id AS originSourceId,
             published_at AS publishedAt, COALESCE(observed_at, added_at) AS observedAt
      FROM story_items WHERE ${filter} ORDER BY added_at DESC, rowid DESC
    `).all({ storyId, keys: JSON.stringify(keys) }) as Array<Omit<StoryEvidence, 'publishedAt'> & { publishedAt: number | null }>
    return rows.map(({ publishedAt, ...row }) => publishedAt === null ? row : { ...row, publishedAt })
  }
  comparison(storyId: string, { subjects, targetIds, reportUrls }: Parameters<StoryStore['comparison']>[1]) {
    const scopes = new Set(subjects.map(comparisonKey))
    // A renamed article can retract a release without repeating its version.
    // Include the entire affected scope so an intervening correction is visible.
    if (reportUrls.length) {
      const rows = this.db.prepare(`
        SELECT DISTINCT comparison_key FROM story_updates WHERE story_id = ?
        AND detail_json->>'$.evidence.url' IN (SELECT value FROM json_each(?))
      `).all(storyId, JSON.stringify(reportUrls)) as { comparison_key: string }[]
      for (const row of rows) scopes.add(row.comparison_key)
    }
    const keys = JSON.stringify([...scopes])
    const facts = this.db.prepare(`
      SELECT evidence_json FROM story_facts WHERE story_id = ?
        AND comparison_key IN (SELECT value FROM json_each(?))
      ORDER BY evidence_json->>'observedAt' DESC, rowid DESC
    `).all(storyId, keys) as { evidence_json: string }[]
    const known = facts.map(row => JSON.parse(row.evidence_json) as StoryEvidence)
    // An earlier release of another version can supply context but cannot suppress a new one.
    const rows = this.db.prepare(`
      SELECT story_id, batch_id, at, detail_json FROM story_updates WHERE rowid IN (
        SELECT rowid FROM story_updates
        WHERE story_id = @storyId AND comparison_key IN (SELECT value FROM json_each(@keys))
        UNION
        SELECT (SELECT rowid FROM story_updates WHERE story_id = @storyId
                AND COALESCE(detail_json->>'targetId', '') = t.value
                ORDER BY batch_id DESC, rowid DESC LIMIT 1)
        FROM json_each(@targets) t
      ) ORDER BY batch_id DESC, rowid DESC
    `).all({ storyId, keys, targets: JSON.stringify([...targetIds, '']) }) as StoryUpdateRow[]
    return { known, history: rows.map(toStoryUpdate) }
  }
  addUpdate({ storyId, batchId, at, ...detail }: StoryUpdate): void {
    this.db.prepare(`
      INSERT INTO story_updates(story_id, batch_id, at, item_id, change_key, detail_json, comparison_key, pending)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(story_id, batch_id, change_key) DO NOTHING
    `).run(storyId, batchId, at, detail.evidence.itemId, storyChangeKey(detail), JSON.stringify(detail),
      comparisonKey(detail.subject ?? inspect(detail.evidence) ?? {}), detail.weekly ? 0 : 1)
  }
  pendingPage(id: string, offset: number) {
    const row = this.db.prepare(`
      SELECT c.watch_revision, c.judgment_revision, ${pendingPageSql}
      FROM story_context c WHERE c.story_id = @id
    `).get({ id, offset }) as (BasisRow & { pending_json: string }) | undefined
    return row ? pendingPreview(row) : []
  }
  markUpdateRead({ storyId, batchId, changeKey }: StoryUpdateId): boolean {
    return this.db.prepare(`
      UPDATE story_updates SET pending = 0
      WHERE story_id = ? AND batch_id = ? AND change_key = ? AND pending = 1
    `).run(storyId, batchId, changeKey).changes === 1
  }
  updates(storyId: string, limit = -1): StoryUpdate[] {
    const rows = this.db.prepare(`
      SELECT story_id, batch_id, at, detail_json FROM story_updates
      WHERE story_id = ? ORDER BY batch_id DESC, rowid DESC LIMIT ?
    `).all(storyId, limit) as StoryUpdateRow[]
    return rows.map(toStoryUpdate)
  }
  updatesSince(since: number) {
    const rows = this.db.prepare(`
      ${updatesWithBasis}
      WHERE u.at >= ? ORDER BY u.at DESC, u.rowid DESC
    `).all(since) as Array<StoryUpdateRow & BasisRow & { story_title: string }>
    return rows.map((r) => ({ ...toUpdateInfo(r), storyTitle: r.story_title }))
  }
  remove(id: string): void {
    this.db.prepare('DELETE FROM stories WHERE id = ?').run(id)
  }
}

class SqliteVideoStore implements VideoStore {
  constructor(private db: DB) {}

  listCreators(): VideoCreator[] {
    const rows = this.db.prepare('SELECT * FROM video_creators ORDER BY created_at ASC').all() as VideoCreatorRow[]
    return rows.map(toVideoCreator)
  }

  getCreator(id: string): VideoCreator | undefined {
    const r = this.db.prepare('SELECT * FROM video_creators WHERE id = ?').get(id) as VideoCreatorRow | undefined
    return r ? toVideoCreator(r) : undefined
  }

  upsertCreator(creator: VideoCreator): void {
    this.db
      .prepare(
        `INSERT INTO video_creators (id,channel_id,name,handle,created_at,updated_at)
         VALUES (@id,@channel_id,@name,@handle,@created_at,@updated_at)
         ON CONFLICT(id) DO UPDATE SET channel_id=excluded.channel_id, name=excluded.name,
           handle=excluded.handle, updated_at=excluded.updated_at`
      )
      .run({
        id: creator.id,
        channel_id: creator.channelId,
        name: creator.name,
        handle: creator.handle ?? null,
        created_at: creator.createdAt,
        updated_at: creator.updatedAt
      })
  }

  removeCreator(id: string): void {
    this.db.prepare('DELETE FROM video_creators WHERE id = ?').run(id)
  }

  listReports(creatorId?: string): VideoReport[] {
    const rows = (
      creatorId
        ? this.db
            .prepare('SELECT * FROM video_reports WHERE creator_id = ? ORDER BY published_at DESC, created_at DESC')
            .all(creatorId)
        : this.db.prepare('SELECT * FROM video_reports ORDER BY published_at DESC, created_at DESC').all()
    ) as VideoReportRow[]
    return rows.map(toVideoReport)
  }

  getReport(videoId: string): VideoReport | undefined {
    const r = this.db.prepare('SELECT * FROM video_reports WHERE video_id = ?').get(videoId) as VideoReportRow | undefined
    return r ? toVideoReport(r) : undefined
  }

  saveReport(report: VideoReport): void {
    this.db
      .prepare(
        `INSERT INTO video_reports
         (id,creator_id,video_id,title,url,published_at,duration_sec,language,transcript_md,summary_md,model,created_at,updated_at)
         VALUES (@id,@creator_id,@video_id,@title,@url,@published_at,@duration_sec,@language,@transcript_md,@summary_md,@model,@created_at,@updated_at)
         ON CONFLICT(video_id) DO UPDATE SET creator_id=excluded.creator_id, title=excluded.title,
           url=excluded.url, published_at=excluded.published_at, duration_sec=excluded.duration_sec,
           language=excluded.language, transcript_md=excluded.transcript_md, summary_md=excluded.summary_md,
           model=excluded.model, updated_at=excluded.updated_at`
      )
      .run({
        id: report.id,
        creator_id: report.creatorId,
        video_id: report.videoId,
        title: report.title,
        url: report.url,
        published_at: report.publishedAt ?? null,
        duration_sec: report.durationSec ?? null,
        language: report.language ?? null,
        transcript_md: report.transcriptMd,
        summary_md: report.summaryMd,
        model: report.model,
        created_at: report.createdAt,
        updated_at: report.updatedAt
      })
  }

  removeReport(videoId: string): void {
    this.db.prepare('DELETE FROM video_reports WHERE video_id = ?').run(videoId)
  }
}

class SqliteDecisionStore implements DecisionStore {
  constructor(private db: DB) {}

  get(itemId: string): DecisionNote | undefined {
    const r = this.db.prepare('SELECT * FROM decision_notes WHERE item_id = ?').get(itemId) as DecisionRow | undefined
    return r ? toDecision(r) : undefined
  }

  listByIds(itemIds: string[]): DecisionNote[] {
    if (itemIds.length === 0) return []
    const placeholders = itemIds.map(() => '?').join(',')
    const rows = this.db
      .prepare(`SELECT * FROM decision_notes WHERE item_id IN (${placeholders})`)
      .all(...itemIds) as DecisionRow[]
    return rows.map(toDecision)
  }

  recent(sinceTs: number, limit = 200): DecisionNote[] {
    const rows = this.db
      .prepare('SELECT * FROM decision_notes WHERE updated_at >= ? ORDER BY updated_at DESC LIMIT ?')
      .all(sinceTs, limit) as DecisionRow[]
    return rows.map(toDecision)
  }

  review(from: number, until: number, limit = -1): ReviewedDecision[] {
    const rows = this.db.prepare(`
      SELECT d.*, i.title, i.url, i.published_at, COALESCE(s.name, i.source_id) AS source_name
      FROM decision_notes d
      LEFT JOIN items i ON i.id = d.item_id
      LEFT JOIN sources s ON s.id = i.source_id
      WHERE d.updated_at >= ? AND d.updated_at < ?
      ORDER BY d.updated_at DESC LIMIT ?
    `).all(from, until, limit) as Array<DecisionRow & {
      title: string | null; url: string | null; published_at: number | null; source_name: string | null
    }>
    return rows.map((row) => ({
      ...toDecision(row),
      ...(row.title !== null ? { title: row.title } : {}),
      ...(row.url !== null ? { url: row.url } : {}),
      ...(row.published_at !== null ? { publishedAt: row.published_at } : {}),
      ...(row.source_name !== null ? { sourceName: row.source_name } : {})
    }))
  }

  upsert(note: DecisionNote): void {
    this.db
      .prepare(
        `INSERT INTO decision_notes (item_id,note,verify_at,created_at,updated_at,revision)
         VALUES (@item_id,@note,@verify_at,@created_at,@updated_at,hex(randomblob(16)))
         ON CONFLICT(item_id) DO UPDATE SET note=excluded.note, verify_at=excluded.verify_at,
           revision=CASE WHEN note IS excluded.note THEN revision ELSE excluded.revision END,
           updated_at=excluded.updated_at`
      )
      .run({
        item_id: note.itemId,
        note: note.note,
        verify_at: note.verifyAt ?? null,
        created_at: note.createdAt,
        updated_at: note.updatedAt
      })
  }

  remove(itemId: string): void {
    this.db.prepare('DELETE FROM decision_notes WHERE item_id = ?').run(itemId)
  }
}

class SqliteEntityStore implements EntityStore {
  constructor(private db: DB) {}

  /** Replace derived links inside the primary report transaction, with one matcher per batch. */
  itemIndexer() {
    const match = entityMatcher(this.list())
    const clear = this.db.prepare('DELETE FROM item_entities WHERE item_id = ?')
    const link = this.db.prepare('INSERT INTO item_entities (entity_id,item_id) VALUES (?,?)')
    return (item: Item) => {
      clear.run(item.id)
      for (const id of match(item)) link.run(id, item.id)
    }
  }

  list(): Entity[] {
    return (this.db.prepare('SELECT * FROM entities ORDER BY name ASC').all() as EntityRow[]).map(toEntity)
  }

  get(id: string): Entity | undefined {
    const r = this.db.prepare('SELECT * FROM entities WHERE id = ?').get(id) as EntityRow | undefined
    return r ? toEntity(r) : undefined
  }

  upsert(entity: Entity): void {
    this.db
      .prepare(
        `INSERT INTO entities (id,name,kind,aliases_json,created_at,updated_at)
         VALUES (@id,@name,@kind,@aliases_json,@created_at,@updated_at)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, kind=excluded.kind,
           aliases_json=excluded.aliases_json, updated_at=excluded.updated_at`
      )
      .run({
        id: entity.id,
        name: entity.name,
        kind: entity.kind,
        aliases_json: JSON.stringify(entity.aliases),
        created_at: entity.createdAt,
        updated_at: entity.updatedAt
      })
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM entities WHERE id = ?').run(id)
  }

  link(entityId: string, itemIds: string[]): void {
    if (itemIds.length === 0) return
    const stmt = this.db.prepare('INSERT OR IGNORE INTO item_entities (entity_id,item_id) VALUES (?,?)')
    this.db.transaction((ids: string[]) => {
      for (const id of ids) stmt.run(entityId, id)
    })(itemIds)
  }

  clearLinks(entityId?: string): void {
    if (entityId === undefined) this.db.prepare('DELETE FROM item_entities').run()
    else this.db.prepare('DELETE FROM item_entities WHERE entity_id = ?').run(entityId)
  }

  itemIds(entityId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT ie.item_id FROM item_entities ie
         JOIN items i ON i.id = ie.item_id
         WHERE ie.entity_id = ?
         ORDER BY COALESCE(i.published_at, i.fetched_at) DESC`
      )
      .all(entityId) as Array<{ item_id: string }>
    return rows.map((r) => r.item_id)
  }

  timeline(entityId: string, { limit, windows, extraIds }: TimelineQuery): TimelineEntry[] {
    // 恢复时由日期窗口驱动时间索引，再查实体归属。普通阅读按实体取最近若干条。
    const linked = windows ? `
        SELECT i.id AS item_id FROM json_each(@windows) w
        CROSS JOIN items i CROSS JOIN item_entities ie
        WHERE COALESCE(i.published_at, i.fetched_at) >= json_extract(w.value, '$[0]')
          AND COALESCE(i.published_at, i.fetched_at) < json_extract(w.value, '$[1]')
          AND ie.entity_id = @entityId AND ie.item_id = i.id
      ` : `
        SELECT ie.item_id FROM item_entities ie JOIN items i ON i.id = ie.item_id
        WHERE ie.entity_id = @entityId
        ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, ie.item_id
        LIMIT @limit
      `
    return this.db.prepare(`
      WITH linked AS (${linked})
      SELECT i.id, i.title, i.summary, i.url, COALESCE(i.published_at, i.fetched_at) AS at,
             COALESCE(s.name, i.source_id) AS sourceName
      FROM items i JOIN sources s ON s.id = i.source_id
      WHERE i.id IN (SELECT item_id FROM linked UNION ALL SELECT value FROM json_each(@extraIds))
      ORDER BY at DESC, i.id
    `).all({
      entityId, limit: limit ?? -1, windows: windows ? JSON.stringify(windows) : null, extraIds: JSON.stringify(extraIds)
    }) as TimelineEntry[]
  }

  counts(): Array<{ entityId: string; count: number; latestAt: number }> {
    return (
      this.db
        .prepare(
          `SELECT ie.entity_id, COUNT(*) AS count,
                  MAX(COALESCE(i.published_at, i.fetched_at)) AS latest_at
           FROM item_entities ie JOIN items i ON i.id = ie.item_id
           GROUP BY ie.entity_id`
        )
        .all() as Array<{ entity_id: string; count: number; latest_at: number }>
    ).map((r) => ({ entityId: r.entity_id, count: int(r.count), latestAt: int(r.latest_at) }))
  }

  linkCount(): number {
    return int((this.db.prepare('SELECT COUNT(*) c FROM item_entities').get() as { c: number }).c)
  }
}

class SqliteEventNoteStore implements EventNoteStore {
  constructor(private db: DB) {}

  get(eventKey: string): EventNote | undefined {
    const r = this.db.prepare('SELECT * FROM event_notes WHERE event_key = ?').get(eventKey) as EventNoteRow | undefined
    return r ? toEventNote(r) : undefined
  }

  recent(sinceTs: number, limit = 100): EventNote[] {
    return this.review(sinceTs, Number.MAX_SAFE_INTEGER, limit)
  }

  review(from: number, until: number, limit = -1): EventNote[] {
    const rows = this.db
      .prepare('SELECT * FROM event_notes WHERE updated_at >= ? AND updated_at < ? ORDER BY updated_at DESC LIMIT ?')
      .all(from, until, limit) as EventNoteRow[]
    return rows.map(toEventNote)
  }

  upsert(note: EventNote): void {
    this.db
      .prepare(
        `INSERT INTO event_notes (event_key,note,entity_id,title,event_type,latest_at,created_at,updated_at,revision)
         VALUES (@event_key,@note,@entity_id,@title,@event_type,@latest_at,@created_at,@updated_at,hex(randomblob(16)))
         ON CONFLICT(event_key) DO UPDATE SET note=excluded.note, entity_id=excluded.entity_id,
           revision=CASE WHEN note IS excluded.note THEN revision ELSE excluded.revision END,
           title=excluded.title, event_type=excluded.event_type, latest_at=excluded.latest_at,
           updated_at=excluded.updated_at`
      )
      .run({
        event_key: note.eventKey,
        note: note.note,
        entity_id: note.entityId ?? null,
        title: note.title ?? null,
        event_type: note.eventType ?? null,
        latest_at: note.latestAt ?? null,
        created_at: note.createdAt,
        updated_at: note.updatedAt
      })
  }

  remove(eventKey: string): void {
    this.db.prepare('DELETE FROM event_notes WHERE event_key = ?').run(eventKey)
  }
}

class SqliteManualEventStore implements ManualEventStore {
  constructor(private db: DB) {}

  list(entityId?: string): ManualEvent[] {
    const rows = (
      entityId
        ? this.db.prepare('SELECT * FROM manual_events WHERE entity_id = ? ORDER BY updated_at DESC').all(entityId)
        : this.db.prepare('SELECT * FROM manual_events ORDER BY updated_at DESC').all()
    ) as ManualEventRow[]
    return rows.map(toManualEvent)
  }

  get(id: string): ManualEvent | undefined {
    const r = this.db.prepare('SELECT * FROM manual_events WHERE id = ?').get(id) as ManualEventRow | undefined
    return r ? toManualEvent(r) : undefined
  }

  byKey(eventKey: string): ManualEvent | undefined {
    const r = this.db.prepare('SELECT * FROM manual_events WHERE event_key = ?').get(eventKey) as ManualEventRow | undefined
    return r ? toManualEvent(r) : undefined
  }

  referencedKeys(): Set<string> {
    return new Set(this.db.prepare(REFERENCED_EVENT_KEYS).pluck().all() as string[])
  }

  unboundKeys(): string[] {
    const rows = this.db.prepare(`
      ${REFERENCED_EVENT_KEYS}
      EXCEPT SELECT event_key FROM manual_events WHERE event_key IS NOT NULL
    `).all() as Array<{ event_key: string }>
    return rows.map((r) => r.event_key)
  }

  upsert(event: ManualEvent): void {
    this.db
      .prepare(
        `INSERT INTO manual_events (id,entity_id,title,event_key,event,item_ids_json,created_at,updated_at)
         VALUES (@id,@entity_id,@title,@event_key,@event,@item_ids_json,@created_at,@updated_at)
         ON CONFLICT(id) DO UPDATE SET event_key=excluded.event_key, title=excluded.title, event=excluded.event,
           item_ids_json=excluded.item_ids_json, updated_at=excluded.updated_at`
      )
      .run({
        id: event.id,
        entity_id: event.entityId,
        event_key: event.eventKey ?? null,
        title: event.title,
        event: event.event,
        item_ids_json: JSON.stringify(event.itemIds),
        created_at: event.createdAt,
        updated_at: event.updatedAt
      })
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM manual_events WHERE id = ?').run(id)
  }
}

const promptColumns = 'id, name, version, system_md AS systemMd, created_at AS createdAt, updated_at AS updatedAt'

class SqlitePromptStore implements PromptProfileStore {
  constructor(private db: DB) {}
  list(): PromptProfile[] {
    return this.db.prepare(`SELECT ${promptColumns} FROM prompt_profiles ORDER BY created_at ASC`).all() as PromptProfile[]
  }
  get(id: string): PromptProfile | undefined {
    return this.db.prepare(`SELECT ${promptColumns} FROM prompt_profiles WHERE id = ?`).get(id) as PromptProfile | undefined
  }
  create(profile: PromptProfile): void {
    this.db
      .prepare(
        `INSERT INTO prompt_profiles (id,name,version,system_md,created_at,updated_at)
         VALUES (@id,@name,@version,@systemMd,@createdAt,@updatedAt)`
      )
      .run(profile)
  }
  update(id: string, patch: { name?: string; systemMd?: string }): PromptProfile | undefined {
    return this.db.transaction(() => {
      this.db.prepare(
        `INSERT INTO prompt_profile_versions (profile_id, version, system_md, created_at)
         SELECT id, version, system_md, updated_at FROM prompt_profiles WHERE id = ?`
      ).run(id)
      return this.db.prepare(
        `UPDATE prompt_profiles SET name=COALESCE(?, name), system_md=COALESCE(?, system_md),
           version=version+1, updated_at=? WHERE id=? RETURNING ${promptColumns}`
      ).get(patch.name ?? null, patch.systemMd ?? null, Date.now(), id) as PromptProfile | undefined
    })()
  }
  versions(id: string): PromptProfileVersion[] {
    return (
      this.db
        .prepare('SELECT * FROM prompt_profile_versions WHERE profile_id = ? ORDER BY version DESC')
        .all(id) as Array<{ profile_id: string; version: number; system_md: string; created_at: number }>
    ).map((r) => ({
      profileId: r.profile_id,
      version: r.version,
      systemMd: r.system_md,
      createdAt: r.created_at
    }))
  }
  restore(id: string, version: number): PromptProfile | undefined {
    const old = this.db.prepare(
      'SELECT system_md AS systemMd FROM prompt_profile_versions WHERE profile_id = ? AND version = ?'
    ).get(id, version) as { systemMd: string } | undefined
    return old && this.update(id, old)
  }
  remove(id: string): void {
    this.db.transaction(() => {
      this.db.prepare('UPDATE topics SET prompt_profile_id = NULL, updated_at = ? WHERE prompt_profile_id = ?').run(Date.now(), id)
      this.db.prepare('DELETE FROM prompt_profiles WHERE id = ?').run(id)
    })()
  }
  evaluations(topicId: string, limit = 20): PromptEvaluation[] {
    return (
      this.db
        .prepare('SELECT * FROM prompt_evaluations WHERE topic_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(topicId, limit) as Array<{
        id: string; topic_id: string; profile_id: string; profile_name: string; profile_version: number
        rating: number; notes: string | null; metrics_json: string; created_at: number; trial_json: string | null
      }>
    ).map((r) => ({
      id: r.id,
      topicId: r.topic_id,
      profileId: r.profile_id,
      profileName: r.profile_name,
      profileVersion: r.profile_version,
      rating: r.rating,
      ...(r.notes ? { notes: r.notes } : {}),
      metrics: JSON.parse(r.metrics_json) as Record<string, number>,
      ...(r.trial_json ? { trial: JSON.parse(r.trial_json) as PromptEvaluation['trial'] } : {}),
      createdAt: r.created_at
    }))
  }
  addEvaluation(e: PromptEvaluation): void {
    this.db
      .prepare(
        `INSERT INTO prompt_evaluations
         (id,topic_id,profile_id,profile_name,profile_version,rating,notes,metrics_json,created_at,trial_json)
         VALUES (@id,@topic_id,@profile_id,@profile_name,@profile_version,@rating,@notes,@metrics_json,@created_at,@trial_json)`
      )
      .run({
        id: e.id,
        topic_id: e.topicId,
        profile_id: e.profileId,
        profile_name: e.profileName,
        profile_version: e.profileVersion,
        rating: e.rating,
        notes: e.notes ?? null,
        metrics_json: JSON.stringify(e.metrics),
        trial_json: e.trial ? JSON.stringify(e.trial) : null,
        created_at: e.createdAt
      })
  }
}

class SqliteStore implements Store {
  readonly rechecks: Store['rechecks']
  readonly deliveries: Store['deliveries']
  readonly sources: SourceStore
  readonly domains: DomainStore
  readonly topics: TopicStore
  readonly items: ItemStore
  readonly briefs: BriefStore
  readonly chat: ChatStore
  readonly stories: StoryStore
  readonly prompts: PromptProfileStore
  readonly runs: RunStore
  readonly flags: FlagStore
  readonly checks: Store['checks']
  readonly settings: SettingsStore
  readonly videos: VideoStore
  readonly decisions: DecisionStore
  readonly entities: EntityStore
  readonly eventNotes: EventNoteStore
  readonly manualEvents: ManualEventStore

  constructor(private db: DB) {
    this.checks = checkStore(db)
    this.rechecks = recheckStore(db)
    this.deliveries = deliveryStore(db)
    this.sources = new SqliteSourceStore(db)
    this.domains = new SqliteDomainStore(db)
    this.topics = new SqliteTopicStore(db)
    this.items = new SqliteItemStore(db)
    this.briefs = new SqliteBriefStore(db)
    this.chat = new SqliteChatStore(db)
    this.stories = new SqliteStoryStore(db)
    this.prompts = new SqlitePromptStore(db)
    this.runs = new SqliteRunStore(db)
    this.flags = new SqliteFlagStore(db)
    this.settings = new SqliteSettingsStore(db)
    this.videos = new SqliteVideoStore(db)
    this.decisions = new SqliteDecisionStore(db)
    this.entities = new SqliteEntityStore(db)
    this.eventNotes = new SqliteEventNoteStore(db)
    this.manualEvents = new SqliteManualEventStore(db)
  }

  schemaVersion(): number {
    return schemaVersion(this.db)
  }

  transaction<T>(fn: () => T): T {
    // Reserve the writer before reading state that a concurrent commit could invalidate.
    return this.db.transaction(fn).immediate()
  }
  close(): void {
    this.db.close()
  }
}

/**
 * 保底主题：迁移会给老库建 'ai'，但全新的库要等这次调用。
 *
 * 放在仓储工厂而不是 app 层，是因为 brief_items.topic_id 有外键——
 * 任何写「已推送」的路径都必须先有一个主题存在，否则写入直接失败。
 */
function ensureDefaultDomain(store: Store): Store {
  if (store.domains.list().length > 0) return store
  store.domains.upsert({ id: 'ai', name: 'AI', createdAt: Date.now() })
  return store
}

function ensureDefaultTopic(store: Store): Store {
  if (store.topics.list().length > 0) return store
  const now = Date.now()
  store.topics.upsert({
    id: 'ai',
    name: 'AI 综合',
    domainId: 'ai',
    enabled: true,
    hour: 8,
    minute: 30,
    createdAt: now,
    updatedAt: now
  })
  return store
}

export interface StoreOptions {
  /** CLI 用：只读打开，不迁移、不 seed 默认主题 */
  readOnly?: boolean
}

export function createStore(file: string, opts: StoreOptions = {}): Store {
  const store = new SqliteStore(openDatabase(file, opts))
  if (opts.readOnly) return store
  return ensureDefaultTopic(ensureDefaultDomain(store))
}

/** 测试用：内存库 */
export function createMemoryStore(): Store {
  return ensureDefaultTopic(ensureDefaultDomain(new SqliteStore(openDatabase(':memory:'))))
}
