import type { ProductHistoryEntry, ReleaseObservation } from './product'
import type { StoryUpdate } from './types'

type Observation = ReleaseObservation

interface Revision {
  target: Observation
  evidence: Observation
  withdrawn: boolean
  statement: string
}

interface Release {
  current: Observation
  firstStable?: Observation
  lastPreview?: number
  revision?: Revision
  notified?: StoryUpdate
  referencedAt?: number
  knownStatements: Set<string>
}

const versionPattern = /(?:rust-)?v?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?/gi
const versionOf = (tag: string) => tag.replace(/^(?:rust-)?v/i, '').toLowerCase()
const amended = /^(?:correction|erratum|更正|勘误)\s*:|(?:release|version|本次发布|此版本|公告).{0,30}(?:has been corrected|已更正)/i
const nonAssertion = /\b(?:not|never|may|if|will|could|might|previously)\b|未曾|没有|并未|尚未|计划|将要|[?？]/i

// Test the assertion independently of its rationale. A hypothetical consequence
// can explain a definite withdrawal without making the withdrawal hypothetical.
function assertionOf(statement: string) {
  return statement.split(/\s+(?:because|due to|as a result of)\b|[,，]\s*(?:原因|由于)/i, 1)[0]!
    .replace(/因[^，。]{1,30}(?=已撤回|被撤回)/, '').trim()
}

function retractsRelease(text: string) {
  const subject = text.replace(versionPattern, '@').replace(/^(?:claude code|codex cli)\s+/i, '')
  const english = subject.toLowerCase()
    .replace(/^(?:we\s+)?(?:have\s+)?/, '')
    .replace(/\b(?:this|the|our)\s+(?:release|version)\b/g, '@')
    .replace(/\b(?:release|version)\s*@/g, '@')
    .replace(/\s+(?:has been|was|is)\s+/g, ' ')
    .replace(/\s*[:–—-]\s*/g, ' ').trim()
  if (/^(?:@ )?(?:withdrawn|retracted|yanked|pulled)(?: @)?$/.test(english)) return true
  if (/^(?:withdraw|retract|withdrew) @$/.test(english)) return true
  const chinese = subject.replace(/\s+/g, '').replace(/^(?:官方|我们)/, '')
    .replace(/本次发布|[本此该]版本|版本?@|本公告/g, '@')
  return /^@?已?被?(?:撤回|撤销|下架)了?@?(?:$|[,:])/.test(chinese)
}

