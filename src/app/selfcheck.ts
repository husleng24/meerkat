import type { Source } from '../core/domain/types'
import type { Store } from '../core/ports/store'
import { seedSources } from './seed-sources'
import { describeNext, describeSchedule } from './schedule'
import { summarizeHealth } from './source-health'

export interface Check {
  name: string
  ok: boolean
  detail: string
}

export interface SelfCheckEnv {
  appVersion: string
  versions: { electron?: string; node: string; modules?: string }
  readResource: (rel: string) => string | undefined
  resourceDirLabel: string
  brandFile: (file: string) => string | undefined
  imageInfo: (path: string) => { ok: boolean; width?: number; height?: number; error?: string }
  /** Supply a fresh, disposable store for the duration of the synchronous probe. */
  withProbeStore: (probe: (store: Store) => void) => void
  /** Only the desktop host knows where to inspect an existing user database. */
  inspectUserDatabase?: () => string
  now: number
}

export interface SelfCheckResult {
  checks: Check[]
  ok: boolean
  lines: string[]
}

type AddCheck = (name: string, check: () => string) => void

function probeStorage(store: Store, seed: Source[], now: number, add: AddCheck): void {
  add('临时数据库打开与迁移', () => {
    const version = store.schemaVersion()
    if (version < 1) throw new Error(`schema 版本异常: ${version}`)
    return `schema v${version}`
  })

  add('源入库与健康度', () => {
    const added = seedSources(store, seed)
    const list = store.sources.list()
    if (list.length === 0) throw new Error('源表为空')
    const h = summarizeHealth(list)
    return `共 ${h.total}（本次新增 ${added}）· 正常 ${h.ok} · 未抓取 ${h.unknown}`
  })

  const id = `selfcheck-${now}`
  add('条目表可写（中文 + FTS）', () => {
    const src = store.sources.list()[0]
    if (!src) throw new Error('没有可用源')
    store.items.upsertMany([
      {
        id,
        sourceId: src.id,
        title: '自检条目：中文检索验证',
        url: `https://example.invalid/${id}`,
        summary: '这是一条自检写入的条目',
        bucket: 'product',
        score: 1,
        formulaVersion: 1,
        alsoIn: [],
        fetchedAt: now
      }
    ])
    const hit = store.items.search('中文检索', { limit: 5 })
    if (!hit.some((i) => i.id === id)) throw new Error('写入成功但 FTS 检索不到')
    return `写入并检索命中（${hit.length} 条）`
  })

  add('标志位可写（已读/收藏）', () => {
    store.flags.set(id, { isRead: true, isSaved: true })
    const f = store.flags.get(id)
    if (!f?.isRead || !f?.isSaved) throw new Error('标志位读回不一致')
    store.flags.set(id, { isSaved: false })
    if (store.flags.get(id)?.isSaved !== false) throw new Error('取消收藏未生效')
    return '写入、读回、取消均一致'
  })

  add('默认主题排程可读', () => {
    const topic = store.topics.list()[0]
    if (!topic) throw new Error('没有默认主题')
    return `${describeSchedule(topic)} · 下次 ${describeNext(now, topic)}`
  })

  add('临时库简报可读', () => {
    if (store.briefs.latest()) throw new Error('临时库不应有简报')
    return '新库无简报'
  })
}

/** Collect independent failures while keeping writes confined to the disposable store. */
export function runSelfCheck(env: SelfCheckEnv): SelfCheckResult {
  const checks: Check[] = []
  const fail = (name: string, error: unknown): void => {
    checks.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) })
  }
  const add: AddCheck = (name, check) => {
    try {
      checks.push({ name, ok: true, detail: check() })
    } catch (error) {
      fail(name, error)
    }
  }

  add('运行时版本', () => {
    const parts = [`Node ${env.versions.node}`]
    if (env.versions.electron) parts.unshift(`Electron ${env.versions.electron}`)
    if (env.versions.modules) parts.push(`ABI ${env.versions.modules}`)
    return parts.join(' / ')
  })

  add('资源目录定位', () => env.resourceDirLabel)

  let seed: Source[] = []
  add('源配置 sources.json', () => {
    const text = env.readResource('sources.json')
    if (!text) throw new Error('找不到 sources.json')
    seed = JSON.parse(text) as Source[]
    if (!Array.isArray(seed) || seed.length === 0) throw new Error('源配置为空或格式非法')
    const bad = seed.filter((s) => !s.id || !s.name || !s.kind)
    if (bad.length > 0) throw new Error(`${bad.length} 个源缺少必填字段`)
    return `${seed.length} 个源`
  })

  add('提示词 compose.zh.md', () => {
    const text = env.readResource('prompts/compose.zh.md')
    if (!text) throw new Error('找不到 compose.zh.md')
    if (text.length < 500) throw new Error('提示词过短，可能没打进包')
    if (!text.includes('今日一句')) throw new Error('提示词内容异常（缺少预期段落）')
    return `${text.length} 字符`
  })

  add('托盘图标可解码', () => {
    for (const name of ['icon-meerkat-head-32.png', 'icon-meerkat-head-16.png']) {
      const p = env.brandFile(name)
      if (!p) continue
      const info = env.imageInfo(p)
      if (!info.ok) throw new Error(`${name}: ${info.error ?? '无法解码'}`)
      if (info.width !== info.height) throw new Error(`${name} 不是正方形`)
      return `${name} ${info.width}×${info.height}`
    }
    throw new Error('找不到头部图标')
  })

  if (env.inspectUserDatabase) add('用户数据库（只读）', env.inspectUserDatabase)
  try {
    env.withProbeStore((store) => probeStorage(store, seed, env.now, add))
  } catch (error) {
    fail('临时数据库检查', error)
  }

  const ok = checks.every((c) => c.ok)
  const lines = [
    '# Meerkat 自检报告',
    `生成时间：${new Date(env.now).toISOString()}`,
    `版本：${env.appVersion}`,
    '',
    ...checks.map((c) => `${c.ok ? '✅' : '❌'} ${c.name} — ${c.detail}`),
    '',
    ok ? '结论：基础设施自检全部通过。' : '结论：存在失败项，见上面 ❌。'
  ]

  return { checks, ok, lines }
}
