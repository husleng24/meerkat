/**
 * 主进程 IPC：renderer 只能通过这里访问数据与网络。
 *
 * 约定：
 *  - 入参一律在边界校验（renderer 可以被 XSS 影响，不能信任）
 *  - 长任务（全量自检）走事件推送进度，不用轮询
 *  - 所有 handler 都返回 Result 形状，尽量不把异常抛给渲染层
 */
import { BrowserWindow, Notification, app, dialog, ipcMain, net, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { productRecheck, reviewProduct } from '../app/review-product'
import { replaySessions } from './selection-replay'
import { checkHistory } from '../app/check-history'
import { previewEvidence, searchEvidence } from '../app/public-evidence'
import { dispatchDelivery } from './delivery'
import { createStore } from '../adapters/store-sqlite/store'
import { fetchSource } from '../adapters/sources'
import { summarizeProbe, type ProbeResult } from '../app/source-health'
import { latestCollection, probeSource } from '../app/run-collect'
import { productIds } from '../core/domain/product'
import { previewProduct, productHistory, startProduct } from '../app/product-watch'
import { listStoryProgress, pendingProgressPage } from '../app/story-progress'
import { DEFAULT_SCHEDULE, isValidSchedule } from '../app/schedule'
import { addSource, validateSource } from '../app/source-edit'
import { applyImport, buildPack, parsePack, planImport } from '../app/source-pack'
import { briefKind } from '../app/brief-trace'
import { briefRevision } from '../app/brief-revision'
import { seedSources as seedSourcesFrom } from '../app/seed-sources'
import { MAX_TOPIC_SOURCES, replaceTopicSource, seedDefaultMembership, topicNameError } from '../app/topics'
import { parseTopicPresets, seedTopicPresets } from '../app/topic-presets'
import {
  grandfatherOnboarding, markOnboardingComplete, onboardingSourcePreviews,
  onboardingStatus, prepareOnboarding
} from '../app/onboarding'
import { bootstrapEntities } from '../app/entities'
import { createEntity, updateEntity, rebuildEntityIndex } from '../app/entities'
import { entityPeriods } from '../app/entity-events'
import { findEvent, entityEvents, entityTimeline, removeEntity, restoreEventBindings, saveEventNote } from '../app/event-identity'
import { mergeEvents, mergeHistory, restoreAutomaticEvent, splitEvent, undoMerge } from '../app/event-merge'
import { hasAgentMention } from '../app/agent-intent'
import { semanticBindClaims, type SemanticClaim } from '../app/claim-semantic'
import { readAuthConfig, saveAuthConfig, signInEmail, signInGithub, signOut, signUpEmail, status as authStatus } from './auth'
import { topicStats } from '../app/topic-stats'
import { briefCards } from '../app/brief-cards'
import { NEW_TOPIC_SOURCE_LIMIT, recommendSources, recommendSourcesForNewTopic } from '../app/source-recommend'
import { setEnabled as setAutoLaunch, state as autoLaunchState } from './autolaunch'
import { readSchedule, writeSchedule } from './scheduler'
import { lastRunKey } from '../core/domain/schedule'
import { copyBriefRichText, exportBrief } from './export'
import { extractBriefSummary } from '../app/brief-summary'
import { loadBuiltinPrompt } from './prompts'
import { builtinPrompt, MAX_PROMPT_NAME_LENGTH, saveTopicPrompt } from '../app/prompt-profile'
import { resolveSelectionPolicy } from '../app/selection-policy'
import { BUCKETS } from '../core/domain/types'
import { TrialRatings } from './prompt-eval'
import { recomposeDaily, runDaily, type DailyDeps, type DailyOutcome, type RecomposeOutcome } from './daily'
import { checkForUpdate, isUpdateCheckDue, recheckUpdateForVersion, type UpdateCheckResult } from './update-check'
import {
  buildPushText,
  detectPlatform,
  migrateWebhook,
  readPushConfig,
  readPushState,
  savePushConfig,
  sendPush,
  type PushPlatform
} from './push'
import {
  readEmailConfig,
  readEmailState,
  saveEmailConfig,
  sendEmail,
  validateEmailConfig
} from './email'
import { getSmtpPassword } from './email-secret'
import { startShare, stopShare } from './share'
import {
  chatModels,
  defaultChatModel,
  ensureItemThread,
  ensureEventThread,
  ensureThread,
  previewContextTokens,
  sendChatMessage,
  threadBriefStale,
  type ChatDeps
} from './chat'
import { createProviderInstance, modelOverrideKey } from './providers'
import { configuredComposeTarget, configuredProviders } from './configured-models'
import { fetchCreator } from '../adapters/youtube/creator'
import { VideoCatalog } from './video-catalog'
import { fetchVideoTranscript, transcriptToMarkdown } from '../adapters/youtube/transcript'
import { renderVideoSummary, summarizeVideo } from '../app/video-summary'
import { weeklyReview } from '../app/weekly-review'
import { configureWatch, markStoryPrompted, setStoryStatus, startWatch, storiesToReview } from '../app/story-tracking'
import { watchTopics } from '../app/story-coverage'
import { broadcast } from './broadcast'
import { PROVIDERS, providerMeta } from '../core/chat/providers'
import { chatLatch } from './run-control'
import { beginRun, cancelRun, currentRun, endRun } from './run-control'
import { RunCancelledError } from '../app/run-cancel'
import { resourcePath } from './paths'
import { log } from './log'
import { runStoriesAfterCollect } from './story-runner'
import { exportDiagnostic } from './diagnostic'
import { composeFeedback, copyFeedback, saveFeedback } from './feedback'
import { allKeyStatuses, clearApiKey, importFromDsh, keyStatus, setApiKey } from './keystore'
import type { Store } from '../core/ports/store'

let store: Store | null = null

/** 逐源进度：设置页和首启引导都用它显示 12/35，而不是只转圈 */
function broadcastRunProgress(payload: {
  topicId: string
  done: number
  total: number
  name: string
  ok: boolean
  n: number
}): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('run:progress', payload)
  }
}

function requireStore(): Store {
  if (!store) throw new Error('store 尚未初始化')
  return store
}

/**
 * 首次运行：把 sources.json 灌进库。
 * 规则本身在 app/seed-sources.ts（纯函数，自检与脚本共用），这里只负责读文件。
 */
export function seedSources(s: Store): number {
  const file = resourcePath('sources.json')
  if (!existsSync(file)) return 0
  try {
    return seedSourcesFrom(s, JSON.parse(readFileSync(file, 'utf8')))
  } catch (err) {
    log('warn', `初始化来源失败：${err instanceof Error ? err.message : String(err)}`)
    return 0
  }
}

