import type { Disposition, Preference } from '../core/domain/recheck'
import { PRODUCTS } from '../core/domain/product'
import { evaluateReleases } from '../core/domain/product-release'
import {
  aboveVersion, assessCondition, defaultPreference
} from '../core/domain/recheck'
import type { Store } from '../core/ports/store'

export function recheckEvidence(store: Store, id: string) {
  const story = store.stories.get(id)
  if (!story?.productId) return null
  const product = story.productId
  const preference = store.rechecks.preference(id) ?? defaultPreference
  const lastAction = store.rechecks.latest(id)
  const updates = store.stories.releaseUpdates(id)
  const last = updates.at(-1)
  const progress = updates.findLast(item => item.kind === 'progress')
  const batch = progress?.evidence.releaseBatch ?? (progress?.evidence.release ? [progress.evidence.release] : [])
  const records = store.stories.releaseHistory(product)
  const { active, uncertain, revisions } = evaluateReleases(records, updates, story.createdAt)
  const scan = store.stories.releaseStatus(product)
  const gap = !!story.coverageWarning || !story.check?.verifiedAt || story.status !== 'active' ||
    uncertain || !!scan?.warning || !!scan?.historyWarning || !!(scan && scan.batchId > story.check.verifiedAt)
  const assessment = assessCondition(product, active, preference, gap)
  const corrected = last?.kind === 'correction' ? last : undefined
  if (corrected) {
    assessment.state = 'counter'
    assessment.reason = '此前的发布记录已有更正，请先核对原文。'
    assessment.evidence = { tag: corrected.evidence.release!.tag, url: corrected.evidence.url, quote: corrected.evidence.summary }
  }
  const newer = preference.version ? active.filter(row => aboveVersion(row, preference.version)) : []
  const sources = batch.map(({ tag, url }) => ({ tag, url }))
  const citation = assessment.evidence
  const addSource = (tag: string, url: string) => {
    if (!sources.some(source => source.url === url)) sources.push({ tag, url })
  }
  if (citation) addSource(citation.tag, citation.url)
  // The original batch remains immutable for the timeline. Copy from the current public evidence.
  const amended = revisions.filter(({ target }) => sources.some(s => s.tag === target.tag) ||
    lastAction?.sources.some(s => s.tag === target.tag))
  const current = new Map(active.map(row => [row.url, row]))
  const publicText = [
    PRODUCTS[product].name + ' · 官方发布记录',
    ...amended.map(({ target, evidence, statement }) => {
      addSource(evidence.tag, evidence.url)
      return '官方更正 · ' + target.tag + ' · ' + statement + '\n' + evidence.url
    }),
    ...batch.filter(row => !amended.some(r => r.target.tag === row.tag)).map(row => {
      const latest = current.get(row.url)
      const summary = latest?.summary.trim()
      const excerpt = summary ? '\n' + summary.slice(0, 350) + (summary.length > 350 ? '…（节选）' : '') : ''
      return row.tag + ' ' + row.url + (latest ? excerpt : '\n此记录现状待核，请查阅原文。')
    }),
    ...(citation && !corrected ? ['官方原文摘录 · ' + citation.tag + '\n' + citation.quote + '\n' + citation.url] : []),
    ...(gap ? ['检查存在缺口，以上为历史记录。'] : [])
  ].join('\n\n')
  return {
    id, product, preference, lastAction, assessment, gap, sources, publicText,
    latestAt: progress?.at, verifiedAt: story.check?.verifiedAt, count: batch.length,
    newer: newer.map(({ tag, url, summary }) => ({ tag, url, summary: summary.slice(0, 500) }))
  }
}

export type Recheck = NonNullable<ReturnType<typeof recheckEvidence>> & { token: string }
export type ReviewCommand = { id: string; token: string } & (
  { preference: Preference } | { disposition: Disposition; note: string }
)
