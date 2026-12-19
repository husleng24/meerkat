/**
 * 首启引导的状态与方向预设。
 *
 * 首启用例不依赖 Electron：
 * - main 用 `onboardingStatus` / `shouldDeferSchedule` 决定是否让定时器让路；
 * - renderer 用 `ONBOARDING_DIRECTIONS` 渲染方向卡。
 *
 * 状态存在 settings 表而不是 localStorage：首启期间需要主进程的定时器
 * 能读到它，否则会出现“引导还没出现，后台已经开始跑”的竞态。
 */
import type { Store } from '../core/ports/store'
import { DEFAULT_SCHEDULE } from './schedule'
import { topicNameError } from './topics'

export const ONBOARDING_VERSION = 1
export const ONBOARDING_KEY = 'onboarding.state'

export interface OnboardingRecord {
  version: number
  at: number
  /** 仅记录本轮首启新建的主题，重启重试时仍能区分用户原有的暂停排程。 */
  pendingTopicIds?: string[]
  /** 用户点了「跳过」；只用于诊断，不影响是否再次出现 */
  skipped?: boolean
  /** 老库按使用痕迹放行，不再弹引导 */
  grandfathered?: boolean
}

export interface OnboardingStatus {
  shouldShow: boolean
  /** 当前引导版本 */
  version: number
  /** 用户完成的版本；没完成过是 0 */
  completedVersion: number
  /** 这次是按“老用户”放行的 */
  grandfathered: boolean
}

export interface OnboardingDirection {
  id: string
  name: string
  desc: string
  /** 没有历史素材或主题归属时，从已安装且启用的预置源起步 */
  sourceIds: readonly string[]
  /** 新主题的编辑重点；已存在的主题不覆盖 */
  editorialFocus?: string
}

/**
 * 首启可选的四个方向。
 *
 * id 沿用旧引导的 `ai/chip/robot/dev`：老库里可能已经有同名主题，
 * 首启必须复用而不是重新创建。
 */
export const ONBOARDING_DIRECTIONS: OnboardingDirection[] = [
  {
    id: 'ai',
    name: 'AI 综合',
    desc: '模型 / Agent / 研究 / 产品',
    sourceIds: ['openai-blog', 'anthropic-news', 'deepmind', 'hf-blog', 'arxiv', 'hn', 'latent-space']
  },
  {
    id: 'chip',
    name: '芯片与算力',
    desc: 'GPU、代工、数据中心',
    sourceIds: ['ars-ai', 'mit-tr', 'theverge-ai', 'techcrunch-ai', 'hn', 'reddit-localllama'],
    editorialFocus:
      '只保留半导体、GPU、代工、数据中心与算力供应链的实质变化；忽略泛 AI 应用与融资新闻。'
  },
  {
    id: 'robot',
    name: '具身智能',
    desc: '人形、灵巧手、世界模型',
    sourceIds: ['bair', 'deepmind', 'google-research', 'arxiv', 'hf-papers', 'mit-tr'],
    editorialFocus:
      '只保留人形机器人、灵巧手、世界模型、具身数据与量产进展；忽略纯软件 Agent 与通用模型发布。'
  },
  {
    id: 'dev',
    name: '开发者工具',
    desc: 'IDE、CLI、SDK、Agent 框架',
    sourceIds: ['github-trending', 'simon-willison', 'latent-space', 'hf-blog', 'anthropic-news', 'hn', 'producthunt'],
    editorialFocus:
      '只保留 IDE、CLI、SDK、代码托管、Agent 框架与开发者工作流的实质变化；忽略消费级 AI 产品新闻。'
  }
]

/** 展示和首跑使用同一规则。保留已有归属，包括用户手动停用的源。 */
function sourcePlan(store: Store, direction: OnboardingDirection, enabled: Map<string, string>) {
  const bound = store.topics.sourceIds(direction.id)
  const ids = bound.length ? bound : direction.sourceIds
  return { bound, available: ids.filter((id) => enabled.has(id)) }
}

function enabledSourceNames(store: Store): Map<string, string> {
  return new Map(store.sources.list().filter((s) => s.enabled).map((s) => [s.id, s.name]))
}

export function onboardingSourcePreviews(store: Store): Record<string, { count: number; examples: string[] }> {
  const enabled = enabledSourceNames(store)
  return Object.fromEntries(ONBOARDING_DIRECTIONS.map((d) => {
    const { available } = sourcePlan(store, d, enabled)
    const examples = available.slice(0, 2).map((id) => enabled.get(id)!)
    return [d.id, { count: available.length, examples }]
  }))
}

