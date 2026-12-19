/** Scan a brief once, leaving sentence punctuation outside the URL. Only a
 * closed Markdown link supplies a label and can become a card citation. */
export function replaceLinks(
  text: string,
  replace: (url: string, label?: string) => string | undefined
): string {
  const start = /(?:\[([^\[\]\n]*)\]\()?https?:\/\//gi
  let body = ''
  let copied = 0
  let match
  while ((match = start.exec(text))) {
    const label = match[1]
    const from = label === undefined ? match.index : match.index + label.length + 3
    let depth = 0
    let end = start.lastIndex
    while (end < text.length) {
      const char = text[end]!
      if (/\s/.test(char) || (label === undefined && /[\]}>"，。；：、）】]/.test(char))) break
      if (char === '(') depth++
      if (char === ')') {
        if (!depth) break
        depth--
      }
      end++
    }
    const closed = label !== undefined && text[end] === ')'
    const raw = text.slice(from, end)
    const url = closed ? raw : raw.replace(/[.,;:]+$/, '')
    start.lastIndex = closed ? end + 1 : from + url.length
    const replacement = replace(url, closed ? label : undefined)
    if (replacement === undefined) continue
    body += text.slice(copied, closed ? match.index : from) + replacement
    copied = start.lastIndex
  }
  return body + text.slice(copied)
}
