import type { Disposition, Preference } from '../core/domain/recheck'
import { PRODUCTS } from '../core/domain/product'
import { evaluateReleases } from '../core/domain/product-release'
import {
  aboveVersion, assessCondition, defaultPreference, official
} from '../core/domain/recheck'
import { changesSince, excerpt, sameRelease } from './decision-evidence'
import type { StoryUpdate } from '../core/domain/types'
import type { Store } from '../core/ports/store'

function batchOf(update?: StoryUpdate) {
  return update?.evidence.releaseBatch ?? (update?.evidence.release ? [update.evidence.release] : [])
}

export function recheckEvidence(store: Store, id: string) {
  const story = store.stories.get(id)
  if (!story?.productId) return null
  const product = story.productId
  const preference = store.rechecks.preference(id) ?? defaultPreference
  const lastAction = store.rechecks.latest(id)
  const updates = store.stories.releaseUpdates(id)
  const last = updates.at(-1)
  const progress = updates.findLast(item => item.kind === 'progress')
  const batch = batchOf(progress)
  const records = store.stories.releaseHistory(product)
  const { active, uncertain, revisions } = evaluateReleases(records, updates, story.createdAt)
  const scan = store.stories.releaseStatus(product)
  const gap = !!story.coverageWarning || !story.check?.verifiedAt || story.status !== 'active' ||
    uncertain || !!scan?.warning || !!scan?.historyWarning || !!(scan && scan.batchId > story.check.verifiedAt)
  // A partial history revisit can identify a new release without advancing coverage.
  const confirmed = updates.filter(item => item.kind === 'progress').reverse()
  const tagsSince = (accept: (item: StoryUpdate) => boolean) =>
    [...new Set(confirmed.filter(accept).flatMap(item => batchOf(item).map(row => row.tag)))]
  const { previousVerifiedAt, verifiedAt } = story.check ?? {}
  const sinceCheck = gap ? undefined : tagsSince(item =>
    previousVerifiedAt === undefined ? item.batchId === verifiedAt : item.batchId > previousVerifiedAt)
  const sinceAction = lastAction && tagsSince(item =>
    lastAction.throughBatchId === undefined ? item.at > lastAction.at : item.batchId > lastAction.throughBatchId)
  const preferenceChanged = !!lastAction && (Object.keys(defaultPreference) as (keyof Preference)[])
    .some(key => lastAction.preference[key] !== preference[key])
  const changes = lastAction ? changesSince(lastAction, { active, revisions }) : []
  const choices = active.filter(row => official(product, row) && row.summary.trim()).map(excerpt)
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
  const primary = choices.find(row => row.url === (citation?.url ?? batch[0]?.url))
  const basis = primary && { ...primary, quote: citation?.quote ?? primary.quote, truncated: !citation && primary.truncated, manual: false }
  const previous = lastAction?.basis
  const selected = previous?.manual && active.find(r => sameRelease(r, previous))
  const addSource = (tag: string, url: string) => {
    if (!sources.some(source => source.url === url)) sources.push({ tag, url })
  }
  if (citation) addSource(citation.tag, citation.url)
  // Historical references stay immutable. Never export a superseded or withdrawn excerpt.
  const amended = revisions.filter(({ target }) => batch.some(row => sameRelease(target, row)) ||
    (previous && sameRelease(target, previous)) || sources.some(s => s.url === target.url) ||
    lastAction?.sources.some(s => s.url === target.url))
  const paragraphs = [PRODUCTS[product].name + ' · 官方发布记录']
  for (const { target, evidence, statement } of amended) {
    addSource(evidence.tag, evidence.url)
    paragraphs.push('官方更正 · ' + target.tag + ' · ' + statement + '\n' + evidence.url)
  }
  const copied = new Map<string, string>()
  for (const row of selected ? [...batch, selected] : batch) {
    if (amended.some(r => sameRelease(r.target, row))) continue
    const latest = active.find(r => sameRelease(r, row))
    if (!latest) {
      paragraphs.push(row.tag + ' ' + row.url + '\n此记录现状待核，请查阅原文。')
      continue
    }
    if (copied.has(latest.url)) continue
    const { quote, truncated } = excerpt(latest)
    copied.set(latest.url, quote)
    paragraphs.push(latest.tag + ' ' + latest.url + (quote ? '\n' + quote : '') + (truncated ? '…（节选）' : ''))
  }
  if (citation && !corrected && !copied.get(citation.url)?.includes(citation.quote)) {
    paragraphs.push('官方原文摘录 · ' + citation.tag + '\n' + citation.quote + '\n' + citation.url)
  }
  paragraphs.push('适用范围仍需核对，请按具体部署环境验证。')
  if (gap) paragraphs.push('检查存在缺口，以上为历史记录。')
  const publicText = paragraphs.join('\n\n')
  return {
    id, product, preference, lastAction, assessment, gap, sources, publicText,
    sinceCheck, sinceAction, preferenceChanged, choices, basis, changes, throughBatchId: progress?.batchId ?? 0,
    latestAt: progress?.at, verifiedAt: story.check?.verifiedAt, count: batch.length,
    newer: newer.map(({ tag, url, summary }) => ({ tag, url, summary: summary.slice(0, 500) }))
  }
}

export type Recheck = NonNullable<ReturnType<typeof recheckEvidence>> & { token: string }
export type ReviewCommand = { id: string; token: string } & (
  { preference: Preference } | { disposition: Disposition; note: string; releaseId?: string }
)
