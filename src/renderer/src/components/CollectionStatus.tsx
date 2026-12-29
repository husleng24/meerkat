import { coverageWarning, shortLabel } from '../../../app/no-change'
import type { BriefData } from '../lib/useBriefData'

/** Keep unfamiliar notices and preview rejection reasons intact, including on older editions. */
export function editionNotice(trace: BriefData['trace']) {
  if (!trace || trace.reusedSources !== undefined) return { notice: trace?.notice }
  const { notice, failedSources, sourceCount, candidates, kind } = trace
  const added = kind === 'short' && candidates > 0 ? candidates : undefined
  const failures = failedSources && failedSources > 0 ? failedSources : undefined
  if (notice) {
    const standard = [
      failures && sourceCount !== undefined && coverageWarning(failures, sourceCount),
      added && shortLabel(added)
    ].filter(Boolean).join(' · ')
    if (notice !== standard) return { notice }
  }
  return {
    added,
    failures,
    notice: failures && (sourceCount === undefined
      ? `本期成稿时 ${failures} 个信息源抓取失败`
      : `本期覆盖不全 · ${sourceCount} 个信息源中有 ${failures} 个抓取失败`)
  }
}

export function LatestCollection({ collection }: { collection: NonNullable<BriefData['latestCollection']> }) {
  const { finishedAt, failedSources, sourceCount } = collection
  const time = new Date(finishedAt).toLocaleString('zh-CN', { hour12: false })
  return (
    <span role="status" title={`${time} · 共 ${sourceCount} 个信息源`}
      className={failedSources ? 'text-amber-800' : 'text-ink-2'}>
      {failedSources ? `最近采集 ${failedSources}/${sourceCount} 失败` : `最近采集 ${sourceCount}/${sourceCount} 成功`}
    </span>
  )
}
