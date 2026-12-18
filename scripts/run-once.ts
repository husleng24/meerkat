/** Collect once into the local acceptance database used by compose-once. */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createStore } from '../src/adapters/store-sqlite/store'
import { fetchSource } from '../src/adapters/sources'
import { runCollect, COLLECT_DEFAULTS } from '../src/app/run-collect'
import { seedSources } from '../src/app/seed-sources'
import { DEFAULT_TOPIC_ID, seedDefaultMembership } from '../src/app/topics'
import type { Store } from '../src/core/ports/store'
import { BUCKET_LABEL } from '../src/core/domain/types'
import type { Bucket, Source } from '../src/core/domain/types'

const ROOT = join(__dirname, '..')

async function main(): Promise<void> {
  mkdirSync(join(ROOT, 'data'), { recursive: true })
  const store = createStore(join(ROOT, 'data', 'meerkat.db'))
  try {
    const seed = JSON.parse(readFileSync(join(ROOT, 'resources', 'sources.json'), 'utf8')) as Source[]
    seedSources(store, seed)
    // Earlier CLI databases have sources but no assignments. Preserve explicit memberships.
    if (store.topics.list().length === 1 && !store.topics.sourceIds(DEFAULT_TOPIC_ID).length) {
      seedDefaultMembership(store)
    }
    await collect(store)
  } finally {
    store.close()
  }
}

async function collect(store: Store): Promise<void> {
  const started = Date.now()
  const result = await runCollect(
    { store, fetchSource },
    {
      now: started,
      ...COLLECT_DEFAULTS,
      onProgress: ({ done, total }) => {
        if (done % 10 === 0 || done === total) process.stdout.write(`\r  抓取进度 ${done}/${total}`)
      }
    }
  )
  process.stdout.write('\n')

  console.log(`\n=== 抓取结果（${result.nOk}/${result.nSources} 源成功）===`)
  for (const s of result.sourceStats) {
    console.log(`  ${s.ok ? '✅' : '❌'} ${s.name.padEnd(20, ' ')} ${String(s.n).padStart(3, ' ')} 条  ${s.note}`)
  }

  console.log(`\n=== 管线 ===`)
  console.log(`  原始 ${result.nRaw} 条，窗口外丢弃 ${result.nFiltered} 条，去重后 ${result.nKept} 条`)

  const byBucket = new Map<Bucket, number>()
  for (const it of result.items) byBucket.set(it.bucket, (byBucket.get(it.bucket) ?? 0) + 1)
  console.log(`\n=== 板块分布 ===`)
  for (const [b, n] of [...byBucket.entries()].sort((a, c) => c[1] - a[1])) {
    console.log(`  ${BUCKET_LABEL[b].padEnd(16, ' ')} ${n}`)
  }

  console.log(`\n=== Top 8 ===`)
  for (const it of result.items.slice(0, 8)) {
    console.log(`  ${it.score.toFixed(2).padStart(6, ' ')}  [${it.bucket}] ${it.title.slice(0, 58)}`)
  }

  console.log(`\n=== 落库 ===`)
  console.log(`  items   ${store.items.count()}`)
  console.log(`  sources ${store.sources.list().length}`)
  console.log(`  schema  v${store.schemaVersion()}`)
  const hit = store.items.search('Gemini', { limit: 3 })
  console.log(`  FTS "Gemini": ${hit.length} 条`)

  console.log(`\n总耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`)
  const failed = result.sourceStats.filter((s) => !s.ok)
  if (failed.length > 0) {
    console.log(`⚠️ 失败源：${failed.map((s) => `${s.name}(${s.note})`).join('; ')}`)
  }
}

main().catch((e: unknown) => {
  console.error('run-once 失败:', e)
  process.exit(1)
})
