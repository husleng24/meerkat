export class ResponseTooLarge extends Error {
  constructor() {
    super('响应内容超出大小限制')
  }
}

/** Count decompressed bytes. Leaving the loop early cancels the fetch stream. */
export async function readBoundedText(body: AsyncIterable<Uint8Array> | null, maxBytes: number): Promise<string> {
  if (!body) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > maxBytes) throw new ResponseTooLarge()
    text += decoder.decode(chunk, { stream: true })
  }
  return text + decoder.decode()
}
