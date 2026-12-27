/**
 * 简报的来源证据：只记录确定性事实，不调用模型。
 *
 * `ir_json` 以前一直空着；现在把它当作「这期简报引用了哪些条目」的索引。
 * 旧简报没有 trace 时界面直接隐藏该入口，不做猜测。
 */
import { BRIEF_KINDS, DRAFT_FAILURE_LABEL } from '../core/domain/types'
import type { Brief, BriefKind, BriefTrace, BriefTraceEntry, Item, Source } from '../core/domain/types'

type TraceItem = Item & { sourceName: string }

export function buildBriefTrace(
  items: TraceItem[],
  citedIds: string[],
  sources: Source[],
  counts: Omit<BriefTrace, 'version' | 'cited'>
): BriefTrace {
  const cited = new Set(citedIds)
  const tierById = new Map(sources.map((s) => [s.id, s.tier]))
  const entries: BriefTraceEntry[] = []

  for (const item of items) {
    if (!cited.has(item.id)) continue
    entries.push({
      itemId: item.id,
      title: item.title,
      url: item.url,
      urls: [item.url],
      sourceName: item.sourceName,
      tier: tierById.get(item.sourceId) ?? 0,
      ...(item.publishedAt !== undefined ? { publishedAt: item.publishedAt } : {}),
      score: item.score,
      alsoIn: item.alsoIn
    })
  }

  return {
    version: 1,
    cited: entries,
    ...counts
  }
}

/** Existing readers use any well-formed entries even when parts of the trace are missing. */
export function parseBriefTrace(raw: string | undefined): BriefTrace | undefined {
  return inspectBriefTrace(raw)?.trace
}

/** Preserve evidence of dropped entries and defaulted fields for historical lookups. */
export function inspectBriefTrace(raw: string | undefined): { trace: BriefTrace; complete: boolean } | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<BriefTrace>
    if (parsed?.version !== 1 || !Array.isArray(parsed.cited)) return undefined
    const attempt = parsed.kind === 'preview' && parsed.attempt
    const trace: BriefTrace = {
      version: 1,
      ...(attempt && typeof attempt.model === 'string' && typeof attempt.reason === 'string' &&
        Object.hasOwn(DRAFT_FAILURE_LABEL, attempt.reason)
        ? { attempt: { model: attempt.model, reason: attempt.reason } } : {}),
      ...(parsed.kind && BRIEF_KINDS.includes(parsed.kind) ? { kind: parsed.kind } : {}),
      cited: parsed.cited.filter(
        (e): e is BriefTraceEntry =>
          typeof e === 'object' &&
          e !== null &&
          typeof e.itemId === 'string' &&
          typeof e.title === 'string' &&
          typeof e.url === 'string' &&
          Array.isArray(e.urls) &&
          typeof e.sourceName === 'string' &&
          typeof e.tier === 'number' &&
          typeof e.score === 'number' &&
          Array.isArray(e.alsoIn)
      ),
      candidates: typeof parsed.candidates === 'number' ? parsed.candidates : 0,
      ...(typeof parsed.reusedSources === 'number' ? { reusedSources: parsed.reusedSources } : {}),
      ...(typeof parsed.sourceCount === 'number' ? { sourceCount: parsed.sourceCount } : {}),
      ...(typeof parsed.failedSources === 'number' ? { failedSources: parsed.failedSources } : {}),
      droppedAsBriefed: typeof parsed.droppedAsBriefed === 'number' ? parsed.droppedAsBriefed : 0,
      filterOverridden: parsed.filterOverridden === true,
      ...(typeof parsed.notice === 'string' ? { notice: parsed.notice } : {}),
      ...(parsed.noChange === true ? { noChange: true } : {})
    }
    const complete = parsed.cited.length === trace.cited.length &&
      Number.isSafeInteger(parsed.candidates) && trace.candidates >= trace.cited.length &&
      Number.isSafeInteger(parsed.droppedAsBriefed) && trace.droppedAsBriefed >= 0 &&
      typeof parsed.filterOverridden === 'boolean'
    return { trace, complete }
  } catch {
    return undefined
  }
}

/** 兼容尚未区分稿件类型的历史记录。 */
export function briefKind(brief: Pick<Brief, 'model' | 'irJson'>, trace = parseBriefTrace(brief.irJson)): BriefKind {
  if (trace?.kind) return trace.kind
  if (trace?.noChange || brief.model === 'no-change') return 'no-change'
  if (brief.model === 'short' || brief.model === 'incomplete') return brief.model
  return brief.model === 'none' ? 'aggregate' : 'model'
}
