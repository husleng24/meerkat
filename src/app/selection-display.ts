/** Preserve the original address and version fragment, or omit an unsafe link. */
export function replayLink(url: string): string {
  if (!url || url.length > 2048 || !/^https?:\/\//i.test(url) || /[\u0000-\u001f\u007f]/.test(url)) return ''
  try {
    const address = new URL(url)
    return address.username || address.password ? '' : url
  } catch {
    return ''
  }
}

export const REPLAY_PAGE_SIZE = 10

/** Apply limits at the page boundary so searches still use the complete labels. */
export function replayLabel(value: string, max: number): string {
  return value.length > max ? value.slice(0, max - 1) + '…' : value
}
