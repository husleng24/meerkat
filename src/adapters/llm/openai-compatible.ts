import { z } from 'zod'
import type { ChatModelInfo, ChatProvider } from '../../core/ports/chat'
import { postChat, tokenCount } from './chat-http'

export interface OpenAICompatibleOptions {
  id: string
  baseUrl: string
  apiKey: string
  models: ChatModelInfo[]
}

// Tool-only turns may omit content. A bare message object is not a valid turn.
const message = z.object({
  content: z.string().nullish(),
  tool_calls: z.array(z.object({})).nullish()
}).refine((value) => value.content !== undefined || !!value.tool_calls?.length)

const response = z.object({
  choices: z.array(z.object({
    message,
    finish_reason: z.string().nullish()
  })),
  usage: z.object({ prompt_tokens: tokenCount, completion_tokens: tokenCount }).optional()
}).transform(({ choices, usage }) => ({
  text: choices[0]?.message.content ?? '',
  finishReason: choices[0]?.finish_reason,
  usage: { input: usage?.prompt_tokens ?? 0, output: usage?.completion_tokens ?? 0 }
}))

export function createOpenAICompatibleChat(opts: OpenAICompatibleOptions): ChatProvider {
  const baseUrl = opts.baseUrl.replace(/\/$/, '')

  return {
    id: opts.id,
    listModels: () => opts.models,

    async chat(request, signal) {
      if (!opts.apiKey) return { ok: false, reason: 'provider-error', detail: '未配置 API Key' }
      return postChat({
        url: `${baseUrl}/chat/completions`,
        headers: { authorization: `Bearer ${opts.apiKey}` },
        body: {
          model: request.model,
          messages: request.messages.map(({ role, content }) => ({ role, content })),
          temperature: request.temperature ?? 0.4,
          max_tokens: request.maxTokens ?? 4_000,
          stream: false
        },
        signal,
        response
      })
    }
  }
}
