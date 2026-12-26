import type { BasisChange, ProductAction } from '../../../core/domain/recheck'
import { EvidenceSource, storyTime } from './StoryUpdateView'

const labels = {
  edited: '发布说明已修改', withdrawn: '官方已撤回', corrected: '官方已更正', unavailable: '暂时无法核对'
}

const caption = 'flex flex-wrap items-baseline gap-x-2 text-[11px] text-ink-3'
const quotation = 'whitespace-pre-wrap text-ink-2'

function SavedQuote({ label, source }: {
  label: string
  source: { tag: string; url: string; quote: string; observedAt?: number; publishedAt?: number; truncated?: boolean }
}) {
  return (
    <figure className="border-l-2 border-accent/30 pl-3">
      <figcaption className={caption}>
        <span className="font-medium text-ink">{label}</span>
        <EvidenceSource sourceName={source.tag} url={source.url} />
        {source.truncated && <span>原文节选</span>}
        {source.publishedAt !== undefined && <span>发布于 {storyTime.format(source.publishedAt)}</span>}
        {source.observedAt !== undefined && <span>发现于 {storyTime.format(source.observedAt)}</span>}
      </figcaption>
      <blockquote className={quotation}>{source.quote}</blockquote>
    </figure>
  )
}

/** Only persisted text belongs in the historical section, even when the URL still resolves. */
export function DecisionEvidence({ action, changes }: { action: ProductAction; changes?: BasisChange[] }) {
  const { basis, assessment: { evidence }, sources } = action
  const sameQuote = basis && evidence && basis.url === evidence.url &&
    basis.quote.replace(/^[-*]\s+/, '') === evidence.quote.replace(/^[-*]\s+/, '')
  const basisLabel = basis?.manual
    ? sameQuote ? '当时手选依据 · 与规则引用相同' : '当时手选依据'
    : sameQuote ? '当时规则引用' : '当时原文摘录'
  const otherSources = sources.filter(s => s.url !== basis?.url && s.url !== evidence?.url)
  return (
    <div className="mt-2 space-y-2 break-words">
      {basis && <SavedQuote label={basisLabel} source={basis} />}
      {evidence && !sameQuote && <SavedQuote label="当时规则引用" source={evidence} />}
      {(!basis && !evidence || otherSources.length > 0) && (
        <p className={caption}>
          {!basis && !evidence ? '当时未保存原文' : '其他来源'}
          {otherSources.map(source => <EvidenceSource key={source.url} sourceName={source.tag} url={source.url} />)}
        </p>
      )}
      {changes?.map(change => (
        <figure key={change.tag + change.url} className="rounded-lg bg-cream/60 px-3 py-2">
          <figcaption className={caption}>
            <span className={change.kind === 'edited' ? 'font-medium text-ink' : 'font-medium text-amber-800'}>
              当前变化 · {change.tag} {labels[change.kind]}
            </span>
            {change.observedAt !== undefined && <span>发现于 {storyTime.format(change.observedAt)}</span>}
            <EvidenceSource sourceName="查看原文" url={change.url} />
            {change.truncated && <span>原文节选</span>}
          </figcaption>
          {change.quote && <blockquote className={quotation}>{change.quote}</blockquote>}
        </figure>
      ))}
    </div>
  )
}
