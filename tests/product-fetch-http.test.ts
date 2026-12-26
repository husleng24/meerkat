import { expect, it, vi } from 'vitest'
import { fetch } from 'undici'
import { httpGet } from '../src/adapters/http/client'

vi.mock('undici', () => ({ fetch: vi.fn(), Agent: class {} }))

it('按解压后的字节数限制响应，保留跨块字符和分页提示', async () => {
  const bytes = new TextEncoder().encode('正式')
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 2))
      controller.enqueue(bytes.slice(2))
      controller.close()
    }
  })
  const link = '<https://example.org/releases?page=2>; rel="next"'
  vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { headers: { link } }) as never)
  const result = await httpGet('https://pages.example.org/releases', { maxBytes: 6, redirect: 'error' })
  expect(result).toMatchObject({ body: '正式', link })
  expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'error' }))
})

it('响应过大时取消剩余内容，不能按空页继续', async () => {
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(10)) },
    cancel
  })
  vi.mocked(fetch).mockResolvedValueOnce(new Response(body) as never)
  await expect(httpGet('https://oversize.example.org/releases', { maxBytes: 5, retries: 0 }))
    .rejects.toThrow('响应内容超出大小限制')
  expect(cancel).toHaveBeenCalledOnce()
})

it('来源错误保留 HTTP 状态，不带回路径、正文或连接库错误', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('回显', { status: 401 }) as never)
  await expect(httpGet('https://status.example.org/private?id=key', { retries: 0 }))
    .rejects.toThrow(/^HTTP 401$/)
  vi.mocked(fetch).mockRejectedValueOnce(new Error('https://failed.example.org/private'))
  await expect(httpGet('https://failed.example.org/private', { retries: 0 }))
    .rejects.toThrow(/^来源连接失败$/)
})
