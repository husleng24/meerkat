/**
 * 导出诊断包：把 buildDiagnostic 的纯函数结果落成一个 JSON 文件。
 * 文件路径与内容都经过脱敏（见 src/app/diagnostic.ts 的测试）。
 */
import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildDiagnostic, summarizeDiagnostic, type DiagnosticBundle } from '../app/diagnostic'
import { configuredComposeTarget } from './configured-models'
import { readSchedule } from './scheduler'
import { lastRunKey } from '../core/domain/schedule'
import { readLogTail } from './log'
import type { Store } from '../core/ports/store'

export interface DiagnosticExport {
  ok: boolean
  path?: string
  summary?: string
  error?: string
}

/** Capture only the diagnostics the caller requested. Credentials stay in the main process. */
export function collectDiagnostic(store: Store, sample: { runs: number; logLines: number }): DiagnosticBundle {
  const userDataDir = app.getPath('userData')
  const target = configuredComposeTarget(store)
  return buildDiagnostic({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron ?? 'unknown',
    chromeVersion: process.versions.chrome ?? 'unknown',
    nodeVersion: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    dbPath: join(userDataDir, 'meerkat.db'),
    schemaVersion: store.schemaVersion(),
    homeDir: homedir(),
    schedule: readSchedule(store, store.topics.list()[0]?.id ?? ''),
    lastRunAt: store.settings.get<number>(lastRunKey()) ?? undefined,
    configuredModel: target ? { provider: target.provider, model: target.model } : null,
    latestBrief: store.briefs.latest(),
    runs: store.runs.recent(sample.runs).map((r) => ({
      startedAt: r.startedAt,
      ...(r.finishedAt !== undefined ? { finishedAt: r.finishedAt } : {}),
      nSources: r.nSources,
      nRaw: r.nRaw,
      nKept: r.nKept,
      ...(r.errorsJson !== undefined ? { errors: r.errorsJson } : {})
    })),
    sources: store.sources.list(),
    logTail: readLogTail(sample.logLines),
    now: Date.now()
  })
}

export function exportDiagnostic(store: Store): DiagnosticExport {
  try {
    const bundle = collectDiagnostic(store, { runs: 5, logLines: 300 })
    const dir = join(app.getPath('documents'), 'Meerkat')
    mkdirSync(dir, { recursive: true })
    const stamp = bundle.generatedAt.slice(0, 19).replace(/[:T]/g, '-')
    const file = join(dir, `Meerkat-诊断-${stamp}.json`)
    writeFileSync(file, JSON.stringify(bundle, null, 2), 'utf8')
    return { ok: true, path: file, summary: summarizeDiagnostic(bundle) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
