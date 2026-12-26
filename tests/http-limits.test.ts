import { createServer, type ServerResponse } from 'node:http'
import { gzipSync } from 'node:zlib'
import * as undici from 'undici'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { createOpenAICompatibleChat } from '../src/adapters/llm/openai-compatible'
import { rssFetcher } from '../src/adapters/sources/rss'
import { httpGet, httpGetJson } from '../src/adapters/http/client'

vi.mock('undici', async importOriginal => {
  const client = await importOriginal<typeof import('undici')>()
  return { ...client, fetch: vi.fn(client.fetch) }
})

let fixtureTime = Date.now()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function listen(reply: (res: ServerResponse) => void) {
  // A new loopback server should not wait on the previous fixture's host reservation.
  fixtureTime += 5_000
  vi.setSystemTime(fixtureTime)
  const server = createServer((req, res) => {
    req.resume()
    reply(res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(async () => {
    const closed = new Promise<void>(resolve => server.close(() => resolve()))
    server.closeAllConnections()
    await closed
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('本地服务启动失败')
  return 'http://127.0.0.1:' + address.port
}

const provider = (baseUrl: string) => createOpenAICompatibleChat({ id: 'test', apiKey: 'test', baseUrl, models: [] })
const request = { model: 'test', messages: [] }

it.each(['发出前', '等待响应头', '读取正文'])('模型请求%s，取消和总时限独立生效并关闭连接', async phase => {
  for (const abort of ['取消', '超时']) {
    const received = Promise.withResolvers<void>()
    const closed = Promise.withResolvers<void>()
    const url = await listen(res => {
      res.on('close', closed.resolve)
      if (phase === '读取正文') res.write('{"choices":[')
      received.resolve()
    })
    const user = new AbortController()
    const timer = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
    const network = vi.spyOn(globalThis, 'fetch')
    const stop = () => abort === '取消' ? user.abort() : timer.abort(new DOMException('超时', 'TimeoutError'))
    if (phase === '发出前') stop()
    const result = provider(url).chat(request, user.signal)
    try {
      if (phase === '发出前') {
        expect(network).not.toHaveBeenCalled()
      } else {
        await received.promise
        if (phase === '读取正文') {
          const res = await network.mock.results[0]!.value as Response
          await vi.waitFor(() => expect(res.bodyUsed).toBe(true))
        }
        expect(timeout).toHaveBeenCalledWith(180_000)
        stop()
      }
      expect(await result).toMatchObject(abort === '取消'
        ? { ok: false, reason: 'aborted', detail: '已取消' }
        : { ok: false, reason: 'timeout', detail: expect.stringContaining('超时') })
      if (phase !== '发出前') await closed.promise
    } finally {
      user.abort()
      timeout.mockRestore()
      network.mockRestore()
    }
  }
})

it('常规订阅按解压后的字节数拒绝过大的分块正文，且不重试', async () => {
  let requests = 0
  const data = gzipSync('<rss><channel><title>' + 'a'.repeat(12 * 1024 * 1024) + '</title></channel></rss>')
  const url = await listen(res => {
    requests++
    res.writeHead(200, { 'content-encoding': 'gzip' })
    res.write(data.subarray(0, 8))
    res.end(data.subarray(8))
  })
  const result = await rssFetcher.fetch({
    id: 'rss', name: '源', kind: 'rss', tier: 1, bucketHint: 'product', url, enabled: true, failStreak: 0
  }, { now: Date.now(), windowHours: 48 })
  expect(result).toMatchObject({ ok: false, error: expect.stringContaining('响应内容超出大小限制') })
  expect(requests).toBe(1)
})

it('模型无长度头时仍限制解压后的正文，下一次正常请求可用', async () => {
  let requests = 0
  const url = await listen(res => {
    requests++
    const text = requests === 1 ? 'a'.repeat(2 * 1024 * 1024) : '成功'
    const data = gzipSync(JSON.stringify({ choices: [{ message: { content: text } }] }))
    res.writeHead(200, { 'content-encoding': 'gzip' })
    res.write(data.subarray(0, 8))
    res.end(data.subarray(8))
  })
  expect(await provider(url).chat(request)).toMatchObject({
    ok: false, reason: 'response-too-large', detail: expect.stringContaining('大小限制')
  })
  expect(await provider(url).chat(request)).toMatchObject({ ok: true, text: '成功' })
})

it('来源请求超时，保留调用者的取消能力', async () => {
  const timer = new AbortController()
  const user = new AbortController()
  const url = await listen(res => {
    res.write('部分内容')
    timer.abort(new DOMException('timeout', 'TimeoutError'))
  })
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
  await expect(httpGet(url, { signal: user.signal, retries: 0 })).rejects.toThrow('超时')
  expect(timeout).toHaveBeenCalledWith(25_000)
  expect(user.signal.aborted).toBe(false)
})

it('模型连接错误不会把底层异常携带的地址或请求凭据交给用户', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('https://test.invalid/private?token=secret'))
  expect(await provider('https://test.invalid').chat(request)).toEqual({
    ok: false, reason: 'provider-error', detail: '模型服务请求失败'
  })
})

it('来源返回无效 JSON 时错误中不暴露响应片段', async () => {
  const url = await listen(res => res.end('PRIVATE_MARKER'))
  await expect(httpGetJson(url)).rejects.toThrow('来源响应不是有效 JSON')
})

it('来源在请求前、等响应头和读取中都受超时及用户取消控制，关闭连接且不混淆原因', async () => {
  for (const phase of ['发出前', '等待响应头', '读取正文']) {
    for (const cause of ['取消', '超时']) {
      const received = Promise.withResolvers<void>()
      const closed = Promise.withResolvers<void>()
      const url = await listen(res => {
        res.on('close', closed.resolve)
        if (phase === '读取正文') res.write('未读完的正文')
        received.resolve()
      })
      const user = new AbortController()
      const timer = new AbortController()
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
      const network = vi.mocked(undici.fetch).mockClear()
      const stop = () => cause === '取消' ? user.abort() : timer.abort(new DOMException('超时', 'TimeoutError'))
      if (phase === '发出前') stop()
      const request = httpGet(url, { signal: user.signal, retries: 0 })
      const result = cause === '取消'
        ? expect(request).rejects.toMatchObject({ name: 'AbortError' })
        : expect(request).rejects.toThrow('来源请求超时')
      try {
        if (phase !== '发出前') {
          await received.promise
          if (phase === '读取正文') {
            const response = await network.mock.results[0]!.value as undici.Response
            await vi.waitFor(() => expect(response.bodyUsed).toBe(true))
          }
          stop()
        }
        await result
        expect(network).toHaveBeenCalledTimes(phase === '发出前' ? 0 : 1)
        expect(user.signal.aborted).toBe(cause === '取消')
        if (phase !== '发出前') await closed.promise
      } finally {
        user.abort()
        timeout.mockRestore()
        network.mockClear()
      }
    }
  }
})
