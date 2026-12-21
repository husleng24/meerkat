import type { StoryUpdateInfo } from '../../../core/domain/story'

const labels = { progress: '实质进展', condition: '符合条件', counter: '可能的反证', correction: '报道更正' }
export const storyTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
})

const status = { changed: '依据已更改', deleted: '原判断已删除', unknown: '当时的依据未记录' }

export function EvidenceSource({ url, sourceName }: { url: string; sourceName: string }) {
  return /^https?:\/\//i.test(url) ? (
    <a className="text-accent hover:underline" href={url} target="_blank" rel="noreferrer">
      {sourceName || '查看原文'} ↗
    </a>
  ) : <span>{sourceName}</span>
}

/** Keep historical evidence separate from today's interpretation on both surfaces. */
export function StoryUpdateView({ update }: { update: StoryUpdateInfo }): React.JSX.Element {
  const { evidence, previous, reason } = update
  return (
    <div className="mt-2 break-words rounded-lg bg-cream/40 px-3 py-2.5 text-[11.5px] leading-5 text-ink-2">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 text-[10.5px]">
        <span className="font-semibold text-accent">{labels[update.kind]}</span>
        <span>{storyTime.format(update.at)}</span>
        {update.basisStatus && <span className="text-amber-800">{status[update.basisStatus]}</span>}
        <span className="ml-auto"><EvidenceSource {...evidence} /></span>
      </div>
      {previous && <p>此前 · {previous}</p>}
      <p className="font-medium text-ink">{update.basisStatus ? '当时报道' : '现在'} · {evidence.title}</p>
      {evidence.summary && evidence.summary !== evidence.title && <p>{evidence.summary}</p>}
      <p className="mt-1 border-t border-rule pt-1">提醒原因 · {reason}</p>
    </div>
  )
}
