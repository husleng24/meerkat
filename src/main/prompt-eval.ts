/** 试跑与重写共享输入和成稿管线，只有正式运行能写入简报。 */
import { createHash, randomUUID } from 'node:crypto'
import type { Store } from '../core/ports/store'
import type { PromptEvaluation } from '../core/domain/types'
import { BUILTIN_PROMPT_ID, builtinPrompt, type PromptTrialInput, type PromptTrialResult, type TrialRating } from '../app/prompt-profile'
import { composePrepared, prepareRecompose, type DailyDeps } from './daily'

export async function dryRunPrompt(
  store: Store,
  deps: DailyDeps,
  input: PromptTrialInput
): Promise<{ ok: true; result: PromptTrialResult } | { ok: false; error: string }> {
  try {
    const prepared = prepareRecompose(store, input)
    const base = input.profileId === BUILTIN_PROMPT_ID
      ? builtinPrompt(deps.promptText)
      : store.prompts.get(input.profileId)
    if (!base || base.version !== input.profileVersion) {
      return { ok: false, error: '模板已更新或被删除，请重新选择后试跑' }
    }
    const systemMd = input.systemMd ?? base.systemMd
    if (!systemMd.trim()) return { ok: false, error: '提示词不能为空' }

    const { out, maxTokens } = await composePrepared(store, deps, prepared, systemMd)
    const itemIds = prepared.materials.items.map((item) => item.id)
    return {
      ok: true,
      result: {
        trialId: randomUUID(),
        topicId: input.topicId,
        profileId: input.profileId,
        profileName: base.name,
        profileVersion: base.version,
        trial: {
          fingerprint: createHash('sha256').update(systemMd).digest('hex'),
          draft: systemMd !== base.systemMd,
          model: out.attempt?.model ?? out.model,
          maxTokens,
          itemIds
        },
        markdown: out.markdown,
        model: out.model,
        degraded: out.degraded,
        issues: out.rejection ? [out.rejection, ...out.issues] : out.issues,
        metrics: {
          items: itemIds.length,
          cited: out.rejection ? 0 : out.citedIds.length,
          links: out.linkCheck.total,
          linkRate: Math.round(out.linkCheck.rate * 100),
          sections: out.markdown.split('\n').filter((l) => /^##\s/.test(l)).length,
          chars: out.markdown.length,
          truncated: out.attempt?.reason === 'output-limit' ? 1 : 0
        }
      }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

interface TrialSession {
  evaluation?: Omit<PromptEvaluation, 'rating' | 'createdAt'>
}

/** 每个窗口只有一份待评分预览。界面提交星级和备注，无法篡改版本、候选集或指标。 */
export class TrialRatings {
  private readonly sessions = new WeakMap<object, TrialSession>()

  async run(store: Store, owner: object, deps: DailyDeps, input: PromptTrialInput) {
    // 发起时确定先后。试跑失败时，界面仍展示上次成功的预览。
    const session: TrialSession = { evaluation: this.sessions.get(owner)?.evaluation }
    this.sessions.set(owner, session)
    const res = await dryRunPrompt(store, deps, input)
    if (this.sessions.get(owner) !== session) return { ok: false as const, error: '已有更新的试跑请求' }
    if (!res.ok) return res
    const { trialId, topicId, profileId, profileName, profileVersion, metrics, trial } = res.result
    session.evaluation = { id: trialId, topicId, profileId, profileName, profileVersion, metrics, trial }
    return res
  }

  save(store: Store, owner: object, input: TrialRating) {
    const session = this.sessions.get(owner)
    const evaluation = session?.evaluation
    if (!evaluation || evaluation.id !== input.trialId || !store.topics.get(evaluation.topicId)) {
      return { ok: false, error: '预览已失效，请重新试跑' }
    }
    store.prompts.addEvaluation({
      ...evaluation, rating: input.rating, notes: input.notes, createdAt: Date.now()
    })
    delete session.evaluation
    return { ok: true }
  }
}
