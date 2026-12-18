import { app, nativeImage } from 'electron'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LATEST_VERSION } from '../adapters/store-sqlite/schema'
import { withProbeStore } from '../adapters/store-sqlite/selfcheck'
import { createStore } from '../adapters/store-sqlite/store'
import { runSelfCheck, type Check, type SelfCheckResult } from '../app/selfcheck'
import { brandPath, resourceDir, resourcePath } from './paths'

function tryRead(rel: string): string | undefined {
  try {
    const p = resourcePath(rel)
    if (!existsSync(p)) return undefined
    return readFileSync(p, 'utf8')
  } catch {
    return undefined
  }
}

export function runElectronSelfCheck(): SelfCheckResult & { reportPath: string } {
  const userData = app.getPath('userData')
  const documents = app.getPath('documents')

  const result = runSelfCheck({
    appVersion: app.getVersion(),
    versions: {
      electron: process.versions.electron,
      node: process.versions.node,
      modules: process.versions.modules
    },
    withProbeStore: (probe) => withProbeStore(userData, probe),
    inspectUserDatabase: () => inspectUserDatabase(join(userData, 'meerkat.db')),
    readResource: tryRead,
    resourceDirLabel: resourceDir(),
    brandFile: (file) => {
      const p = brandPath(file)
      return existsSync(p) ? p : undefined
    },
    imageInfo: (path) => {
      const img = nativeImage.createFromPath(path)
      if (img.isEmpty()) return { ok: false, error: '解码为空' }
      const s = img.getSize()
      return { ok: true, width: s.width, height: s.height }
    },
    now: Date.now()
  })

  let reportPath = ''
  try {
    const dir = join(documents, 'Meerkat')
    mkdirSync(dir, { recursive: true })
    reportPath = join(dir, '自检报告.txt')
    writeFileSync(reportPath, result.lines.join('\n'), 'utf8')
  } catch {
    reportPath = '(报告写入失败)'
  }

  return { ...result, reportPath }
}

function inspectUserDatabase(file: string): string {
  if (!statSync(file, { throwIfNoEntry: false })) return '尚无用户数据库（首次运行属正常）'
  const store = createStore(file, { readOnly: true })
  try {
    const version = store.schemaVersion()
    if (version !== LATEST_VERSION) {
      throw new Error(`用户库结构版本为 v${version}，当前应用需要 v${LATEST_VERSION}，自检不会迁移用户库`)
    }
    const topics = store.topics.list()
    const latest = store.briefs.latest()
    return `schema v${version} · ${topics.length} 个主题 · 最近简报 ${latest?.date ?? '暂无'}`
  } finally {
    store.close()
  }
}

export type { Check }
