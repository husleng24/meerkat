/** Offline fixtures exercise the same watch and publication rules as a live run. */
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { composeBrief, type BriefItem } from '../src/app/compose-brief'
import { parseBrief } from '../src/app/parse-brief'
import { DEFAULT_SELECTION_POLICY } from '../src/app/selection-policy'
import { refreshStories, startWatch } from '../src/app/story-tracking'
import type { StoryWatch, StoryUpdate } from '../src/core/domain/types'

interface Observation {
  title: string
  expected?: StoryUpdate['kind']
  repeat?: boolean
  otherTopic?: boolean
  missingCritical?: boolean
  published?: number
}

interface Scenario {
  query: string
  watch: StoryWatch
  sequence: Observation[]
}

const plan = 'Orbit 计划支持自托管 SAML 登录'
const watch: StoryWatch = { mode: 'condition', condition: '自托管正式版支持 SAML', criticalSourceIds: ['official'] }
const stable = 'Orbit 3.8 自托管正式版已支持 SAML 登录'
const withdrawn = 'Orbit 3.8 官方撤回自托管正式版支持 SAML 的公告'

const scenarios: Scenario[] = [
  ...['May', 'June'].map((month): Scenario => {
    const title = 'Orbit now supports SAML as of ' + month + ' 12'
    return { query: 'Orbit plans SAML support', watch: { mode: 'progress' }, sequence: [
      { title: 'Orbit may support SAML' },
      { title: 'Nova now supports SAML for Orbit' },
      { title, expected: 'progress' },
      { title, repeat: true }
    ] }
  }),
  { query: plan, watch, sequence: [
    { title: 'Orbit 3.8 自托管版开放 SAML 内测' },
    { title: 'Orbit 3.8 云端正式版已支持 SAML 登录' },
    { title: 'Nova 发布面向 Orbit 自托管版的 SAML 登录插件' },
    { title: stable, otherTopic: true },
    { title: stable, expected: 'condition' },
    { title: stable, repeat: true },
    { title: withdrawn, expected: 'correction' },
    { title: withdrawn, repeat: true },
    { title: stable, repeat: true }
  ] },
  { query: plan, watch, sequence: [
    { title: withdrawn, published: 2 },
    { title: stable, published: 1 },
    { title: stable, published: 1, repeat: true }
  ] },
  { query: plan, watch, sequence: [
    { title: 'Orbit 自托管 SAML 登录测试中' },
    { title: 'Orbit 自托管版 SAML 支持计划尚未确定', missingCritical: true },
    { title: stable, expected: 'condition', missingCritical: true },
    { title: stable, repeat: true }
  ] }
]

const seed: BriefItem = {
  id: 'seed', sourceId: 'official', sourceName: '公告', title: plan, url: 'https://example.org/seed',
  summary: '', fetchedAt: 1, score: 10, formulaVersion: 1, bucket: 'product', alsoIn: []
}

function exercise({ query, watch, sequence }: Scenario) {
  const store = createMemoryStore()
  try {
    store.sources.upsertMany(['official', 'news'].map(id => ({
      id, name: id, kind: 'rss', tier: 1, enabled: true, bucketHint: 'product', failStreak: 0
    })))
    store.topics.upsert({ ...store.topics.get('ai')!, id: 'other', name: '其他' })
    for (const id of ['ai', 'other']) store.topics.setSources(id, ['official', 'news'])
    store.items.upsertMany([{ ...seed, title: query }])
    const { storyId } = startWatch(store, { topicId: 'ai', itemId: seed.id, watch })
    if (!storyId) throw new Error('无法开启样本跟踪')
    const start = store.stories.get(storyId)!.createdAt
    return sequence.map(({ title, expected, repeat, missingCritical, otherTopic, published }, i) => {
      const now = start + i + 1
      const item = {
        ...seed, title, sourceId: 'news', id: String(i), url: 'https://example.org/news/' + i,
        fetchedAt: now, publishedAt: start + (published ?? i + 1)
      }
      const previous = store.stories.get(storyId)!.check
      const itemIds = store.items.recordCollection([item], [], now)
      const [result] = refreshStories(store, {
        topicId: otherTopic ? 'other' : 'ai', now, itemIds,
        sourceStats: [
          { sourceId: 'official', name: '公告', ok: !missingCritical },
          { sourceId: 'news', name: '报道', ok: true }
        ]
      })
      const actual = result?.updates.map(u => u.kind).join(',') ?? ''
      const check = store.stories.get(storyId)!.check
      const checked = otherTopic ? !result && check?.at === previous?.at
        : missingCritical ? !!result?.story.coverageWarning && check?.verifiedAt === previous?.verifiedAt
        : check?.verifiedAt === now
      const notified = !!result?.reminder
      const passed = checked && actual === (expected ?? '') && notified === !!expected
      return { title, otherTopic, missingCritical, published, repeat, expected, actual, checked, notified, passed }
    })
  } finally {
    store.close()
  }
}

