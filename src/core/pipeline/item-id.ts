/** Keep the original article key format. Delimit the new anchor and title
 * so a title prefix cannot be mistaken for part of the anchor. */
import { createHash } from 'node:crypto'
import { canonicalItemUrl, titleKey } from './text'

export function itemId(url: string, title: string): string {
  const link = canonicalItemUrl(url)
  const key = link + (link.includes('#') ? '\0' : '') + titleKey(title)
  return createHash('sha1').update(key, 'utf8').digest('hex').slice(0, 16)
}

/** A page-only report must not overwrite a legacy ID already bound to an entry. */
export function unanchoredId(legacyId: string): string {
  return createHash('sha1').update('page\0' + legacyId).digest('hex').slice(0, 16)
}