/** Load the declarative built-in topics from resources/topic-presets.json. */
export function seedTopicPresetsFromResource(s: Store): void {
  const file = resourcePath('topic-presets.json')
  if (!existsSync(file)) return
  try {
    const parsed = parseTopicPresets(JSON.parse(readFileSync(file, 'utf8')))
    const result = seedTopicPresets(s, parsed)
    if (result.createdTopics > 0) log('info', `预置主题：新建 ${result.createdTopics} 个`)
    if (result.skipped.length > 0) log('info', `预置主题跳过：${result.skipped.join('、')}`)
  } catch (err) {
    log('warn', `初始化预置主题失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

const toggleSchema = z.object({ id: z.string().min(1), enabled: z.boolean() })
const sourceIdSchema = z.string().min(1)
const MAX_SOURCE_PACK_BYTES = 2 * 1024 * 1024
const topicIdSchema = z.string().min(1).max(40)
const newSourceSchema = z.object({
  name: z.string().min(1).max(80),
  url: z.string().max(500).optional(),
  kind: z.string().min(2).max(30),
  tier: z.number().int(),
  bucketHint: z.string().min(2).max(30),
  topicIds: z.array(topicIdSchema).optional()
})
const updateSourceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  url: z.string().max(500).optional(),
  tier: z.number().int(),
  bucketHint: z.string().min(2).max(30)
})
const feedbackSchema = z.object({
  category: z.enum(['bug', 'idea', 'source', 'other']),
  message: z.string().min(1).max(4000),
  includeDiagnostics: z.boolean()
})
const feedbackTextSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(20_000)
})
const providerIdSchema = z.enum(['deepseek', 'openai', 'anthropic'])
const chatEnsureSchema = z.object({
  topicId: topicIdSchema,
  briefDate: z.string().max(20).optional(),
  model: z.string().max(40).optional()
})
const storyStatusSchema = z.enum(['active', 'paused', 'archived'])
const storyIdSchema = z.object({ id: z.string().min(1).max(80) })
const storyUpdateIdSchema = z.object({
  storyId: storyIdSchema.shape.id,
  batchId: z.number().int().nonnegative(),
  changeKey: z.string().min(1)
})
const watchSchema = z.object({
  mode: z.enum(['progress', 'condition', 'counter', 'weekly']),
  condition: z.string().trim().min(1).max(160).optional(),
  criticalSourceIds: z.array(sourceIdSchema).max(MAX_TOPIC_SOURCES).optional()
})
const itemWatchTarget = z.object({
  itemId: z.string().min(1).max(200),
  topicId: topicIdSchema
})
const eventWatchTarget = z.object({
  entityId: z.string().min(1).max(100),
  key: z.string().min(1).max(200),
  topicId: topicIdSchema
})
const startWatchSchema = z.union([
  itemWatchTarget.extend({ watch: z.literal('quick') }).strict(),
  itemWatchTarget.extend({ watch: watchSchema, allowUncovered: z.boolean().optional() })
])
const productTarget = z.object({ productId: z.enum(productIds), topicId: topicIdSchema })
const startProductSchema = productTarget.extend({ token: z.string().min(1).max(4096) })
const productPageSchema = z.object({ id: z.string().min(1).max(80), offset: z.number().int().nonnegative() })
const coverageSchema = z.union([itemWatchTarget, eventWatchTarget.partial({ entityId: true })])

function storyResult<T extends { ok: boolean }>(result: T): T {
  if (result.ok) broadcast('stories:updated')
  return result
}
const chatEnsureItemSchema = z.object({
  topicId: topicIdSchema,
  itemId: z.string().min(1).max(80),
  model: z.string().max(40).optional()
})
const chatEnsureEventSchema = z.object({
  topicId: topicIdSchema,
  eventKey: z.string().min(1).max(200),
  title: z.string().max(200),
  itemId: z.string().min(1).max(80).optional(),
  model: z.string().max(40).optional()
})
const chatSendSchema = z.object({
  threadId: z.string().min(1).max(60),
  text: z.string().max(4_000),
  actionId: z.enum(['ask', 'summarize5', 'compare', 'why', 'reorder']).optional(),
  model: z.string().max(40).optional(),
  includePrevious: z.boolean().optional()
})
const topicNameSchema = z.string().trim().min(1).max(30)
const topicCreateSchema = z.object({
  id: z.string().trim().min(1).max(40),
  name: topicNameSchema,
  /** 所属领域；不传落到默认领域 */
  domainId: z.string().min(1).max(40).optional(),
  /** 新主题默认收录的源；不传走推荐源（8 个） */
  sourceIds: z.array(z.string().min(1)).max(200).optional(),
  editorialFocus: z.string().max(200).optional()
})
const domainCreateSchema = z.object({
  id: z.string().min(1).max(40).optional(),
  name: z.string().min(1).max(30)
})
const domainRenameSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(30)
})
const selectionPolicySchema = z.object({
  windowHours: z.number(),
  maxItems: z.number(),
  targetMin: z.number(),
  targetMax: z.number(),
  buckets: z.array(z.enum(BUCKETS)).max(20),
  boostKeywords: z.array(z.string()).max(50),
  suppressKeywords: z.array(z.string()).max(50)
})
const topicUpdateSchema = z.object({
  id: topicIdSchema,
  name: topicNameSchema.optional(),
  enabled: z.boolean().optional(),
  editorialFocus: z.string().max(200).optional(),
  promptProfileId: z.string().max(80).nullable().optional(),
  selectionPolicy: selectionPolicySchema.optional()
})
const onboardingStartSchema = z.object({ topicId: topicIdSchema })
const onboardingCompleteSchema = z.object({ skipped: z.literal(true) })
const promptIdSchema = z.string().min(1).max(80)
const promptRestoreSchema = z.object({ id: promptIdSchema, version: z.number().int().min(1) })
const promptBaseSchema = z.object({
  topicId: topicIdSchema,
  profileId: promptIdSchema,
  profileVersion: z.number().int().min(0)
})
const promptTextSchema = z.string().max(200_000)
const promptSaveSchema = promptBaseSchema.extend({
  systemMd: promptTextSchema,
  name: z.string().trim().min(1).max(MAX_PROMPT_NAME_LENGTH).optional(),
  saveAs: z.literal('copy').optional()
})
const promptDryRunSchema = promptBaseSchema.extend({
  systemMd: promptTextSchema.optional(),
  selectionPolicy: selectionPolicySchema.optional()
})
const promptEvalSchema = z.object({
  trialId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  notes: z.string().max(2000).optional()
})
const scheduleSetSchema = z.object({
  topicId: z.string().min(1).max(40),
  enabled: z.boolean(),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59)
})
const exportRequestSchema = z.discriminatedUnion('format', [
  z.object({
    format: z.literal('md'),
    topicId: topicIdSchema,
    date: z.string().min(1).max(20)
  }),
  z.object({
    format: z.literal('html'),
    topicId: topicIdSchema,
    date: z.string().min(1).max(20),
    html: z.string().min(1).max(2_000_000)
  }),
  z.object({
    format: z.literal('pdf'),
    topicId: topicIdSchema,
    date: z.string().min(1).max(20),
    html: z.string().min(1).max(2_000_000)
  })
])
const searchSchema = z.object({
  q: z.string().regex(/^[^\0]{0,200}$/u),
  bucket: z.enum(BUCKETS).optional(),
  sourceId: sourceIdSchema.max(80).optional(),
  days: z.number().int().min(1).max(3650).optional(),
  sort: z.enum(['score', 'time']).optional()
})
const flagsSetSchema = z.object({
  itemId: z.string().min(1),
  patch: z
    .object({
      isRead: z.boolean().optional(),
      isSaved: z.boolean().optional(),
      isHidden: z.boolean().optional()
    })
    .refine((p) => p.isRead !== undefined || p.isSaved !== undefined || p.isHidden !== undefined, {
      message: '至少给一个字段'
    })
})

const UPDATE_LAST_KEY = 'update.lastCheckedAt'
const UPDATE_LAST_SUCCESS_KEY = 'update.lastSuccessAt'
const UPDATE_CACHE_KEY = 'update.cached'
const UPDATE_NOTIFIED_KEY = 'update.notified'

let updateCheckInFlight: Promise<UpdateCheckResult> | null = null

/** Shared by manual and background checks; only successful results replace the cache. */
async function runUpdateCheck(): Promise<UpdateCheckResult> {
  const s = requireStore()
  const r = await checkForUpdate(
    (url, init) => net.fetch(url, init) as never,
    { current: app.getVersion(), platform: process.platform, arch: process.arch }
  )
  const now = Date.now()
  s.settings.set(UPDATE_LAST_KEY, now)
  if (r.ok) {
    s.settings.set(UPDATE_LAST_SUCCESS_KEY, now)
    // settings serializes JSON itself; storing the object avoids double encoding.
    s.settings.set(UPDATE_CACHE_KEY, r)
  }
  return r
}

function runUpdateCheckOnce(): Promise<UpdateCheckResult> {
  if (updateCheckInFlight) return updateCheckInFlight
  updateCheckInFlight = runUpdateCheck().finally(() => {
    updateCheckInFlight = null
  })
  return updateCheckInFlight
}

function broadcastUpdate(r: UpdateCheckResult): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('update:available', r)
  }
}

/**
 * Background check: successful checks cool down for 24h, failed attempts retry
 * after an hour. A newer version notifies once; failures stay silent because
 * api.github.com is unreliable in mainland China and should not interrupt startup.
 */
export async function checkUpdatesInBackground(): Promise<void> {
  const s = requireStore()
  const now = Date.now()
  const last = s.settings.get<number>(UPDATE_LAST_KEY) ?? 0
  const lastSuccess = s.settings.get<number>(UPDATE_LAST_SUCCESS_KEY) ?? 0
  if (!isUpdateCheckDue(now, last, lastSuccess)) return
  if (updateCheckInFlight) {
    await updateCheckInFlight
    return
  }
  const r = await runUpdateCheckOnce()
  if (!r.ok) return
  // Broadcast success even without an update so an outdated notice can clear itself.
  broadcastUpdate(r)
  if (!r.hasUpdate || !r.latest) return
  if (s.settings.get<string>(UPDATE_NOTIFIED_KEY) === r.latest) return
  s.settings.set(UPDATE_NOTIFIED_KEY, r.latest)

  if (Notification.isSupported()) {
    const n = new Notification({
      title: 'Meerkat 有新版本',
      body: `${r.latest} 可用，点此查看`,
      silent: false
    })
    n.on('click', () => {
      if (r.url) void shell.openExternal(r.url)
    })
    n.show()
  }
}

/** 手动采集与定时任务共用同一份依赖构造 */
export function dailyDeps(): DailyDeps {
  return {
    log, refreshWatches: runStoriesAfterCollect,
    compose: configuredComposeTarget(store), promptText: loadBuiltinPrompt(),
    onSourcesUpdated: () => broadcast('sources:updated')
  }
}

/** 对话的依赖：可用供应商的 key 集合 */
export function chatDeps(): ChatDeps {
  return configuredProviders(store)
}

function runResult(out: DailyOutcome | RecomposeOutcome) {
  return {
    ok: true as const,
    date: out.date,
    ...(out.kind === 'collect'
      ? { nKept: out.collect.nKept, nOk: out.collect.nOk, nSources: out.collect.nSources }
      : { nKept: out.reuse.items.length }),
    degraded: out.degraded,
    noChange: out.noChange,
    ...(out.notice ? { notice: out.notice } : {}),
    ...(out.retainedReason ? { retainedReason: out.retainedReason } : {}),
    keptExisting: !out.save.write,
    briefKind: out.briefKind,
    linkGood: out.linkCheck.good,
    linkTotal: out.linkCheck.total
  }
}

type RunNowResult = ReturnType<typeof runResult> | { ok: false; error: string }

/**
 * 手动采集的唯一实现：设置页 / 今日页的「立即采集」，以及首启引导的 CTA。
 *
 * 首启引导在拿到运行锁后准备主题与源，避免并发请求留下多余的主题。
 */
async function runNowForTopic(topicId: string, opts: { onStarted?: () => void } = {}): Promise<RunNowResult> {
  const handle = beginRun({ kind: 'collect', topicId })
  if (!handle) return { ok: false, error: '正在运行中，先取消或等它跑完' }
  const s = requireStore()
  try {
    opts.onStarted?.()
    const out = await runDaily(s, dailyDeps(), {
      topicId,
      signal: handle.controller.signal,
      onProgress: (p) => broadcastRunProgress({ topicId, ...p })
    })
    // 两个 key 都写：主题自己的用于排程，全局的用于诊断包/反馈材料
    s.settings.set(lastRunKey(topicId), Date.now())
    s.settings.set(lastRunKey(), Date.now())
    broadcast('brief:updated')
    return runResult(out)
  } catch (e) {
    if (e instanceof RunCancelledError) {
      log('info', '手动采集已取消')
      return { ok: false, error: '已取消' }
    }
    log('error', `手动采集失败：${e instanceof Error ? e.message : String(e)}`)
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  } finally {
    endRun(handle)
  }
}

export function initStore(dbPath: string): Store {
  store = createStore(dbPath)
  if (!migrateWebhook(store)) log('warn', 'Webhook 凭据暂未迁移，已暂停推送，请在设置中重试')
  seedSources(store)
  // 首次运行：把 35 个源挂到默认主题上（只做一次，用户删掉的不会复活）
  seedDefaultMembership(store)
  // Built-in topics are declared in resources/topic-presets.json; each seeds once.
  seedTopicPresetsFromResource(store)
  // 老库有使用痕迹就视为已完成首启引导；新库保持待引导
  grandfatherOnboarding(store)
  // 实体词表与倒排：首次启动回填历史条目，之后只有新条目增量索引
  bootstrapEntities(store)
  restoreEventBindings(store)
  return store
}

export function getStore(): Store | null {
  return store
}

export function closeStore(): void {
  store?.close()
  store = null
}

export function registerIpc(): void {
  ipcMain.handle('app:ping', () => ({ ok: true, version: app.getVersion(), ts: Date.now() }))

  /**
   * 简报正文只有 URL，界面要靠它反查条目 id 才能持久化已读/收藏。
   *
   * previous 一并给出：界面要拿它做「和昨天比」。放在同一个响应里而不是
   * 单开一个 handler，是为了避免两次 IPC 之间库里刚好写了新简报、两期对不上。
   */
  const buildBriefPayload = (b: ReturnType<Store['briefs']['latest']>, view: 'latest' | 'history'): unknown => {
    if (!b) return null
    const s = requireStore()
    const { urlToIds, trace } = briefCards(s, b)
    const collection = view === 'latest' ? latestCollection(s, b.topicId) : undefined
    // A fresh edition and its own collection share a start time. Rewrites only reuse local material.
    const separate = collection && (collection.startedAt > b.createdAt || trace?.reusedSources !== undefined)
    // 上一期＝同一主题里日期更早的最近一份；首期没有就是 null
    const prev = s.briefs.list(60, b.topicId).find((x) => x.date < b.date)
    return {
      date: b.date,
      topicId: b.topicId,
      createdAt: b.createdAt,
      revision: briefRevision(b),
      markdown: b.markdown,
      model: b.model,
      linkCheck: b.linkCheck,
      kind: briefKind(b, trace),
      urlToIds,
      trace,
      ...(separate ? { latestCollection: collection } : {}),
      previous: prev ? { date: prev.date, markdown: prev.markdown } : null
    }
  }

  const briefTopicSchema = z.union([z.undefined(), topicIdSchema])

  ipcMain.handle('brief:latest', (_e, raw: unknown) => {
    const parsed = briefTopicSchema.safeParse(raw)
    if (!parsed.success) return null
    return buildBriefPayload(requireStore().briefs.latest(parsed.data), 'latest')
  })

  ipcMain.handle('brief:get', (_e, raw: unknown) => {
    // 兼容两种入参：老调用只传日期，新调用带主题
    const legacy = z.string().max(20).safeParse(raw)
    if (legacy.success) return buildBriefPayload(requireStore().briefs.byDate(legacy.data), 'history')
    const parsed = z.object({ date: z.string().max(20), topicId: topicIdSchema.optional() }).safeParse(raw)
    if (!parsed.success) return null
    return buildBriefPayload(requireStore().briefs.byDate(parsed.data.date, parsed.data.topicId), 'history')
  })

  ipcMain.handle('review:week', () => weeklyReview(requireStore(), Date.now()))

  ipcMain.handle('brief:list', (_e, raw: unknown) => {
    const parsed = briefTopicSchema.safeParse(raw)
    if (!parsed.success) return []
    // 同一天可能因为"立即采集"重跑而有多期；列表只展示最新一期，避免日期重复
    const briefs = requireStore().briefs.list(60, parsed.data)
    const latestByDate = new Map<string, (typeof briefs)[number]>()
    for (const b of briefs) {
      const prev = latestByDate.get(b.date)
      if (!prev || b.createdAt > prev.createdAt) latestByDate.set(b.date, b)
    }
    return [...latestByDate.values()]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((b) => ({
        date: b.date,
        model: b.model,
        kind: briefKind(b),
        linkCheck: b.linkCheck ?? '',
        chars: b.markdown.length,
        summary: extractBriefSummary(b.markdown),
        createdAt: b.createdAt
      }))
  })

  ipcMain.handle('flags:get', (_e, raw: unknown) => {
    const ids = z.array(z.string().min(1)).max(500).safeParse(raw)
    if (!ids.success) return {}
    const s = requireStore()
    const out: Record<string, { isRead: boolean; isSaved: boolean; isHidden: boolean }> = {}
    for (const f of s.flags.getMany(ids.data)) {
      out[f.itemId] = { isRead: f.isRead, isSaved: f.isSaved, isHidden: f.isHidden }
    }
    return out
  })

  ipcMain.handle('flags:set', (_e, raw: unknown) => {
    const parsed = flagsSetSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    if (!s.items.get(parsed.data.itemId)) return { ok: false, error: '条目不存在' }
    s.flags.set(parsed.data.itemId, parsed.data.patch)
    return { ok: true }
  })

  ipcMain.handle('sources:list', () => requireStore().sources.list())

  ipcMain.handle('sources:exportPack', async (_e, raw: unknown) => {
    const parsed = z
      .object({ scope: z.enum(['all', 'topic']), topicId: z.string().min(1).max(40).optional() })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    if (parsed.data.scope === 'topic' && !parsed.data.topicId) return { ok: false, error: '缺少主题 id' }

    let pack
    try {
      pack = buildPack(
        requireStore(),
        parsed.data.scope === 'all'
          ? { kind: 'all' }
          : { kind: 'topic', topicId: parsed.data.topicId! }
      )
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }

    const json = `${JSON.stringify(pack, null, 2)}\n`
    if (Buffer.byteLength(json) > MAX_SOURCE_PACK_BYTES) {
      return { ok: false, error: '配置包超过 2 MB，请按主题分别导出' }
    }
    const scopeName = parsed.data.scope === 'all' ? 'all' : parsed.data.topicId!
    const day = new Date().toLocaleDateString('sv-SE')
    const picked = await dialog.showSaveDialog({
      title: '导出源配置',
      defaultPath: join(app.getPath('documents'), 'Meerkat', `meerkat-sources-${scopeName}-${day}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
    try {
      mkdirSync(dirname(picked.filePath), { recursive: true })
      writeFileSync(picked.filePath, json, 'utf8')
      log('info', `源配置已导出：${picked.filePath}`)
      return { ok: true, path: picked.filePath }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('sources:importPack', async () => {
    const picked = await dialog.showOpenDialog({
      title: '导入源配置',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (picked.canceled || picked.filePaths.length === 0) return { ok: false, canceled: true }
    const file = picked.filePaths[0]!
    try {
      if (statSync(file).size > MAX_SOURCE_PACK_BYTES) return { ok: false, error: '文件超过 2 MB' }
      const pack = parsePack(JSON.parse(readFileSync(file, 'utf8')))
      const plan = planImport(requireStore(), pack)
      return { ok: true, path: file, pack, plan }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('sources:applyPack', (_e, raw: unknown) => {
    try {
      const pack = parsePack(raw)
      const plan = applyImport(requireStore(), pack)
      log(
        'info',
        `源配置已导入：源 +${plan.counts.sources.create}/~${plan.counts.sources.update} · 主题 +${plan.counts.topics.create}/~${plan.counts.topics.update}`
      )
      return { ok: true, plan }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  /** 设置页「数据概览」：全局计数，只读；不是当前简报的局部统计 */
  ipcMain.handle('stats:overview', () => {
    const s = requireStore()
    const sources = s.sources.list()
    return {
      items: s.items.count(),
      briefs: s.briefs.count(),
      read: s.flags.byFlag('isRead', true).length,
      saved: s.flags.byFlag('isSaved', true).length,
      failingSources: sources.filter((x) => x.failStreak >= 3).length,
      totalSources: sources.length,
      schemaVersion: s.schemaVersion()
    }
  })

  ipcMain.handle('sources:toggle', (_e, raw: unknown) => {
    const parsed = toggleSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    const existing = s.sources.get(parsed.data.id)
    if (!existing) return { ok: false, error: '源不存在' }
    s.sources.upsert({ ...existing, enabled: parsed.data.enabled })
    return { ok: true }
  })

  ipcMain.handle('sources:test', async (_e, raw: unknown) => {
    const parsed = sourceIdSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    const source = s.sources.get(parsed.data)
    if (!source) return { ok: false, error: '源不存在' }

    const res = await probeSource({ store: s, fetchSource }, source, Date.now())

    return res.ok
      ? { ok: true, n: res.items.length, ms: res.ms }
      : { ok: false, error: res.error, ms: res.ms }
  })

  /**
   * 全量自检：35 个源并发 6 个跑，每完成一个推一次进度。
   * 用事件而不是让渲染层轮询，是因为自检本身可能 60 秒以上。
   */
  ipcMain.handle('sources:testAll', async (event) => {
    const s = requireStore()
    const sources = s.sources.list().filter((x) => x.enabled)
    const results: ProbeResult[] = []
    const now = Date.now()
    let cursor = 0

    const worker = async (): Promise<void> => {
      for (;;) {
        const i = cursor++
        if (i >= sources.length) return
        const source = sources[i]!
        const res = await probeSource({ store: s, fetchSource }, source, now)
        const probe: ProbeResult = res.ok
          ? { id: source.id, ok: true, n: res.items.length, ms: res.ms }
          : { id: source.id, ok: false, n: 0, ms: res.ms, error: res.error }
        results.push(probe)
        if (!event.sender.isDestroyed()) {
          event.sender.send('sources:progress', { ...probe, done: results.length, total: sources.length })
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(6, sources.length) }, worker))
    return { ok: true, summary: summarizeProbe(results), results }
  })

  ipcMain.handle('items:search', (_e, raw: unknown) => {
    const parsed = searchSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '搜索参数无效，请检查筛选条件和关键词（最多 200 个字符）。' }
    const { q, bucket, sourceId, days, sort } = parsed.data
    const store = requireStore()
    const sourceNameById = new Map(store.sources.list().map((x) => [x.id, x.name]))
    const sinceTs = days === undefined ? undefined : Date.now() - days * 86_400_000
    return store
      .items.search(q, {
        limit: 50,
        ...(bucket ? { bucket } : {}),
        ...(sourceId ? { sourceId } : {}),
        ...(sinceTs !== undefined ? { sinceTs } : {}),
        ...(sort ? { sort } : {})
      })
      .map((it) => ({
        id: it.id,
        title: it.title,
        url: it.url,
        bucket: it.bucket,
        summary: it.summary,
        score: it.score,
        ...(it.publishedAt !== undefined ? { publishedAt: it.publishedAt } : {}),
        sourceName: sourceNameById.get(it.sourceId) ?? it.sourceId
      }))
  })

  ipcMain.handle('sources:update', (_e, raw: unknown) => {
    const parsed = updateSourceSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    const result = validateSource(parsed.data, s.sources.list())
    if (!result.ok) return { ok: false, error: result.error }
    s.sources.upsert(result.source)
    return { ok: true }
  })

  ipcMain.handle('prompts:list', () => {
    const s = requireStore()
    return [
      { ...builtinPrompt(loadBuiltinPrompt()), builtin: true },
      ...s.prompts.list().map((p) => ({ ...p, builtin: false }))
    ]
  })

  ipcMain.handle('prompts:save', (_e, raw: unknown) => {
    const parsed = promptSaveSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    try {
      const result = saveTopicPrompt(requireStore(), parsed.data, loadBuiltinPrompt())
      return result.ok ? { ok: true, profile: { ...result.profile, builtin: false } } : result
    } catch (error) {
      log('error', `保存简报风格失败：${error instanceof Error ? error.message : String(error)}`)
      return { ok: false, error: '保存失败，请重试' }
    }
  })

  ipcMain.handle('prompts:remove', (_e, raw: unknown) => {
    const parsed = promptIdSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    requireStore().prompts.remove(parsed.data)
    return { ok: true }
  })

  ipcMain.handle('prompts:versions', (_e, raw: unknown) => {
    const parsed = promptIdSchema.safeParse(raw)
    if (!parsed.success) return []
    return requireStore().prompts.versions(parsed.data)
  })

  ipcMain.handle('prompts:restore', (_e, raw: unknown) => {
    const parsed = promptRestoreSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const profile = requireStore().prompts.restore(parsed.data.id, parsed.data.version)
    return profile ? { ok: true, profile: { ...profile, builtin: false } } : { ok: false, error: '版本不存在' }
  })

  const trials = new TrialRatings()
  ipcMain.handle('prompts:dryRun', async (event, raw: unknown) => {
    const parsed = promptDryRunSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return trials.run(requireStore(), event.sender, dailyDeps(), parsed.data)
  })

  ipcMain.handle('prompts:evaluate', (event, raw: unknown) => {
    const parsed = promptEvalSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return trials.save(requireStore(), event.sender, parsed.data)
  })

  ipcMain.handle('prompts:evaluations', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(40).safeParse(raw)
    if (!parsed.success) return []
    return requireStore().prompts.evaluations(parsed.data, 10)
  })

  ipcMain.handle('schedule:get', (_e, raw: unknown) => {
    const parsed = briefTopicSchema.safeParse(raw)
    if (!parsed.success) return { enabled: false, hour: 8, minute: 30, lastRunAt: null }
    const s = requireStore()
    if (!parsed.data) return { enabled: false, hour: 8, minute: 30, lastRunAt: null }
    return {
      ...readSchedule(s, parsed.data),
      lastRunAt: s.settings.get<number>(lastRunKey(parsed.data)) ?? null
    }
  })

  ipcMain.handle('schedule:set', (_e, raw: unknown) => {
    const parsed = scheduleSetSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const { topicId, ...cfg } = parsed.data
    if (!isValidSchedule(cfg)) return { ok: false, error: '时间超出范围' }
    if (!requireStore().topics.get(topicId)) return { ok: false, error: '主题不存在' }
    writeSchedule(requireStore(), topicId, cfg)
    return { ok: true }
  })

  // ── 主题 ──────────────────────────────────────────────
  ipcMain.handle('domains:list', () => {
    const s = requireStore()
    return s.domains.list().map((d) => ({
      ...d,
      topicCount: s.topics.list().filter((t) => t.domainId === d.id).length
    }))
  })

  ipcMain.handle('domains:create', (_e, raw: unknown) => {
    const parsed = domainCreateSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    const id = parsed.data.id ?? `d-${Date.now().toString(36)}`
    if (s.domains.get(id)) return { ok: false, error: '领域已存在' }
    if (s.domains.list().some((d) => d.name === parsed.data.name.trim())) {
      return { ok: false, error: '领域名重复' }
    }
    s.domains.upsert({ id, name: parsed.data.name.trim(), createdAt: Date.now() })
    return { ok: true, id }
  })

  ipcMain.handle('domains:rename', (_e, raw: unknown) => {
    const parsed = domainRenameSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    const d = s.domains.get(parsed.data.id)
    if (!d) return { ok: false, error: '领域不存在' }
    s.domains.upsert({ ...d, name: parsed.data.name.trim() })
    return { ok: true }
  })

  ipcMain.handle('domains:remove', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(40).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    if (!s.domains.get(parsed.data)) return { ok: false, error: '领域不存在' }
    if (s.topics.list().some((t) => t.domainId === parsed.data)) {
      return { ok: false, error: '领域下还有主题，先移走或删掉它们' }
    }
    if (s.domains.list().length <= 1) return { ok: false, error: '至少要保留一个领域' }
    s.domains.remove(parsed.data)
    return { ok: true }
  })

  const replay = replaySessions(requireStore)
  ipcMain.handle('selectionReplay:open', (event, raw) => replay.open(event.sender, raw))
  ipcMain.handle('selectionReplay:materials', (event, raw) => replay.materials(event.sender, raw))
  ipcMain.handle('selectionReplay:history', (event, raw) => replay.history(event.sender, raw))
  ipcMain.handle('selectionReplay:close', (event, raw) => replay.close(event.sender, raw))

  ipcMain.handle('topics:list', () => {
    const s = requireStore()
    return s.topics.list().map((t) => {
      const stats = topicStats(s, t.id)
      return {
        ...t,
        sourceCount: s.topics.sourceIds(t.id).length,
        hasBrief: stats.date !== undefined,
        todayCount: stats.todayCount,
        unreadCount: stats.unreadCount
      }
    })
  })

  ipcMain.handle('topics:create', (_e, raw: unknown) => {
    const parsed = topicCreateSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    if (s.topics.get(parsed.data.id)) return { ok: false, error: '主题已存在' }
    const error = topicNameError(parsed.data, s.topics.list())
    if (error) return { ok: false, error }
    const domainId = parsed.data.domainId ?? 'ai'
    if (!s.domains.get(domainId)) return { ok: false, error: '领域不存在' }
    const now = Date.now()
    s.topics.upsert({
      id: parsed.data.id,
      name: parsed.data.name,
      domainId,
      ...DEFAULT_SCHEDULE,
      ...(parsed.data.editorialFocus?.trim()
        ? { editorialFocus: parsed.data.editorialFocus.trim() }
        : {}),
      createdAt: now,
      updatedAt: now
    })
    // 新主题默认只带推荐源：全选会让每个主题内容雷同。
    // 显式传入 sourceIds 时以传入为准（脚本/引导页可以要全部）。
    const ids =
      parsed.data.sourceIds ??
      recommendSourcesForNewTopic(s, parsed.data.name, domainId, { limit: NEW_TOPIC_SOURCE_LIMIT }).map((r) => r.id)
    s.topics.setSources(parsed.data.id, ids)
    return { ok: true, id: parsed.data.id, sourceCount: ids.length }
  })

  ipcMain.handle('topics:update', (_e, raw: unknown) => {
    const parsed = topicUpdateSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    const topic = s.topics.get(parsed.data.id)
    if (!topic) return { ok: false, error: '主题不存在' }
    const next = {
      ...topic,
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
      ...(parsed.data.editorialFocus !== undefined
        ? {
            editorialFocus: parsed.data.editorialFocus.trim()
              ? parsed.data.editorialFocus.trim()
              : undefined
          }
        : {}),
      updatedAt: Date.now()
    }
    if (next.name !== topic.name) {
      const error = topicNameError(next, s.topics.list())
      if (error) return { ok: false, error }
    }
    if (parsed.data.promptProfileId === null) delete next.promptProfileId
    else if (parsed.data.promptProfileId !== undefined) {
      if (!s.prompts.get(parsed.data.promptProfileId)) return { ok: false, error: '提示词不存在' }
      next.promptProfileId = parsed.data.promptProfileId
    }
    if (parsed.data.selectionPolicy !== undefined) {
      next.selectionPolicy = resolveSelectionPolicy(parsed.data.selectionPolicy)
    }
    s.topics.upsert(next)
    return { ok: true }
  })

  ipcMain.handle('topics:removalImpact', (_e, raw: unknown) => {
    const parsed = topicIdSchema.safeParse(raw)
    const { topics } = requireStore()
    return parsed.success && topics.get(parsed.data) ? topics.removalImpact(parsed.data) : null
  })

  ipcMain.handle('topics:remove', (_e, raw: unknown) => {
    const parsed = topicIdSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    if (s.topics.list().length <= 1) return { ok: false, error: '至少要保留一个主题' }
    if (!s.topics.get(parsed.data)) return { ok: false, error: '主题不存在' }
    const run = currentRun()
    if (run && (!run.topicId || run.topicId === parsed.data)) {
      return { ok: false, error: '请在采集或成稿完成后再删除主题' }
    }
    s.topics.remove(parsed.data)
    broadcast('stories:updated')
    return { ok: true }
  })

  ipcMain.handle('topics:setSources', (_e, raw: unknown) => {
    const parsed = z
      .object({ topicId: topicIdSchema, sourceIds: z.array(sourceIdSchema).max(MAX_TOPIC_SOURCES) })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    if (!s.topics.get(parsed.data.topicId)) return { ok: false, error: '主题不存在' }
    s.topics.setSources(parsed.data.topicId, parsed.data.sourceIds)
    return { ok: true }
  })

  ipcMain.handle('topics:replaceSource', (_e, raw: unknown) => {
    const parsed = z.object({ topicId: topicIdSchema, fromId: sourceIdSchema, toId: sourceIdSchema }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return replaceTopicSource(requireStore(), parsed.data)
  })

  ipcMain.handle('topics:sourceIds', (_e, raw: unknown) => {
    const parsed = topicIdSchema.safeParse(raw)
    if (!parsed.success) return []
    return requireStore().topics.sourceIds(parsed.data)
  })

  /** 手动"立即采集"：走与定时任务完全相同的实现 */
  const resolveTopic = (raw: string | undefined): string | undefined => {
    const s = requireStore()
    return raw ?? s.topics.list()[0]?.id
  }

  ipcMain.handle('run:now', async (_e, raw: unknown) => {
    const parsed = briefTopicSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const topicId = resolveTopic(parsed.data)
    if (!topicId) return { ok: false, error: '还没有主题' }
    return runNowForTopic(topicId)
  })

  // ── 首启引导 ──────────────────────────────────────────
  ipcMain.handle('onboarding:get', () => {
    const s = requireStore()
    return { ...onboardingStatus(s), sourcePreviews: onboardingSourcePreviews(s) }
  })

  ipcMain.handle('onboarding:complete', (_e, raw: unknown) => {
    const parsed = onboardingCompleteSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    markOnboardingComplete(requireStore(), parsed.data)
    log('info', '首启引导跳过')
    return { ok: true }
  })

  /** 生成成功后才放行排程，取消和失败都保留引导。 */
  ipcMain.handle('onboarding:start', async (_e, raw: unknown) => {
    const parsed = onboardingStartSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    const { topicId } = parsed.data
    const result = await runNowForTopic(topicId, {
      onStarted: () => prepareOnboarding(s, topicId)
    })
    if (result.ok) markOnboardingComplete(s, { topicId })
    return result
  })

  /** 不下网络：用库里最近 48 小时的素材重新成稿 */
  ipcMain.handle('run:compose', async (_e, raw: unknown) => {
    const parsed = briefTopicSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const topicId = resolveTopic(parsed.data)
    if (!topicId) return { ok: false, error: '还没有主题' }
    const handle = beginRun({ kind: 'compose', topicId })
    if (!handle) return { ok: false, error: '正在运行中，先取消或等它跑完' }
    try {
      const out = await recomposeDaily(requireStore(), dailyDeps(), {
        topicId,
        signal: handle.controller.signal
      })
      broadcast('brief:updated')
      return runResult(out)
    } catch (e) {
      if (e instanceof RunCancelledError) return { ok: false, error: '已取消' }
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    } finally {
      endRun(handle)
    }
  })

  ipcMain.handle('run:cancel', () => ({ ok: true, cancelled: cancelRun() }))

  ipcMain.handle('run:status', () => {
    const meta = currentRun()
    return meta ? { running: true, ...meta } : { running: false }
  })

  // ── 对话 ──────────────────────────────────────────────
  ipcMain.handle('chat:models', () => chatModels(chatDeps()))

  ipcMain.handle('chat:ensure', (_e, raw: unknown) => {
    const parsed = chatEnsureSchema.safeParse(raw)
    if (!parsed.success) return null
    const deps = chatDeps()
    const thread = ensureThread(requireStore(), {
      ...parsed.data,
      model: parsed.data.model ?? defaultChatModel(deps)
    })
    if (!thread) return null
    const s = requireStore()
    return {
      ...thread,
      contextTokens: previewContextTokens(s, thread.id, false),
      briefStale: threadBriefStale(s, thread)
    }
  })

  ipcMain.handle('chat:ensureItem', (_e, raw: unknown) => {
    const parsed = chatEnsureItemSchema.safeParse(raw)
    if (!parsed.success) return null
    const deps = chatDeps()
    const thread = ensureItemThread(requireStore(), {
      ...parsed.data,
      model: parsed.data.model ?? defaultChatModel(deps)
    })
    if (!thread) return null
    return { ...thread, contextTokens: 0, briefStale: false }
  })

  ipcMain.handle('chat:ensureEvent', (_e, raw: unknown) => {
    const parsed = chatEnsureEventSchema.safeParse(raw)
    if (!parsed.success) return null
    const deps = chatDeps()
    const thread = ensureEventThread(requireStore(), {
      ...parsed.data,
      model: parsed.data.model ?? defaultChatModel(deps)
    })
    if (!thread) return null
    return { ...thread, contextTokens: 0, briefStale: false }
  })

  ipcMain.handle('stories:productPreview', (_e, raw: unknown) => {
    const input = productTarget.safeParse(raw)
    if (!input.success) return { error: '请检查产品和主题', sourceName: '', sourceUrl: '', token: '' }
    return previewProduct(requireStore(), input.data)
  })
  ipcMain.handle('stories:startProduct', (_e, raw: unknown) => {
    const input = startProductSchema.safeParse(raw)
    if (!input.success) return { ok: false, error: '请重新选择产品和主题' }
    const result = startProduct(requireStore(), input.data)
    if (result.ok) broadcast('sources:updated')
    return storyResult(result)
  })
  const reviewKey = z.object({ id: z.string().min(1).max(80), token: z.string().length(64) })
  const evidenceQuery = z.union([
    productPageSchema.extend({ query: z.string().max(120) }).strict(),
    productPageSchema.extend({ query: z.string().min(1).max(160), exactTag: z.literal(true) }).strict()
  ])
  const checkWeek = z.strictObject({ id: z.string().min(1).max(80), day: z.iso.date(), zone: z.string().min(1).max(80) })
  ipcMain.handle('stories:checkHistory', (_event, raw: unknown) => {
    const input = checkWeek.safeParse(raw)
    return input.success ? checkHistory(requireStore(), input.data) : null
  })
  const evidenceItems = reviewKey.pick({ id: true }).extend({
    items: z.array(z.strictObject({
      releaseId: z.string().regex(/^\d{1,20}$/), stamp: z.string().regex(/^[a-f0-9]{64}$/),
      anchor: z.number().int().nonnegative()
    })).min(1).max(2)
  }).strict()
  ipcMain.handle('stories:searchEvidence', (_event, raw: unknown) => {
    const input = evidenceQuery.safeParse(raw)
    return input.success ? searchEvidence(requireStore(), input.data) : null
  })
  ipcMain.handle('stories:previewEvidence', (_event, raw: unknown) => {
    const input = evidenceItems.safeParse(raw)
    return input.success ? previewEvidence(requireStore(), input.data) : { ok: false, error: '请重新选择公开依据。' }
  })
  const reviewCommand = z.union([
    reviewKey.extend({
      preference: z.object({
        version: z.string().trim().max(40), environment: z.string().trim().max(120),
        condition: z.enum(['versions', 'mcp-skills', 'mcp-events', 'custom']), requirement: z.string().trim().max(300)
      }).strict()
    }).strict(),
    reviewKey.extend({
      disposition: z.enum(['retest', 'wait', 'dismiss']), note: z.string().trim().max(500),
      releaseId: z.string().regex(/^\d{1,20}$/).optional()
    }).strict()
  ])
  ipcMain.handle('stories:recheck', (_e, raw: unknown) => {
    const input = reviewKey.pick({ id: true }).safeParse(raw)
    return input.success ? productRecheck(requireStore(), input.data.id) : null
  })
  ipcMain.handle('stories:reviewProduct', (_e, raw: unknown) => {
    const input = reviewCommand.safeParse(raw)
    if (!input.success) return { ok: false, error: '请检查版本、条件和判断的格式' }
    return storyResult(reviewProduct(requireStore(), input.data))
  })
  ipcMain.handle('stories:productHistory', (_e, raw: unknown) => {
    const input = productPageSchema.safeParse(raw)
    if (!input.success) return { entries: [], hasMore: false }
    return productHistory(requireStore(), input.data.id, input.data.offset)
  })
  ipcMain.handle('stories:coverage', (_e, raw: unknown) => {
    const parsed = coverageSchema.safeParse(raw)
    if (!parsed.success) return null
    const store = requireStore()
    if ('itemId' in parsed.data) return watchTopics(store, parsed.data)
    const { key, entityId, topicId } = parsed.data
    const event = findEvent(store, key, entityId)
    const first = event?.items[0]
    return first ? watchTopics(store, { event, itemId: first.id, topicId }) : null
  })

  ipcMain.handle('stories:start', (_e, raw: unknown) => {
    const parsed = startWatchSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '请检查跟踪方式和条件' }
    return storyResult(startWatch(requireStore(), parsed.data))
  })

  ipcMain.handle('stories:configure', (_e, raw: unknown) => {
    const parsed = z.object({ id: z.string().min(1).max(80), watch: watchSchema }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '请检查跟踪方式和条件' }
    return storyResult(configureWatch(requireStore(), parsed.data.id, parsed.data.watch))
  })

  ipcMain.handle('stories:needsReview', () => {
    const s = requireStore()
    const list = storiesToReview(s)
    // 弹过就记一笔，冷却期内不再重复问
    for (const story of list) markStoryPrompted(s, story.id)
    return list
  })

  ipcMain.handle('stories:timeline', (_e, raw: unknown) => {
    const parsed = storyIdSchema.safeParse(raw)
    return parsed.success ? requireStore().stories.timeline(parsed.data.id) ?? null : null
  })

  ipcMain.handle('stories:setStatus', (_e, raw: unknown) => {
    const parsed = z.object({ id: z.string().min(1).max(80), status: storyStatusSchema }).safeParse(raw)
    if (!parsed.success) return null
    const story = setStoryStatus(requireStore(), parsed.data.id, parsed.data.status)
    if (story) broadcast('stories:updated')
    return story ?? null
  })

  ipcMain.handle('stories:list', () => listStoryProgress(requireStore()))

  ipcMain.handle('stories:pendingPage', (_e, raw: unknown) => {
    const parsed = storyIdSchema.extend({ offset: z.number().int().nonnegative() }).safeParse(raw)
    return parsed.success ? pendingProgressPage(requireStore(), parsed.data.id, parsed.data.offset) : []
  })

  ipcMain.handle('stories:markRead', (_e, raw: unknown) => {
    const parsed = storyUpdateIdSchema.safeParse(raw)
    if (!parsed.success || !requireStore().stories.markUpdateRead(parsed.data)) return false
    broadcast('stories:updated')
    return true
  })

  ipcMain.handle('stories:history', (_e, raw: unknown) => {
    const parsed = storyIdSchema.safeParse(raw)
    return parsed.success ? requireStore().stories.earlierUpdates(parsed.data.id) : []
  })

  ipcMain.handle('chat:messages', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(60).safeParse(raw)
    if (!parsed.success) return []
    return requireStore().chat.messages(parsed.data)
  })

  ipcMain.handle('chat:send', async (_e, raw: unknown) => {
    const parsed = chatSendSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const res = await sendChatMessage(requireStore(), chatDeps(), parsed.data)
    if (hasAgentMention(parsed.data.text)) broadcast('stories:updated')
    // 让所有窗口刷新（面板可能开在另一个窗口上，P0 只有主窗口，但不能假设）
    broadcast('brief:updated')
    return res
  })

  ipcMain.handle('chat:cancel', () => ({ cancelled: chatLatch.cancel() }))

  /** 丢弃当前会话（简报更新后重新开始用） */
  ipcMain.handle('chat:reset', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(60).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    requireStore().chat.remove(parsed.data)
    return { ok: true }
  })

  /** 供应商目录 + 当前覆盖的模型 id：设置页用它渲染"模型 id"输入框 */
  ipcMain.handle('chat:providers', () => {
    const { keys, overrides } = configuredProviders(requireStore())
    return PROVIDERS.map((p) => ({
      id: p.id,
      label: p.label,
      protocol: p.protocol,
      defaultModel: p.models[0]!.id,
      override: overrides[p.id] ?? '',
      hasKey: Boolean(keys[p.id])
    }))
  })

  ipcMain.handle('chat:setModel', (_e, raw: unknown) => {
    const parsed = z
      .object({ provider: providerIdSchema, model: z.string().max(80) })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    if (!providerMeta(parsed.data.provider)) return { ok: false, error: '未知供应商' }
    // 空串表示"恢复默认"：readModelOverrides 会忽略空值
    requireStore().settings.set(modelOverrideKey(parsed.data.provider), parsed.data.model.trim())
    return { ok: true }
  })

  ipcMain.handle('sources:add', (_e, raw: unknown) => {
    const parsed = newSourceSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return addSource(requireStore(), parsed.data)
  })

  ipcMain.handle('sources:recentTitles', (_e, raw: unknown) => {
    const parsed = sourceIdSchema.safeParse(raw)
    return parsed.success ? requireStore().items.recentTitles(parsed.data, 3) : []
  })

  ipcMain.handle('sources:removalImpact', (_e, raw: unknown) => {
    const parsed = sourceIdSchema.safeParse(raw)
    const { sources } = requireStore()
    return parsed.success && sources.get(parsed.data) ? sources.removalImpact(parsed.data) : null
  })

  ipcMain.handle('sources:remove', (_e, raw: unknown) => {
    const parsed = sourceIdSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const s = requireStore()
    if (!s.sources.get(parsed.data)) return { ok: false, error: '源不存在' }
    if (currentRun()) return { ok: false, error: '请在采集或成稿完成后再移除源' }
    const { action } = s.sources.remove(parsed.data)
    // 已打开的历史稿保留正文，但需重新解析仍可操作的条目。
    if (action === 'delete') broadcast('brief:updated')
    return { ok: true, action }
  })

  ipcMain.handle('sources:recommend', (_e, raw: unknown) => {
    const parsed = z
      .object({ topicId: z.string().min(1).max(40), limit: z.number().int().min(1).max(10).optional() })
      .safeParse(raw)
    if (!parsed.success) return []
    return recommendSources(requireStore(), parsed.data.topicId, {
      ...(parsed.data.limit !== undefined ? { limit: parsed.data.limit } : {})
    })
  })

  ipcMain.handle('update:current', () => app.getVersion())

  ipcMain.handle('update:latest', () => {
    const cached = requireStore().settings.get<UpdateCheckResult>(UPDATE_CACHE_KEY)
    return cached ? recheckUpdateForVersion(cached, app.getVersion()) : null
  })

  ipcMain.handle('update:check', async () => {
    const r = await runUpdateCheckOnce()
    // A successful manual check also refreshes the sidebar notice, including
    // clearing it when the installed version is already current.
    if (r.ok) broadcastUpdate(r)
    return r
  })

  ipcMain.handle('update:open', async (_e, raw: unknown) => {
    const parsed = z.string().url().max(500).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    // 只允许打开本仓库的 Release 链接，避免被渲染层当成任意外链通道
    if (!parsed.data.startsWith('https://github.com/husleng24/meerkat/releases/')) {
      return { ok: false, error: '不支持的地址' }
    }
    await shell.openExternal(parsed.data)
    return { ok: true }
  })

  ipcMain.handle('prefs:get', () => ({ autoLaunch: autoLaunchState(requireStore()) }))

  ipcMain.handle('prefs:setAutoLaunch', (_e, raw: unknown) => {
    const v = z.boolean().safeParse(raw)
    if (!v.success) return { ok: false, error: '参数非法' }
    const st = setAutoLaunch(requireStore(), v.data)
    return { ok: true, autoLaunch: st }
  })

  ipcMain.handle('feedback:compose', (_e, raw: unknown) => {
    const parsed = feedbackSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return composeFeedback(requireStore(), parsed.data)
  })

  ipcMain.handle('feedback:save', (_e, raw: unknown) => {
    const parsed = feedbackTextSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return saveFeedback(parsed.data.title, parsed.data.body)
  })

  ipcMain.handle('feedback:copy', (_e, raw: unknown) => {
    const parsed = z.string().max(20_000).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return copyFeedback(parsed.data)
  })

  ipcMain.handle('key:all', () => allKeyStatuses())

  ipcMain.handle('key:status', (_e, raw: unknown) => {
    const parsed = providerIdSchema.safeParse(raw)
    if (!parsed.success) return keyStatus()
    return keyStatus(parsed.data)
  })

  ipcMain.handle('key:set', (_e, raw: unknown) => {
    const parsed = z
      .object({ provider: providerIdSchema, value: z.string().min(1).max(300) })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return setApiKey(parsed.data.provider, parsed.data.value)
  })

  ipcMain.handle('key:clear', (_e, raw: unknown) => {
    const parsed = providerIdSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return clearApiKey(parsed.data)
  })

  ipcMain.handle('key:importDsh', () => importFromDsh())

  ipcMain.handle('diag:export', () => exportDiagnostic(requireStore()))

  ipcMain.handle('export:richtext', async (_e, raw: unknown) => {
    const parsed = z
      .object({ html: z.string().min(1).max(2_000_000), text: z.string().max(2_000_000) })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    await copyBriefRichText(parsed.data.html, parsed.data.text)
    return { ok: true }
  })

  /**
   * 导出某一期简报（md/html/pdf）。
   *
   * 入参必须带 topicId + date：文件名与归属都由这两个字段决定。
   * 只传日期会让两个主题在同一天悄悄覆盖彼此的文件——这正是要修的那类 bug。
   */
  ipcMain.handle('brief:export', async (_e, raw: unknown) => {
    const parsed = exportRequestSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    try {
      return { ok: true, path: await exportBrief(requireStore(), parsed.data) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  // ── 视频解读：指定博主 + 最近 12 条 + 手动选一期 ──────────────
  const videoCatalog = new VideoCatalog()
  const videoCreatorSchema = z.object({ input: z.string().min(1).max(300) })
  const videoGenerateSchema = z.object({
    creatorId: z.string().min(1).max(100),
    videoId: z.string().min(5).max(30)
  })

  ipcMain.handle('videos:creators', () => requireStore().videos.listCreators())

  ipcMain.handle('videos:addCreator', async (_e, raw: unknown) => {
    const parsed = videoCreatorSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '请输入博主地址' }
    try {
      const { creator, videos } = await fetchCreator(parsed.data.input)
      const now = Date.now()
      const existing = requireStore().videos.getCreator(creator.channelId)
      const record = {
        id: creator.channelId,
        channelId: creator.channelId,
        name: creator.name,
        ...(creator.handle ? { handle: creator.handle } : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      }
      requireStore().videos.upsertCreator(record)
      return await videoCatalog.list(requireStore().videos, record, videos)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('videos:removeCreator', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(100).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    requireStore().videos.removeCreator(parsed.data)
    videoCatalog.forget(parsed.data)
    return { ok: true }
  })

  ipcMain.handle('videos:list', async (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(100).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const creator = requireStore().videos.getCreator(parsed.data)
    if (!creator) return { ok: false, error: '博主不存在' }
    try {
      return await videoCatalog.list(requireStore().videos, creator)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('videos:export', (_e, raw: unknown) => {
    const parsed = z.string().min(5).max(30).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const report = requireStore().videos.getReport(parsed.data)
    if (!report) return { ok: false, error: '还没有生成这期解读' }
    try {
      const dir = join(app.getPath('documents'), 'Meerkat', '视频解读')
      mkdirSync(dir, { recursive: true })
      const safeTitle = report.title.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
      const file = join(dir, `${safeTitle || 'video'}-${report.videoId}.md`)
      writeFileSync(file, `${report.summaryMd}\n\n---\n\n${report.transcriptMd}\n`, 'utf8')
      shell.showItemInFolder(file)
      return { ok: true, path: file }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('videos:generate', async (_e, raw: unknown) => {
    const parsed = videoGenerateSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const store = requireStore()
    const selection = videoCatalog.select(store.videos, parsed.data)
    if (!selection.ok) return selection
    const { creator, video, cached } = selection
    if (cached) return { ok: true, report: cached }

    const target = configuredComposeTarget(store)
    if (!target) return { ok: false, error: '还没有配置模型。先到设置 → 模型与密钥配置 DeepSeek 或 OpenAI。' }
    const provider = createProviderInstance(target.provider, target.key)
    if (!provider) return { ok: false, error: '模型供应商不可用' }

    try {
      const transcript = await fetchVideoTranscript(video.videoId)
      const meta = {
        ...video,
        creatorName: creator.name,
        durationSec: transcript.durationSec,
        ...(transcript.language ? { language: transcript.language } : {})
      }
      const { summary } = await summarizeVideo(provider, target.model, meta, transcript.paragraphs)
      const transcriptMd = transcriptToMarkdown({
        title: meta.title,
        creatorName: creator.name,
        videoId: meta.videoId,
        ...(meta.publishedAt !== undefined ? { publishedAt: meta.publishedAt } : {}),
        language: transcript.language,
        paragraphs: transcript.paragraphs
      })
      const summaryMd = renderVideoSummary(summary, meta)
      const now = Date.now()
      const report = {
        id: `video-${video.videoId}`,
        creatorId: creator.id,
        videoId: video.videoId,
        title: meta.title,
        url: meta.url,
        ...(meta.publishedAt !== undefined ? { publishedAt: meta.publishedAt } : {}),
        durationSec: transcript.durationSec,
        ...(transcript.language ? { language: transcript.language } : {}),
        transcriptMd,
        summaryMd,
        model: target.model,
        createdAt: now,
        updatedAt: now
      }
      store.videos.saveReport(report)
      return { ok: true, report }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('videos:removeReport', (_e, raw: unknown) => {
    const parsed = z.string().min(5).max(30).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    requireStore().videos.removeReport(parsed.data)
    return { ok: true }
  })

  // ── 决策笔记：把「看过」变成「判断过」 ──────────────────────
  const decisionSaveSchema = z.object({
    itemId: z.string().min(1).max(200),
    note: z.string().trim().min(1).max(2000),
    verifyAt: z.number().optional()
  })

  ipcMain.handle('decisions:get', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(200).safeParse(raw)
    if (!parsed.success) return null
    return requireStore().decisions.get(parsed.data) ?? null
  })

  ipcMain.handle('decisions:list', (_e, raw: unknown) => {
    const parsed = z.array(z.string().min(1).max(200)).max(500).safeParse(raw)
    if (!parsed.success) return []
    return requireStore().decisions.listByIds(parsed.data)
  })

  ipcMain.handle('decisions:recent', (_e, raw: unknown) => {
    const parsed = z.object({ days: z.number().int().min(1).max(30).optional() }).safeParse(raw ?? {})
    if (!parsed.success) return []
    const days = parsed.data.days ?? 7
    const now = Date.now()
    return requireStore().decisions.review(now - days * 86_400_000, now + 1, 200)
  })

  ipcMain.handle('decisions:save', (_e, raw: unknown) => {
    const parsed = decisionSaveSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const store = requireStore()
    if (!store.items.get(parsed.data.itemId)) return { ok: false, error: '条目不存在' }
    const existing = store.decisions.get(parsed.data.itemId)
    const now = Date.now()
    const decision = {
      itemId: parsed.data.itemId,
      note: parsed.data.note,
      ...(parsed.data.verifyAt !== undefined ? { verifyAt: parsed.data.verifyAt } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    store.decisions.upsert(decision)
    broadcast('stories:updated')
    return { ok: true, decision }
  })

  ipcMain.handle('decisions:remove', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(200).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    requireStore().decisions.remove(parsed.data)
    broadcast('stories:updated')
    return { ok: true }
  })

  // ── 推送：每日简报 -> 飞书/Slack/Discord webhook ────────────
  const pushConfigSchema = z.object({
    enabled: z.boolean(),
    webhookUrl: z.string().max(2000).optional(),
    platform: z.enum(['feishu', 'slack', 'discord', 'generic'])
  }).strict()

  let pushTest = 0
  ipcMain.handle('push:get', () => readPushState(requireStore()))

  ipcMain.handle('push:set', (_e, raw: unknown) => {
    const parsed = pushConfigSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const result = savePushConfig(requireStore(), parsed.data)
    if (result.ok) pushTest++
    return result
  })

  ipcMain.handle('push:test', async () => {
    const attempt = ++pushTest
    const store = requireStore()
    const config = readPushConfig(store)
    if (!config.webhookUrl) return { ok: false, error: 'Webhook 地址缺失或不可解密，请检查设置' }
    const text = `Meerkat 推送测试 · ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n此消息仅用于测试连接。`
    const result = await sendPush(config, text)
    if (getStore() === store && attempt === pushTest) {
      store.transaction(() => {
        store.settings.set('push.testAt', Date.now())
        store.settings.set('push.testError', result.ok ? '' : (result.error ?? '推送失败'))
      })
    }
    return result
  })

  ipcMain.handle('push:detect', (_e, raw: unknown) => {
    const parsed = z.string().max(2000).safeParse(raw)
    if (!parsed.success) return { platform: 'generic' as PushPlatform }
    return { platform: detectPlatform(parsed.data) }
  })

  // 供内部/测试：生成一条预览文本，不发送
  ipcMain.handle('push:preview', (_e, raw: unknown) => {
    const parsed = z.object({ topicName: z.string(), date: z.string(), markdown: z.string(), noChange: z.boolean() }).safeParse(raw)
    if (!parsed.success) return ''
    return buildPushText(parsed.data.topicName, parsed.data.date, parsed.data.markdown, parsed.data)
  })

  // ── 邮件摘要：SMTP 配置与测试发送 ───────────────────────────
  const emailConfigSchema = z.object({
    enabled: z.boolean(),
    host: z.string().max(255),
    port: z.number().int(),
    secure: z.boolean(),
    user: z.string().max(255),
    from: z.string().max(255),
    to: z.string().max(255)
  })

  ipcMain.handle('deliveries:list', () => requireStore().deliveries.list())
  ipcMain.handle('deliveries:retry', async (_event, input: unknown) => {
    const request = z.object({
      id: z.string().regex(/^[a-f0-9]{64}\.(push|email)$/),
      attempt: z.number().int().nonnegative(), confirmDuplicate: z.boolean()
    }).safeParse(input)
    if (!request.success) return { ok: false, error: '补发参数无效' }
    return dispatchDelivery(requireStore(), request.data.id, request.data)
  })

  let emailTest = 0
  ipcMain.handle('email:get', () => readEmailState(requireStore()))

  ipcMain.handle('email:set', (_e, raw: unknown) => {
    const parsed = emailConfigSchema.extend({ password: z.string().max(500).optional() }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const { password, ...config } = parsed.data
    const store = requireStore()
    const prior = readEmailState(store)
    if (prior.hasPassword && !password?.trim() && config.user.trim() &&
        (config.host.trim() !== prior.host || config.user.trim() !== prior.user)) {
      return { ok: false, error: '更换 SMTP 主机或用户名时，请重新输入密码。' }
    }
    const check = validateEmailConfig(config, Boolean(password?.trim()) || prior.hasPassword)
    if (!check.ok) return check
    const saved = saveEmailConfig(store, config, password)
    if (saved.ok) emailTest++
    return saved
  })

  ipcMain.handle('email:test', async () => {
    const attempt = ++emailTest
    const store = requireStore()
    const config = readEmailConfig(store)
    const text = `Meerkat 邮件测试 · ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n此消息仅用于测试连接。`
    const result = await sendEmail(config, getSmtpPassword(store), {
      subject: 'Meerkat 邮件测试',
      text
    })
    if (getStore() !== store || attempt !== emailTest) return { ok: false, error: '邮件配置或测试已更新，请核对最新结果。' }
    store.transaction(() => {
      store.settings.set('email.testAt', Date.now())
      store.settings.set('email.testError', result.ok ? '' : (result.error ?? '邮件发送失败'))
    })
    return result
  })

  // ── 手机阅读：局域网一次性分享 ──────────────────────────────
  ipcMain.handle('share:start', async (_e, raw: unknown) => {
    const parsed = z.object({ title: z.string().max(500), html: z.string().min(1).max(5_000_000) }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return startShare(parsed.data)
  })

  ipcMain.handle('share:stop', () => {
    stopShare()
    return { ok: true }
  })

  // ── 实体记忆：公司/人物与内容的倒排 ──────────────────────────
  const clustersFor = (entityId: string) => entityEvents(requireStore(), entityId)

  ipcMain.handle('entities:list', () => {
    const store = requireStore()
    const counts = new Map(store.entities.counts().map((c) => [c.entityId, c]))
    return store.entities
      .list()
      .map((e) => ({
        ...e,
        count: counts.get(e.id)?.count ?? 0,
        latestAt: counts.get(e.id)?.latestAt ?? 0
      }))
      .sort((a, b) => b.count - a.count || b.latestAt - a.latestAt || a.name.localeCompare(b.name))
  })

  ipcMain.handle('entities:items', (_e, raw: unknown) => {
    const parsed = z.object({ id: z.string().min(1).max(100), limit: z.number().int().min(1).max(200).optional() }).safeParse(raw)
    if (!parsed.success) return []
    const store = requireStore()
    const sources = new Map(store.sources.list().map((s) => [s.id, s.name]))
    return store.entities
      .itemIds(parsed.data.id)
      .slice(0, parsed.data.limit ?? 80)
      .map((id) => store.items.get(id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .map((i) => ({
        id: i.id,
        title: i.title,
        url: i.url,
        summary: i.summary,
        ...(i.publishedAt !== undefined ? { publishedAt: i.publishedAt } : {}),
        sourceName: sources.get(i.sourceId) ?? i.sourceId
      }))
  })

  ipcMain.handle('entities:rebuild', () => {
    const store = requireStore()
    const n = rebuildEntityIndex(store)
    return { ok: true, linked: n }
  })

  ipcMain.handle('entities:timeline', (_e, raw: unknown) => {
    const parsed = z.object({ id: z.string().min(1).max(100), limit: z.number().int().min(1).max(300).optional() }).safeParse(raw)
    if (!parsed.success) return { items: [], period: entityPeriods([]) }
    const mapped = entityTimeline(requireStore(), parsed.data.id)
    return {
      items: mapped.slice(0, parsed.data.limit ?? 120),
      period: entityPeriods(mapped)
    }
  })

  ipcMain.handle('entities:create', (_e, raw: unknown) => {
    const parsed = z
      .object({ name: z.string().min(1).max(80), kind: z.enum(['company', 'person', 'org', 'technology']), aliases: z.array(z.string().max(80)).max(30) })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return createEntity(requireStore(), parsed.data)
  })

  ipcMain.handle('entities:update', (_e, raw: unknown) => {
    const parsed = z
      .object({
        id: z.string().min(1).max(100),
        name: z.string().min(1).max(80),
        kind: z.enum(['company', 'person', 'org', 'technology']),
        aliases: z.array(z.string().max(80)).max(30)
      })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return updateEntity(requireStore(), parsed.data.id, parsed.data)
  })

  ipcMain.handle('entities:remove', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(100).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return removeEntity(requireStore(), parsed.data)
  })

  // ── 事件页：由实体 + 事件类型 + 3 天窗口聚合 ────────────────
  ipcMain.handle('events:list', (_e, raw: unknown) => {
    const parsed = z.object({ entityId: z.string().min(1).max(100) }).safeParse(raw)
    if (!parsed.success) return []
    return clustersFor(parsed.data.entityId)
  })

  ipcMain.handle('events:get', (_e, raw: unknown) => {
    const parsed = z.object({ entityId: z.string().min(1).max(100), key: z.string().min(1).max(200) }).safeParse(raw)
    if (!parsed.success) return null
    const store = requireStore()
    const cluster = clustersFor(parsed.data.entityId).find((c) => c.key === parsed.data.key)
    if (!cluster) return null
    const ids = cluster.items.map((i) => i.id)
    return {
      ...cluster,
      decisions: store.decisions.listByIds(ids),
      note: store.eventNotes.get(cluster.key) ?? null
    }
  })

  ipcMain.handle('events:merge', (_e, raw: unknown) => {
    const parsed = z.object({ entityId: z.string().min(1).max(100), keys: z.array(z.string().min(1).max(200)).min(2).max(20) }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '至少选择两个事件' }
    const store = requireStore()
    const { entityId, keys } = parsed.data
    return mergeEvents(store, entityId, keys, clustersFor(entityId))
  })

  ipcMain.handle('events:mergeHistory', () => mergeHistory(requireStore()))

  ipcMain.handle('events:undoMerge', (_e, raw: unknown) => {
    const parsed = z.object({ entityId: z.string().min(1).max(100), historyId: z.string().min(1).max(200) }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '请指定要撤销的实体和合并记录' }
    return undoMerge(requireStore(), parsed.data.entityId, parsed.data.historyId)
  })

  ipcMain.handle('events:split', (_e, raw: unknown) => {
    const parsed = z
      .object({
        entityId: z.string().min(1).max(100),
        key: z.string().min(1).max(200),
        itemIds: z.array(z.string().min(1).max(100)).min(1).max(500),
        title: z.string().max(200).optional()
      })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const store = requireStore()
    const cluster = clustersFor(parsed.data.entityId).find((c) => c.key === parsed.data.key)
    if (!cluster) return { ok: false, error: '事件不存在' }
    return splitEvent(store, parsed.data.entityId, cluster, parsed.data.itemIds, parsed.data.title)
  })

  ipcMain.handle('events:deleteManual', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(200).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return restoreAutomaticEvent(requireStore(), parsed.data)
  })

  ipcMain.handle('events:toStory', (_e, raw: unknown) => {
    const parsed = eventWatchTarget.extend({
      watch: watchSchema.optional(),
      allowUncovered: z.boolean().optional()
    }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '请检查事件和跟踪方式' }
    const store = requireStore()
    const event = findEvent(store, parsed.data.key, parsed.data.entityId)
    const first = event?.items[0]
    if (!event || !first) return { ok: false, error: '事件不存在' }
    const { topicId, allowUncovered } = parsed.data
    return storyResult(startWatch(store, {
      event, itemId: first.id, topicId, allowUncovered, watch: parsed.data.watch ?? { mode: 'progress' }
    }))
  })

  ipcMain.handle('events:noteSave', (_e, raw: unknown) => {
    const parsed = z
      .object({
        eventKey: z.string().min(1).max(200),
        note: z.string().trim().min(1).max(2000),
        entityId: z.string().max(100).optional(),
        title: z.string().max(300).optional(),
        eventType: z.string().max(30).optional(),
        latestAt: z.number().optional()
      })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const store = requireStore()
    return storyResult(saveEventNote(store, parsed.data))
  })

  ipcMain.handle('events:noteRemove', (_e, raw: unknown) => {
    const parsed = z.string().min(1).max(200).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    requireStore().eventNotes.remove(parsed.data)
    broadcast('stories:updated')
    return { ok: true }
  })

  ipcMain.handle('events:notesRecent', (_e, raw: unknown) => {
    const parsed = z.object({ days: z.number().int().min(1).max(90).optional() }).safeParse(raw ?? {})
    if (!parsed.success) return []
    return requireStore().eventNotes.recent(Date.now() - (parsed.data.days ?? 7) * 86_400_000)
  })

  // ── 账号：Supabase Auth（主进程持有 session） ──────────────
  ipcMain.handle('auth:status', () => authStatus(requireStore()))
  ipcMain.handle('auth:config', () => readAuthConfig(requireStore()))
  ipcMain.handle('auth:setConfig', (_e, raw: unknown) => {
    const parsed = z.object({ url: z.string().max(500), key: z.string().max(2000) }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return saveAuthConfig(requireStore(), parsed.data.url, parsed.data.key)
  })
  ipcMain.handle('auth:signUp', (_e, raw: unknown) => {
    const parsed = z.object({ email: z.string().max(300), password: z.string().min(1).max(200) }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return signUpEmail(requireStore(), parsed.data.email, parsed.data.password)
  })
  ipcMain.handle('auth:signIn', (_e, raw: unknown) => {
    const parsed = z.object({ email: z.string().max(300), password: z.string().min(1).max(200) }).safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    return signInEmail(requireStore(), parsed.data.email, parsed.data.password)
  })
  ipcMain.handle('auth:github', () => signInGithub(requireStore()))
  ipcMain.handle('auth:signOut', () => signOut(requireStore()))

  // ── Claim → source 语义归因（模型只在候选 URL 里选） ─────────
  ipcMain.handle('claims:semanticBind', async (_e, raw: unknown) => {
    const parsed = z
      .object({
        claims: z
          .array(
            z.object({
              id: z.string().min(1).max(200),
              text: z.string().min(1).max(2000),
              candidates: z.array(z.object({ name: z.string().max(200), url: z.string().url() })).max(8)
            })
          )
          .max(100)
      })
      .safeParse(raw)
    if (!parsed.success) return { ok: false, error: '参数非法' }
    const target = configuredComposeTarget(requireStore())
    if (!target) return { ok: false, error: '还没有配置模型' }
    const provider = createProviderInstance(target.provider, target.key)
    if (!provider) return { ok: false, error: '模型供应商不可用' }
    try {
      const result = await semanticBindClaims(provider, target.model, parsed.data.claims as SemanticClaim[])
      return result
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
