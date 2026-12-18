/** Match English words and Chinese bigrams. Ignore frequent terms with little identifying value. */
const STOP = new Set([
  'http', 'https', 'www', 'com', 'org', 'net', 'rss', 'feed', 'xml', 'html',
  'news', 'blog', 'the', 'and', 'for', 'with',
  '发布', '模型', '我们', '一个', '这个', '可以', '如何', '什么', '今天'
])

export function tokenize(text: string): Set<string> {
  const out = new Set<string>()
  const lower = text.toLowerCase()
  for (const m of lower.matchAll(/[a-z0-9]+/g)) {
    const t = m[0]
    // Keep two-character names such as AI and 5G.
    if (t.length >= 2 && !STOP.has(t)) out.add(t)
  }
  const seq = (lower.match(/[\u4e00-\u9fa5]+/g) ?? []).join('')
  for (let i = 0; i + 2 <= seq.length; i++) {
    const t = seq.slice(i, i + 2)
    if (!STOP.has(t)) out.add(t)
  }
  return out
}

export function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0
  for (const t of a) if (b.has(t)) n += 1
  return n
}
