import { useState } from 'react'
import { storyUpdateKey, type StoryUpdateInfo } from '../../../core/domain/story'
import { releaseChangeLabels } from '../../../app/story-progress'

const labels = { progress: '实质进展', condition: '符合条件', counter: '可能的反证', correction: '报道更正' }
export const storyTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
})

const status = { changed: '依据已更改', deleted: '原判断已删除', unknown: '当时的依据未记录' }
const published = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
})

function ReleaseNotes({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  if (text.length <= 160 && text.split('\n', 4).length < 4) return <p>{text}</p>
  return (
    <div>
      <p className={expanded ? 'max-h-64 overflow-auto whitespace-pre-wrap' : 'line-clamp-3'}>{text}</p>
      <button className="text-accent hover:underline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起发布说明' : '展开发布说明'}
      </button>
    </div>
  )
}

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
  const product = !!evidence.release
  const correction = product && update.kind === 'correction'
  const label = product ? (correction ? '发布更正' : '正式发布') : labels[update.kind]
  return (
    <div className="mt-2 break-words rounded-lg bg-cream/40 px-3 py-2.5 text-[11.5px] leading-5 text-ink-2">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 text-[10.5px]">
        <span className="font-semibold text-accent">{label}</span>
        {update.releaseChange && <span className="font-semibold text-amber-800">{releaseChangeLabels[update.releaseChange]}</span>}
        <span>{product && '发现于 '}{storyTime.format(update.at)}</span>
        {product && evidence.publishedAt !== undefined && (
          <span>{correction ? '原文发布于 ' : '发布于 '}{published.format(evidence.publishedAt)}</span>
        )}
        {update.basisStatus && <span className="text-amber-800">{status[update.basisStatus]}</span>}
        <span className="ml-auto"><EvidenceSource {...evidence} /></span>
      </div>
      {previous && <p>此前 · {previous}</p>}
      {correction && update.subject?.version && <p className="font-medium text-ink">更正对象 · {update.subject.version}</p>}
      {(!correction || evidence.release?.tag !== update.subject?.version) && (
        <p className="font-medium text-ink">{correction ? '更正来源' : product ? '发布版本' : '当时报道'} · {evidence.title}</p>
      )}
      {evidence.summary && evidence.summary !== evidence.title && (
        product ? <ReleaseNotes key={storyUpdateKey(update)} text={evidence.summary} /> : <p>{evidence.summary}</p>
      )}
      {!correction && evidence.releaseBatch && evidence.releaseBatch.length > 1 && (
        <details className="my-1.5">
          <summary className="cursor-pointer font-medium text-accent">上次检查后新增 {evidence.releaseBatch.length} 个正式版 · 展开同批其他版本</summary>
          {evidence.releaseBatch.slice(1).map(row => (
            <div key={row.releaseId} className="mt-1.5 border-t border-rule pt-1">
              <EvidenceSource sourceName={row.tag + ' 原文'} url={row.url} />
              <ReleaseNotes text={row.summary || '没有附带发布说明'} />
            </div>
          ))}
        </details>
      )}
      <p className="mt-1 border-t border-rule pt-1">提醒原因 · {reason}</p>
    </div>
  )
}
