import { renderPromptTemplate } from '../../app/prompt-profile'
import { buildUserPrompt, stripFences } from './compose-prompt'
import { isOutputTruncated, type ComposeInput, type Composer, type ComposeResult } from '../../core/ports/composer'
import type { ChatProvider } from '../../core/ports/chat'

export interface ChatComposerOptions {
  provider: ChatProvider
  model: string
  /** Profile template before substitution. */
  systemPrompt: string
  temperature?: number
  maxTokens?: number
}

export function createChatComposer(opts: ChatComposerOptions): Composer {
  const temperature = opts.temperature ?? 0.55
  const maxTokens = opts.maxTokens ?? 16_000

  return {
    model: opts.model,
    async compose(input: ComposeInput, signal?: AbortSignal): Promise<ComposeResult> {
      const user = buildUserPrompt(input)
      const system = renderPromptTemplate(
        opts.systemPrompt,
        { topic: input.topicName, date: input.dateLabel, weekday: input.weekday, editorialFocus: input.editorialFocus },
        { targetMin: input.targetMin ?? 15, targetMax: input.targetMax ?? 24, bucketList: input.bucketList ?? '' }
      )

      const res = await opts.provider.chat(
        {
          model: opts.model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
          ],
          temperature,
          maxTokens
        },
        signal
      )

      if (!res.ok) {
        if (res.reason !== 'empty-output') return { ok: false, reason: res.reason, detail: res.detail }
        const truncated = isOutputTruncated(res.finishReason)
        return { ok: false, reason: truncated ? 'context-overflow' : 'provider-error', detail: res.detail }
      }

      const markdown = stripFences(res.text)
      if (!markdown) return { ok: false, reason: 'empty-output', detail: '模型没有返回正文' }

      return {
        ok: true,
        markdown,
        usage: res.usage,
        model: res.model,
        ...(res.finishReason ? { finishReason: res.finishReason } : {})
      }
    }
  }
}

/** No configured provider is the only normal aggregation fallback. */
export function createNoopComposer(model = 'none'): Composer {
  return {
    model,
    async compose() {
      return { ok: false, reason: 'no-key', detail: '未配置任何模型 API Key' }
    }
  }
}