/** 拿到运行锁后再次核实源，避免用页面打开时的旧数量启动空采集。 */
export function prepareOnboarding(store: Store, topicId: string): void {
  const direction = ONBOARDING_DIRECTIONS.find((d) => d.id === topicId)
  if (!direction) throw new Error('主题不存在')
  const { bound, available } = sourcePlan(store, direction, enabledSourceNames(store))
  if (!available.length) throw new Error(`「${direction.name}」没有可用源，请改选方向或先添加事实源`)
  const now = Date.now()
  store.transaction(() => {
    const created = !store.topics.get(topicId)
    if (created) {
      const error = topicNameError(direction, store.topics.list())
      if (error) throw new Error(error)
      store.topics.upsert({
        id: topicId,
        name: direction.name,
        domainId: 'ai',
        ...DEFAULT_SCHEDULE,
        enabled: false,
        ...(direction.editorialFocus ? { editorialFocus: direction.editorialFocus } : {}),
        createdAt: now,
        updatedAt: now
      })
    }
    if (!bound.length) store.topics.setSources(topicId, available)
    // 中断前可能已有素材落库。留下未完成标记，重启时就不会被误判成老用户。
    if (onboardingStatus(store).shouldShow) {
      const pending = new Set(readRecord(store)?.pendingTopicIds)
      if (created) pending.add(topicId)
      store.settings.set(ONBOARDING_KEY, { version: 0, at: now, pendingTopicIds: [...pending] })
    }
  })
}

function readRecord(store: Store): OnboardingRecord | null {
  const raw = store.settings.get<Partial<OnboardingRecord> | undefined>(ONBOARDING_KEY)
  if (!raw || typeof raw !== 'object') return null
  return {
    version: typeof raw.version === 'number' ? raw.version : 0,
    at: typeof raw.at === 'number' ? raw.at : 0,
    pendingTopicIds: Array.isArray(raw.pendingTopicIds)
      ? raw.pendingTopicIds.filter((id) => typeof id === 'string')
      : [],
    ...(raw.skipped === true ? { skipped: true } : {}),
    ...(raw.grandfathered === true ? { grandfathered: true } : {})
  }
}

/** 库里有没有真实使用痕迹；只在没有引导标记时用来识别老用户 */
function hasUsage(store: Store): boolean {
  return store.briefs.count() > 0 || store.items.count() > 0
}

/**
 * 首启判定。
 *
 * 没有标记 + 有使用痕迹 = 老库，按 grandfather 放行；
 * 没有标记 + 没有使用痕迹 = 新库，显示引导。
 */
export function onboardingStatus(store: Store): OnboardingStatus {
  const rec = readRecord(store)
  const completedVersion = rec?.version ?? 0

  if (rec && completedVersion >= ONBOARDING_VERSION) {
    return {
      shouldShow: false,
      version: ONBOARDING_VERSION,
      completedVersion,
      grandfathered: rec.grandfathered === true
    }
  }

  if (!rec && hasUsage(store)) {
    return {
      shouldShow: false,
      version: ONBOARDING_VERSION,
      completedVersion: 0,
      grandfathered: true
    }
  }

  return {
    shouldShow: true,
    version: ONBOARDING_VERSION,
    completedVersion,
    grandfathered: rec?.grandfathered === true
  }
}

/**
 * 老库升级：有使用痕迹但没有引导标记时补一个 grandfathered 标记，
 * 避免以后版本号变化又把老用户拉回来。新库不动。
 *
 * 返回是否真的写了标记。
 */
export function grandfatherOnboarding(store: Store): boolean {
  if (readRecord(store)) return false
  if (!hasUsage(store)) return false
  const rec: OnboardingRecord = {
    version: ONBOARDING_VERSION,
    at: Date.now(),
    grandfathered: true
  }
  store.settings.set(ONBOARDING_KEY, rec)
  return true
}

export function markOnboardingComplete(
  store: Store,
  opts: { topicId?: string; skipped?: boolean; grandfathered?: boolean } = {}
): OnboardingRecord {
  const rec: OnboardingRecord = {
    version: ONBOARDING_VERSION,
    at: Date.now(),
    ...(opts.skipped ? { skipped: true } : {}),
    ...(opts.grandfathered ? { grandfathered: true } : {})
  }
  store.transaction(() => {
    // 失败和取消可以留下素材及归属，只有最终成功的方向获得默认排程。
    const { topicId } = opts
    if (topicId && !opts.skipped && readRecord(store)?.pendingTopicIds?.includes(topicId)) {
      const topic = store.topics.get(topicId)
      if (topic) store.topics.upsert({ ...topic, enabled: true, updatedAt: rec.at })
    }
    store.settings.set(ONBOARDING_KEY, rec)
  })
  return rec
}

/**
 * 首启未完成时让定时器让路。
 *
 * 新库的 ai 和 youtube 都没有 lastRunAt，早上启动时两个都会 due；
 * 不拦的话，用户还在看引导，后台已经跑了两轮，CTA 只会拿到「正在运行中」。
 */
export function shouldDeferSchedule(store: Store): boolean {
  return onboardingStatus(store).shouldShow
}
