import { z } from 'zod'
import type { ChatResult } from '../../core/ports/chat'
import { DRAFT_FAILURE_LABEL } from '../../core/domain/types'
import { readBoundedText, ResponseTooLarge } from '../http/response'

// 32k visible tokens fit with ample headroom for JSON escapes and usage metadata.
const MODEL_MAX_BYTES = 2 * 1024 * 1024

export const tokenCount = z.int().nonnegative().optional()

interface ChatPost {
  url: string
  headers: Record<string, string>
  body: { model: string; [key: string]: unknown }
  signal?: AbortSignal
  response: z.ZodType<{
    text: string
    finishReason?: string | null
    usage: { input: number; output: number }
  }>
  errorDetail?: (json: unknown) => string | undefined
}

/** Both protocols share transport and failure semantics. Each schema emits validated text and usage. */
export async function postChat({ url, headers, body, signal, response, errorDetail }: ChatPost): Promise<ChatResult> {
  let res: Response
  let raw: string
  const deadline = AbortSignal.timeout(180_000)
  const request = signal ? AbortSignal.any([signal, deadline]) : deadline
  try {
    request.throwIfAborted()
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: request
    })
    raw = await readBoundedText(res.body, MODEL_MAX_BYTES)
    request.throwIfAborted()
  } catch (error) {
    if (deadline.aborted && request.reason === deadline.reason) {
      return { ok: false, reason: 'timeout', detail: DRAFT_FAILURE_LABEL.timeout }
    }
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      return { ok: false, reason: 'aborted', detail: '已取消' }
    }
    if (error instanceof ResponseTooLarge) {
      return { ok: false, reason: 'response-too-large', detail: DRAFT_FAILURE_LABEL['response-too-large'] }
    }
    return { ok: false, reason: 'provider-error', detail: DRAFT_FAILURE_LABEL['provider-error'] }
  }

  if (res.status === 429) return { ok: false, reason: 'rate-limit', detail: '模型限流（HTTP 429）' }
  if (res.status === 400 && /context|too long|maximum/i.test(raw)) {
    return { ok: false, reason: 'context-overflow', detail: '上下文超出模型窗口' }
  }

  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'provider-error', detail: res.ok ? '响应不是合法 JSON' : `HTTP ${res.status}` }
  }
  if (!res.ok) {
    return { ok: false, reason: 'provider-error', detail: errorDetail?.(json) ?? `HTTP ${res.status}` }
  }
  const parsed = response.safeParse(json)
  if (!parsed.success) return { ok: false, reason: 'provider-error', detail: '模型响应格式异常' }

  const { text, finishReason, usage } = parsed.data
  const stop = finishReason ? { finishReason } : {}
  const content = text.trim()
  if (!content) return { ok: false, reason: 'empty-output', detail: '模型没有返回正文', ...stop }
  return { ok: true, text: content, model: body.model, usage, ...stop }
}
