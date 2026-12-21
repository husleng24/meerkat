/** Most feeds need automatic redirects and decompression. Official repository
 * checks explicitly reject redirects to avoid silently changing the source. */
import { Agent, fetch } from 'undici'
import { setTimeout as sleep } from 'node:timers/promises'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface HttpOptions {
  timeoutMs?: number
  retries?: number
  headers?: Record<string, string>
  /** Cap decoded content even when the server compresses or streams the response. */
  maxBytes?: number
  redirect?: 'follow' | 'error'
  /** Only for sources explicitly configured to skip certificate verification. */
  insecure?: boolean
  signal?: AbortSignal
}

export interface HttpResponse {
  status: number
  body: string
  contentType: string
  link?: string
}

// Reserve a slot before waiting so concurrent feeds on one host cannot all start together.
const HOST_GAP_MS = 1800
const hostNextAt = new Map<string, number>()

async function throttle(url: string, signal?: AbortSignal): Promise<void> {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return
  }
  const now = Date.now()
  const slot = Math.max(now, hostNextAt.get(host) ?? 0)
  hostNextAt.set(host, slot + HOST_GAP_MS)
  const wait = slot - now
  if (wait > 0) await sleep(wait, undefined, { signal })
}

// Keep opt-in insecure requests out of the default connection pool.
const insecureAgent = new Agent({ connect: { rejectUnauthorized: false } })

export async function httpGet(url: string, opts: HttpOptions = {}): Promise<HttpResponse> {
  const timeoutMs = opts.timeoutMs ?? 25_000
  const retries = opts.retries ?? 2
  let lastError = 'unknown'

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    opts.signal?.throwIfAborted()
    await throttle(url, opts.signal)
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
    let delay = 1500 * (attempt + 1)
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: opts.redirect ?? 'follow',
        signal,
        headers: {
          'user-agent': UA,
          'accept-language': 'en-US,en;q=0.9',
          accept: '*/*',
          ...opts.headers
        },
        ...(opts.insecure ? { dispatcher: insecureAgent } : {})
      })

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after') ?? 0)
        delay = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 15_000) : 3000 * (attempt + 1)
      }
      if (!res.ok) {
        await res.body?.cancel()
        throw new Error(`HTTP ${res.status} ${url}`)
      }

      const body = opts.maxBytes === undefined ? await res.text() : await boundedText(res, opts.maxBytes)
      const link = res.headers.get('link')
      return { status: res.status, body, contentType: res.headers.get('content-type') ?? '', ...(link && { link }) }
    } catch (e) {
      opts.signal?.throwIfAborted()
      lastError = e instanceof Error ? e.message : String(e)
      if (attempt < retries) await sleep(delay, undefined, { signal: opts.signal })
    }
  }
  throw new Error(lastError)
}

async function boundedText(response: Awaited<ReturnType<typeof fetch>>, maxBytes: number): Promise<string> {
  if (!response.body) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > maxBytes) throw new Error('响应内容超出大小限制')
    text += decoder.decode(chunk, { stream: true })
  }
  return text + decoder.decode()
}

export async function httpGetJson<T>(url: string, opts: HttpOptions = {}): Promise<T> {
  const res = await httpGet(url, { ...opts, headers: { accept: 'application/json', ...opts.headers } })
  return JSON.parse(res.body) as T
}
