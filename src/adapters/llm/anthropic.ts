import { z } from 'zod'
import type { ChatModelInfo, ChatProvider } from '../../core/ports/chat'
import { postChat, tokenCount } from './chat-http'

export interface AnthropicOptions {
  apiKey: string
  baseUrl?: string
  models: ChatModelInfo[]
  version?: string
}

// Never coerce malformed text into a draft. Non-text blocks have no visible text.
const block = z.union([
  z.object({ type: z.literal('text').optional(), text: z.string() }).transform((item) => item.text),
  z.object({ type: z.string().min(1).refine((type) => type !== 'text') }).transform(() => '')
])
const response = z.object({
  content: z.array(block),
  stop_reason: z.string().nullish(),
  usage: z.object({ input_tokens: tokenCount, output_tokens: tokenCount }).optional()
}).transform(({ content, stop_reason, usage }) => ({
  text: content.join(''),
  finishReason: stop_reason,
  usage: { input: usage?.input_tokens ?? 0, output: usage?.output_tokens ?? 0 }
}))
// A provider can echo prompts or credentials. Only expose a recognized diagnostic.
const errorResponse = z.object({ error: z.object({ message: z.literal('invalid x-api-key') }) })

export function createAnthropicChat(opts: AnthropicOptions): ChatProvider {
  const baseUrl = (opts.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')
  const version = opts.version ?? '2023-06-01'

  return {
    id: 'anthropic',
    listModels: () => opts.models,

    async chat(request, signal) {
      if (!opts.apiKey) return { ok: false, reason: 'provider-error', detail: '未配置 API Key' }

      // Anthropic separates system instructions and expects alternating user/assistant turns.
      const system = request.messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n')
      const merged: Array<{ role: 'user' | 'assistant'; content: string }> = []
      for (const m of request.messages) {
        if (m.role === 'system') continue
        const role = m.role === 'assistant' ? 'assistant' : 'user'
        const last = merged[merged.length - 1]
        if (last && last.role === role) last.content += `\n\n${m.content}`
        else merged.push({ role, content: m.content })
      }

      return postChat({
        url: `${baseUrl}/v1/messages`,
        headers: { 'x-api-key': opts.apiKey, 'anthropic-version': version },
        body: {
          model: request.model,
          max_tokens: request.maxTokens ?? 4_000,
          messages: merged,
          system: system || undefined,
          temperature: request.temperature
        },
        signal,
        response,
        errorDetail: (json) => errorResponse.safeParse(json).data?.error.message
      })
    }
  }
}
