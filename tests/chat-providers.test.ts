import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { createOpenAICompatibleChat } from '../src/adapters/llm/openai-compatible'
import { createAnthropicChat } from '../src/adapters/llm/anthropic'
import { createChatComposer } from '../src/adapters/llm/chat-composer'
import { composeBrief } from '../src/app/compose-brief'
import { DEFAULT_SELECTION_POLICY } from '../src/app/selection-policy'
import { modelsOf } from '../src/core/chat/providers'

/**
 * 协议级测试：起一个本地 HTTP 服务器，让适配器真的发请求，断言 header / body / 解析。
 *
 * 为什么值得这么测：多供应商最容易错的地方是**协议差异**（鉴权头、system 字段、
 * 响应结构），而这些错误在本机没有任何提示——只有用户配置了 key、真的发出去才会 404/400。
 */

let server: Server
let baseUrl = ''
let lastRequest: { url: string; headers: IncomingMessage['headers']; body: any } | null = null
let response: { status: number; body: unknown } = { status: 200, body: {} }

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      try {
        lastRequest = { url: req.url ?? '', headers: req.headers, body: JSON.parse(raw || '{}') }
      } catch {
        lastRequest = { url: req.url ?? '', headers: req.headers, body: raw }
      }
      res.writeHead(response.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(response.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  baseUrl = `http://127.0.0.1:${port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe.each([
  {
    name: 'OpenAI',
    provider: () => createOpenAICompatibleChat({ id: 'openai', apiKey: 'test', baseUrl, models: [] }),
    malformed: [
      { choices: {} },
      { choices: [null] },
      { choices: [{ message: {} }] },
      { choices: [{ message: { content: [] } }] },
      { choices: [{ message: { content: 'ok' }, finish_reason: 0 }] },
      { choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: '12' } }
    ],
    noText: [
      { choices: [] },
      { choices: [{ message: { content: null } }] },
      { choices: [{ message: { tool_calls: [{ type: 'function', id: 'call' }] }, finish_reason: 'tool_calls' }] }
    ],
    empty: { choices: [{ message: { content: null }, finish_reason: 'length' }] },
    partial: { choices: [{ message: { content: '部分' }, finish_reason: 'length' }] },
    finishReason: 'length'
  },
  {
    name: 'Anthropic',
    provider: () => createAnthropicChat({ apiKey: 'test', baseUrl, models: [] }),
    malformed: [
      { content: {} },
      { content: [null] },
      { content: [{ type: 'text' }] },
      { content: [{ type: 'text', text: 'ok' }, { type: 'text', text: {} }] },
      { content: [{ type: 'text', text: 'ok' }], stop_reason: [] },
      { content: [{ type: 'text', text: 'ok' }], usage: { output_tokens: -1 } }
    ],
    noText: [
      { content: [] },
      { content: [{ type: 'text', text: ' ' }] },
      { content: [{ type: 'tool_use', id: 'call' }], stop_reason: 'tool_use' }
    ],
    empty: { content: [], stop_reason: 'max_tokens' },
    partial: { content: [{ type: 'tool_use' }, { type: 'text', text: '部分' }], stop_reason: 'max_tokens' },
    finishReason: 'max_tokens'
  }
])('$name 响应边界', ({ provider, malformed, noText, empty, partial, finishReason }) => {
  const request = { model: 'demo', messages: [] }

  it('无效 JSON 和异常字段均返回受控失败', async () => {
    for (const body of [undefined, null, {}, ...malformed]) {
      response = { status: 200, body }
      await expect(provider().chat(request), JSON.stringify(body)).resolves.toMatchObject({
        ok: false, reason: 'provider-error', detail: expect.any(String)
      })
    }
  })

  it('空数组、无文本和工具调用不被误判为协议错误或正文', async () => {
    for (const body of noText) {
      response = { status: 200, body }
      expect(await provider().chat(request), JSON.stringify(body)).toMatchObject({ ok: false, reason: 'empty-output' })
    }
  })

  it('空正文和部分正文保留各自的截断原因', async () => {
    response = { status: 200, body: empty }
    expect(await provider().chat(request)).toMatchObject({ ok: false, reason: 'empty-output', finishReason })
    response = { status: 200, body: partial }
    expect(await provider().chat(request)).toMatchObject({ ok: true, text: '部分', finishReason })
  })

  it('错误响应不回显供应商返回的私有数据', async () => {
    response = { status: 401, body: { error: { message: 'SERVER_MARKER' } } }
    expect(await provider().chat(request)).toEqual({ ok: false, reason: 'provider-error', detail: 'HTTP 401' })
  })

  it('取消仍可辨认，非字符串错误信息退回 HTTP 状态', async () => {
    response = { status: 401, body: { error: { message: {} } } }
    expect(await provider().chat(request, AbortSignal.abort())).toMatchObject({ ok: false, reason: 'aborted' })
    expect(await provider().chat(request)).toEqual({ ok: false, reason: 'provider-error', detail: 'HTTP 401' })
  })

  it('异常响应经真实成稿路径仅生成本地预览', async () => {
    response = { status: 200, body: null }
    const composer = createChatComposer({ provider: provider(), model: 'demo', systemPrompt: '{topic}' })
    const brief = await composeBrief(composer, [], {
      now: 1, windowHours: 48, dateLabel: '2026-10-01', weekday: '周四', topicName: 'AI',
      policy: DEFAULT_SELECTION_POLICY, sourceStats: []
    })
    expect(brief).toMatchObject({
      kind: 'preview', model: 'none', degraded: true, degradedReason: expect.stringContaining('provider-error')
    })
  })
})

describe('OpenAI 兼容协议（DeepSeek / OpenAI 共用）', () => {
  const provider = () =>
    createOpenAICompatibleChat({
      id: 'deepseek',
      baseUrl,
      apiKey: 'sk-test-key-0123456789',
      models: modelsOf('deepseek')
    })

  it('发到 /chat/completions，用 Bearer 鉴权', async () => {
    response = {
      status: 200,
      body: { choices: [{ message: { content: ' 你好 ' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }
    }
    const r = await provider().chat({
      model: 'deepseek-flash',
      messages: [
        { role: 'system', content: '你是助手' },
        { role: 'user', content: '你好' }
      ],
      temperature: 0.2,
      maxTokens: 123
    })
    expect(lastRequest?.url).toBe('/chat/completions')
    expect(lastRequest?.headers.authorization).toBe('Bearer sk-test-key-0123456789')
    expect(lastRequest?.body).toMatchObject({
      model: 'deepseek-flash',
      temperature: 0.2,
      max_tokens: 123,
      stream: false
    })
    expect(lastRequest?.body.messages).toEqual([
      { role: 'system', content: '你是助手' },
      { role: 'user', content: '你好' }
    ])
    expect(r).toEqual({
      ok: true,
      text: '你好',
      model: 'deepseek-flash',
      usage: { input: 12, output: 3 }
    })
  })

  it('429 归类为限流，400+context 归类为超窗', async () => {
    response = { status: 429, body: {} }
    expect(await provider().chat({ model: 'deepseek-flash', messages: [] })).toEqual({
      ok: false,
      reason: 'rate-limit',
      detail: '模型限流（HTTP 429）'
    })

    response = { status: 400, body: { error: { message: 'maximum context length exceeded' } } }
    const r = await provider().chat({ model: 'deepseek-flash', messages: [] })
    expect(r.ok === false && r.reason).toBe('context-overflow')
  })

  it('空正文不当成功', async () => {
    response = { status: 200, body: { choices: [{ message: { content: '   ' } }] } }
    const r = await provider().chat({ model: 'deepseek-flash', messages: [] })
    expect(r).toEqual({ ok: false, reason: 'empty-output', detail: '模型没有返回正文' })
  })
})

describe('Anthropic Messages 协议', () => {
  const provider = () =>
    createAnthropicChat({ apiKey: 'sk-ant-test-0123456789', baseUrl, models: modelsOf('anthropic') })

  it('发到 /v1/messages，用 x-api-key + anthropic-version，system 提到顶层', async () => {
    response = {
      status: 200,
      body: {
        content: [
          { type: 'text', text: '第一段。' },
          { type: 'text', text: '第二段。' }
        ],
        usage: { input_tokens: 20, output_tokens: 8 }
      }
    }
    const r = await provider().chat({
      model: 'claude-sonnet-4-5',
      messages: [
        { role: 'system', content: '规则一' },
        { role: 'system', content: '规则二' },
        { role: 'user', content: '问题' }
      ],
      maxTokens: 900
    })

    expect(lastRequest?.url).toBe('/v1/messages')
    expect(lastRequest?.headers['x-api-key']).toBe('sk-ant-test-0123456789')
    expect(lastRequest?.headers['anthropic-version']).toBe('2023-06-01')
    // 不能带 Bearer
    expect(lastRequest?.headers.authorization).toBeUndefined()

    expect(lastRequest?.body.system).toBe('规则一\n\n规则二')
    expect(lastRequest?.body.messages).toEqual([{ role: 'user', content: '问题' }])
    expect(lastRequest?.body.max_tokens).toBe(900)

    expect(r).toEqual({
      ok: true,
      text: '第一段。第二段。',
      model: 'claude-sonnet-4-5',
      usage: { input: 20, output: 8 }
    })
  })

  it('相邻同角色消息会合并（Anthropic 要求交替）', async () => {
    response = { status: 200, body: { content: [{ type: 'text', text: 'ok' }] } }
    await provider().chat({
      model: 'claude-sonnet-4-5',
      messages: [
        { role: 'user', content: 'A' },
        { role: 'user', content: 'B' },
        { role: 'assistant', content: 'C' },
        { role: 'user', content: 'D' }
      ]
    })
    expect(lastRequest?.body.messages).toEqual([
      { role: 'user', content: 'A\n\nB' },
      { role: 'assistant', content: 'C' },
      { role: 'user', content: 'D' }
    ])
  })

  it('max_tokens 缺省时会补上（Anthropic 必填）', async () => {
    response = { status: 200, body: { content: [{ type: 'text', text: 'ok' }] } }
    await provider().chat({ model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'hi' }] })
    expect(lastRequest?.body.max_tokens).toBe(4000)
  })

  it('错误响应里带 message 时把它作为 detail', async () => {
    response = { status: 401, body: { error: { message: 'invalid x-api-key' } } }
    expect(await provider().chat({ model: 'claude-sonnet-4-5', messages: [] })).toEqual({
      ok: false,
      reason: 'provider-error',
      detail: 'invalid x-api-key'
    })
  })
})
