/** Recompose from stored evidence without collecting, notifying, or advancing watches. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createStore } from '../src/adapters/store-sqlite/store'
import { resolveApiKey } from '../src/adapters/llm/deepseek'
import { briefFileName } from '../src/app/brief-identity'
import { recomposeDaily } from '../src/main/daily'
import { composeTarget, readModelOverrides } from '../src/main/providers'
import { resolveTopic } from './brief-topic'

const ROOT = join(__dirname, '..')

export async function composeOnce(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: { db: { type: 'string' }, topic: { type: 'string' }, 'out-dir': { type: 'string' } }
  })
  const db = resolve(values.db ?? join(ROOT, 'data', 'meerkat.db'))
  if (!existsSync(db)) throw new Error(`数据库不存在：${db}，请先运行 pnpm run-once 或用 --db 指定路径`)

  const store = createStore(db)
  try {
    const topic = resolveTopic(store.topics.list(), values.topic)
    const deps = {
      compose: composeTarget({ deepseek: resolveApiKey() }, readModelOverrides(store)),
      promptText: readFileSync(join(ROOT, 'resources', 'prompts', 'compose.zh.md'), 'utf8')
    }
    const started = Date.now()
    const result = await recomposeDaily(store, deps, { topicId: topic.id })
    const { collect, delivery, linkCheck, markedBriefed, notice, save } = result
    console.log(`[compose] ${result.title} · ${collect.nKept} 条素材 · ${collect.nSources} 个源 · 耗时 ${Date.now() - started} 毫秒`)
    console.log(`[compose] 链接校验 ${linkCheck.good}/${linkCheck.total} · 标记 ${markedBriefed} 条`)
    if (!delivery) throw new Error(`未导出新简报。${notice ?? save.detail}`)

    if (notice) console.log(`[compose] ${notice}`)
    if (result.degraded) console.log('[compose] 已降级为本地聚合')
    const dir = resolve(values['out-dir'] ?? join(ROOT, 'out'))
    mkdirSync(dir, { recursive: true })
    const path = join(dir, briefFileName(topic.name, delivery.date, 'md'))
    writeFileSync(path, delivery.markdown, 'utf8')
    console.log(`[compose] ${save.detail}，已导出 ${path}`)
    console.log('\n--- 简报前 20 行 ---')
    console.log(delivery.markdown.split('\n').slice(0, 20).join('\n'))
  } finally {
    store.close()
  }
}

if (require.main === module) {
  composeOnce(process.argv.slice(2)).catch((error: unknown) => {
    console.error('compose-once 失败：', error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
