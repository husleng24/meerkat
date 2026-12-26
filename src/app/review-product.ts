import { createHash } from 'node:crypto'
import { numericVersion, type ProductAction } from '../core/domain/recheck'
import type { Store } from '../core/ports/store'
import { recheckEvidence, type ReviewCommand } from './product-recheck'

export function productRecheck(store: Store, id: string) {
  const evidence = recheckEvidence(store, id)
  if (!evidence) return null
  const token = createHash('sha256').update(JSON.stringify([store.rechecks.revision(id), evidence])).digest('hex')
  return { ...evidence, token }
}

export function reviewProduct(store: Store, input: ReviewCommand, now = Date.now()): { ok: boolean; error?: string } {
  return store.transaction(() => {
    const view = productRecheck(store, input.id)
    if (!view || view.token !== input.token) return { ok: false, error: '依据或选择已变化，请刷新后重新核对。' }
    if ('preference' in input) {
      const p = input.preference
      if (p.version && !numericVersion(p.version)) return { ok: false, error: '请填写数字版本，例如 2.1.349。' }
      if (p.condition === 'custom' && !p.requirement) return { ok: false, error: '请填写重测条件。' }
      if (view.product !== 'claude-code' && p.condition.startsWith('mcp-')) return { ok: false, error: '该条件仅适用于 Claude Code。' }
      store.rechecks.configure(input.id, p)
    } else {
      const selected = view.choices.find(row => row.releaseId === input.releaseId)
      if (input.releaseId !== undefined && !selected) return { ok: false, error: '所选原文已不可用，请重新核对。' }
      const sources = [...view.sources]
      if (selected && !sources.some(s => s.url === selected.url)) sources.push({ tag: selected.tag, url: selected.url })
      if (!sources.length) return { ok: false, error: '暂无可供复核的官方证据。' }
      const action: ProductAction = {
        storyId: input.id, productId: view.product, at: now, disposition: input.disposition, note: input.note,
        preference: view.preference, assessment: view.assessment, sources, throughBatchId: view.throughBatchId,
        basis: selected ? { ...selected, manual: true } : view.basis
      }
      store.rechecks.record(action)
    }
    return { ok: true }
  })
}
