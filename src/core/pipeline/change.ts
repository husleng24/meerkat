/** Shared by ingestion and watches. Corrections and trials may quote release wording. */
export const phases = {
  correction: /撤回|撤销|更正|修正公告|辟谣|否认|取消|下架|停止支持|不再支持|\b(retracts?|retracted|correction|withdraws?|withdrawn|denies|denied|discontinued|cancelled|no longer supports?)\b/,
  trial: /公测|内测|开放.{0,12}测试|试用|预览版|测试版|灰度发布|\b(alpha|beta|preview|trial|early access)\b/,
  completed: /完成|落地|获批|批准|签约|生效|通过审批|上市|辞职|卸任|接任|裁员|\b(completes?|completed|approved|closes|closed|raised|raises|resigns?|resigned|layoffs)\b/,
  release: /上线|推出|发布(?!会)|(?:已|宣布|正式)开源|已(?:经)?支持|正式版?支持|正式版[\s\S]{0,24}新增|正式开放|开始支持|现已可用|\b(releases?|released|launch(?:es|ed)?|ships?|shipped|now supports?|generally available|now available|ga)\b/
}

export const version = /\b(?:v|version\s+|(?=\d+\.\d)|(?<=[a-z]-))(\d+(?:\.\d+)*)\b/
export const deployment = /自托管|云端/
export const negative = /(?:仍|还|尚|暂)?不支持|还没(?:有)?|未(?:正式|对外|公开|恢复|重新)?(?:支持|能|曾|完成|获批|发布|上线|批准|通过|撤回|撤销)|尚未|暂未|还未|从未|并未|没有|不会|无法|不能|缺少|\b(not|never|no(?! longer)|without|cannot|won't|isn't|hasn't|doesn't)\b/
const deferred = /暂缓|推迟|延期|延后|延迟|搁置|仍在开发|开发中|时间表|路线图|待定|尚不明确|\b(delayed|postponed|roadmap|schedule)\b/
const failed = /(?:上线|发布|推出|开通|部署|收购)(?:尝试)?(?:失败|未成功)|\b(?:(?:launch|release|rollout|deployment) failed|failed to (?:launch|release|deploy))\b/
const documentRelease = /发布[^,。!;\n]*(?:公告|报告|通告|白皮书|文档|调查|说明书)|\b(?:released?|releases|published|publishes)\b[^,。!;\n]*\b(?:report|survey|advisory|documentation)\b/
const restored = /(?:重新|再次|恢复)(?:正式|宣布)?(?:上线|发布|支持|开放|上架|可用)|恢复.{1,24}支持|\b(relaunched?|reinstated?|restored?|re-released?)\b/

export function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/\bself[- ]hosted\b|私有化部署|本地部署|自托管/g, ' 自托管 ')
    .replace(/\bcloud\b|云端/g, ' 云端 ')
    .replace(/\bsingle sign[- ]on\b|单点登录/g, ' sso ')
}

export function clauses(text: string): string[] {
  return text.split(/[,。!;\n]|\.(?=\s|$)/).map((part) => part.trim()).filter(Boolean)
}

const orderedPhases = Object.keys(phases) as Array<keyof typeof phases>

/** A version outside the leading clause might describe another claim.
 * Always include ambiguous reports in comparisons rather than guess. */
export function reportVersionKey(title: string, summary: string): string {
  const heading = normalize(title)
  const lead = clauses(heading)[0] ?? ''
  return lead.match(version)?.[1] ?? (version.test(heading) || version.test(normalize(summary)) ? '*' : '')
}

/** Keep opposite claims separate even if the titles differ by a single word. */
export function changePhase(text: string): keyof typeof phases | 'deferred' | 'restored' | 'negative' | undefined {
  if (deferred.test(text)) return 'deferred'
  const correction = phases.correction.exec(text)
  const denial = negative.exec(text)
  if (denial && (!correction || denial.index < correction.index)) return 'negative'
  if (!correction && failed.test(text)) return 'negative'
  // Publishing information about a feature does not make the feature available.
  if (!correction && documentRelease.test(text)) return
  if (!correction && restored.test(text)) return 'restored'
  return orderedPhases.find((phase) => phases[phase].test(text))
}

function headlineChange(title: string) {
  const text = normalize(title)
  return {
    version: text.match(version)?.[1],
    scope: text.match(deployment)?.[0],
    phase: changePhase(text)
  }
}

/** Block a merge only when both sides provide conflicting information. */
export function conflictingChanges(left: string, right: string): boolean {
  const a = headlineChange(left)
  const b = headlineChange(right)
  const fields = ['version', 'scope', 'phase'] as const
  return fields.some((key) => a[key] && b[key] && a[key] !== b[key])
}
