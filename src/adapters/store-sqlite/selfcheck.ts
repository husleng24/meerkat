import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../../core/ports/store'
import { createStore } from './store'

/** A unique directory exercises real file writes and contains SQLite's journal files. */
export function withProbeStore(parent: string, probe: (store: Store) => void): void {
  mkdirSync(parent, { recursive: true })
  const dir = mkdtempSync(join(parent, '.meerkat-selfcheck-'))
  try {
    const store = createStore(join(dir, 'meerkat.db'))
    try {
      probe(store)
    } finally {
      store.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