function statements(record: Observation) {
  const lines = (record.title + '\n' + record.summary).normalize('NFKC').split(/\n|。|\.(?=\s|$)/)
  return lines.flatMap(line => {
    const statement = line.replace(/[*#_\x60[\]]/g, '').replace(/^\s*[-•]\s*/, '').trim()
    const claim = assertionOf(statement)
    if (!claim || nonAssertion.test(claim)) return []
    const withdrawn = retractsRelease(claim)
    if (!withdrawn && !amended.test(claim)) return []
    const versions = new Set((claim.match(versionPattern) ?? []).map(versionOf))
    if (versions.size > 1) return []
    return [{ statement, withdrawn, version: [...versions][0] }]
  })
}

function indexReleases(observations: readonly Observation[]) {
  const groups = new Map<string, Release>()
  const versions = new Map<string, Release | null>()
  for (const row of observations) {
    // A maintainer may recreate an entry under the same tag. Keep both IDs
    // linked to the version so its previous notification can still be corrected.
    const version = versionOf(row.tag)
    const group: Release = groups.get(row.releaseId) ?? versions.get(version) ??
      { current: row, knownStatements: new Set() }
    groups.set(row.releaseId, group)
    group.current = row
    if (row.phase === 'stable') {
      group.firstStable ??= row
      // A later observation can supply a missing date, but cannot move an
      // already observed publication forward to the time its notes were edited.
      if (group.firstStable.publishedAt === undefined && row.publishedAt !== undefined &&
          row.publishedAt <= group.firstStable.observedAt) {
        group.firstStable = { ...group.firstStable, publishedAt: row.publishedAt }
      }
    } else if (!group.firstStable) group.lastPreview = row.lastObservedAt
    if (!versions.has(version)) versions.set(version, group)
    else if (versions.get(version) !== group) versions.set(version, null)
  }
  return { groups, versions }
}

/** Follow a recreated tag at its current official ID, not the obsolete URL. */
export function releasesToRevisit(observations: readonly Observation[], notifiedIds: readonly string[]) {
  const { groups } = indexReleases(observations)
  const ids = new Set<string>()
  for (const { current } of groups.values()) {
    if (current.phase === 'prerelease') ids.add(current.releaseId)
  }
  for (const id of notifiedIds) ids.add(groups.get(id)?.current.releaseId ?? id)
  return [...ids].reverse()
}

type Citation = { url: string; at: number }

/** A version shown in a batch or used in a personal decision can later need correction.
 * Only the leading release of a batch advances the notification frontier. */
export function releaseReferences(
  observations: readonly Observation[], updates: readonly StoryUpdate[], citations: readonly Citation[]
) {
  const ids = new Map<string, number>()
  const include = (id: string, at: number) => ids.set(id, Math.min(ids.get(id) ?? at, at))
  for (const { kind, weekly, evidence, at } of updates) {
    if (kind !== 'progress' || weekly || !evidence.release) continue
    include(evidence.release.releaseId, at)
    for (const record of evidence.releaseBatch ?? []) include(record.releaseId, at)
  }
  if (citations.length) {
    const byUrl = new Map(citations.map(({ url, at }) => [url, at]))
    for (const record of observations) {
      const at = byUrl.get(record.url)
      if (at !== undefined && record.phase === 'stable' && record.observedAt <= at) include(record.releaseId, at)
    }
  }
  return ids
}

function groupReleases(observations: readonly Observation[], updates: readonly StoryUpdate[], citations: readonly Citation[]) {
  const { groups, versions } = indexReleases(observations)
  for (const [id, at] of releaseReferences(observations, updates, citations)) {
    const group = groups.get(id)
    if (group) group.referencedAt = Math.min(group.referencedAt ?? at, at)
  }
  for (const update of updates) {
    const record = update.evidence.release
    if (!record || update.weekly) continue
    const id = update.targetId ?? record.releaseId
    const group = groups.get(id)
    if (!group) continue
    if (update.kind === 'progress') group.notified = update
    for (const { statement } of statements(record)) group.knownStatements.add(statement)
  }
  for (const row of observations) {
    for (const { version, statement, withdrawn } of statements(row)) {
      const group = version ? versions.get(version) : groups.get(row.releaseId)
      if (!group) continue
      const target = group.current
      // A later edit to the notes does not by itself restore a withdrawn release.
      if (group.revision?.withdrawn && !withdrawn) continue
      group.revision = { target, evidence: row, statement, withdrawn }
    }
  }
  return new Set(groups.values())
}

/** Only observations can bound a promotion if the publisher kept the preview date. */
function releaseTime({ firstStable, lastPreview }: Release) {
  if (!firstStable) return
  const { publishedAt, observedAt, lastObservedAt } = firstStable
  if (publishedAt !== undefined && publishedAt <= lastObservedAt &&
      (lastPreview === undefined || publishedAt > lastPreview)) {
    return { lower: publishedAt, upper: publishedAt, publishedAt }
  }
  return { lower: lastPreview, upper: observedAt, publishedAt: undefined }
}

function historyEntry(release: Release, since: number): ProductHistoryEntry {
  const { current, revision, notified } = release
  const { title, url, observedAt, tag } = current
  const time = releaseTime(release)
  const row = { title, url, observedAt, tag, publishedAt: time?.publishedAt }
  if (revision) return { ...row, url: revision.evidence.url, label: revision.withdrawn ? '已撤回' : '已更正', explanation: revision.statement }
  if (current.phase === 'prerelease') return { ...row, label: '预发布', explanation: '尚未确认正式发布' }
  if (notified) return { ...row, label: '已提醒', explanation: notified.reason }
  if (time && time.upper >= since && (time.lower === undefined || time.lower < since)) {
    return { ...row, label: '时间待核', explanation: '无法确定是否在开启跟踪后正式发布' }
  }
  return { ...row, label: '仅历史', explanation: time && time.upper <= since ? '开启前已发布，不补发提醒' : '保留发布记录，未发送提醒' }
}

/** Observations and previously committed alerts are chronological. No candidate
 * becomes an alert here: both the preview and the writer use this decision. */
export function evaluateReleases(
  observations: readonly Observation[], updates: readonly StoryUpdate[], since: number, citations: readonly Citation[] = []
) {
  const groups = groupReleases(observations, updates, citations)
  const corrections: Revision[] = []
  const revisions: Revision[] = []
  const candidates = []
  const active: ReleaseObservation[] = []
  let notifiedThrough = -Infinity
  for (const group of groups) {
    const { revision, current, notified, referencedAt } = group
    const time = releaseTime(group)
    if (current.phase === 'stable' && !revision && time?.publishedAt !== undefined) {
      active.push({ ...current, publishedAt: time.publishedAt })
    }
    if (revision) {
      revisions.push(revision)
      if (referencedAt !== undefined && revision.evidence.observedAt >= referencedAt &&
          !group.knownStatements.has(revision.statement)) corrections.push(revision)
    }
    if (notified) {
      notifiedThrough = Math.max(notifiedThrough, time?.upper ?? notified.at)
    } else if (time && time.upper >= since && !revision?.withdrawn && current.phase === 'stable') {
      candidates.push({ group, ...time })
    }
  }

  // Later observation order, a larger version and a higher database ID are
  // all insufficient to break a tie between overlapping publication intervals.
  const pending = candidates.filter(row => row.upper > notifiedThrough).sort((a, b) => b.upper - a.upper)
  const [first, second] = pending
  const uncertain = !!first && (first.lower === undefined || first.lower < since ||
    first.lower < notifiedThrough || (second !== undefined &&
      (first.lower < second.upper || (first.publishedAt !== undefined && first.lower === second.upper))))
  const latest = uncertain ? undefined : first?.group.current
  // Keep the same reminder frontier. Do not present an ambiguous observation as a new stable release.
  const batch: ReleaseObservation[] = latest ? pending.flatMap(({ group, lower, publishedAt }) => {
    if (lower === undefined || lower < since || lower < notifiedThrough) return []
    if (group.revision && group.current !== latest) return []
    return [{ ...group.current, publishedAt }]
  }) : []
  active.sort((a, b) => b.publishedAt! - a.publishedAt!)
  const history = Array.from(groups, group => historyEntry(group, since))
    .sort((a, b) => (b.publishedAt ?? b.observedAt) - (a.publishedAt ?? a.observedAt))
  // Keep the original observations in the application. IPC clients receive only bounded excerpts.
  const current = Array.from(groups, group => ({
    row: group.current, revision: group.revision,
    publishedAt: group.current.phase === 'prerelease' ? group.current.publishedAt : releaseTime(group)?.publishedAt
  }))
  return { latest, batch, active, current, promoted: first?.group.lastPreview !== undefined,
    publishedAt: first?.publishedAt, uncertain, corrections, revisions, history }
}