const card = '- **产品发布** [公告](' + seed.url + ')'
const second = '- **用户破亿**'
const highlight = '## 三句话速览\n1. Orbit 发布更新\n## 产品\n'

function inspectCards(markdown: string) {
  const parsed = parseBrief(markdown)
  const cards = parsed.sections.flatMap(section => section.items)
  const missing = cards.flatMap((c, i) => c.links.some(l => l.url === seed.url && l.label.trim()) ? [] : [i + 1])
  return { total: cards.length, missing, highlights: parsed.highlights.length }
}

async function exerciseDrafts() {
  const fixtures = [
    { markdown: card, expected: 'model' },
    { markdown: highlight + card, expected: 'model' },
    { markdown: card + '\n- **更新** [公告](' + seed.url + ')', expected: 'model' },
    { markdown: card + '\n' + second, expected: 'preview' },
    { markdown: card + '\n' + second + ' ' + seed.url, expected: 'preview' },
    { markdown: card + '\n' + second + ' [ ](' + seed.url + ')', expected: 'preview' },
    { markdown: highlight + second, expected: 'preview' },
    { markdown: card + '\n' + second + ' [其他](https://example.org/unknown)', expected: 'preview' }
  ]
  return Promise.all(fixtures.map(async ({ markdown, expected }) => {
    const result = await composeBrief({
      model: 'test',
      compose: async () => ({ ok: true, markdown, model: 'test', usage: { input: 0, output: 0 } })
    }, [seed], {
      now: 1, windowHours: 48, dateLabel: '1970-01-01', weekday: '周四', topicName: '样本',
      policy: DEFAULT_SELECTION_POLICY, contributors: [{ name: seed.sourceName, n: 1 }]
    })
    const input = inspectCards(markdown)
    const accepted = result.kind === 'model' ? inspectCards(result.markdown) : undefined
    return {
      markdown, expected, actual: result.kind, input, accepted,
      passed: result.kind === expected && (!accepted || (!accepted.missing.length && accepted.total === input.total))
    }
  }))
}

export async function evaluateEvidence() {
  const watches = scenarios.flatMap(exercise)
  const drafts = await exerciseDrafts()
  const metrics = {
    observations: watches.length,
    expectedAlerts: watches.filter(w => w.expected).length,
    hits: watches.filter(w => w.expected && w.notified && w.actual === w.expected).length,
    falsePositives: watches.filter(w => !w.expected && w.notified).length,
    misses: watches.filter(w => w.expected && (!w.notified || w.actual !== w.expected)).length,
    repeats: watches.filter(w => w.repeat).length,
    duplicates: watches.filter(w => w.repeat && w.notified).length,
    drafts: drafts.length,
    inputCards: drafts.reduce((n, d) => n + d.input.total, 0),
    missing: drafts.reduce((n, d) => n + d.input.missing.length, 0),
    acceptedCards: drafts.reduce((n, d) => n + (d.accepted?.total ?? 0), 0),
    acceptedMissing: drafts.reduce((n, d) => n + (d.accepted?.missing.length ?? 0), 0)
  }
  return { metrics, watches, drafts }
}

if (require.main === module) {
  void evaluateEvidence().then(({ metrics: m, watches, drafts }) => {
    console.table(watches.map(w => ({
      报道: w.title, 情形: w.otherTopic ? '其他主题' : w.missingCritical ? '缺关键源' : w.repeat ? '转载' : w.published ? '时间 ' + w.published : '',
      预期: w.expected ?? '静默', 实际: w.actual || '静默', 有提醒: w.notified, 检查状态正确: w.checked, 通过: w.passed
    })))
    console.table(drafts.map(d => ({
      预期: d.expected, 实际: d.actual, 速览: d.input.highlights, 正文: d.input.total,
      原稿缺来源序号: d.input.missing.join(',') || '无',
      通过稿缺来源序号: d.accepted ? d.accepted.missing.join(',') || '无' : '未通过', 通过: d.passed
    })))
    console.log(`跟踪 ${m.observations} 条，命中 ${m.hits}/${m.expectedAlerts}，漏报 ${m.misses}/${m.expectedAlerts}，误报 ${m.falsePositives}/${m.observations - m.expectedAlerts}，重复提醒 ${m.duplicates}/${m.repeats}`)
    console.log(`模拟稿 ${m.drafts} 份，原稿无来源 ${m.missing}/${m.inputCards}，通过的正文无来源 ${m.acceptedMissing}/${m.acceptedCards}`)
    if (watches.some(w => !w.passed) || drafts.some(d => !d.passed)) process.exitCode = 1
  })
}
