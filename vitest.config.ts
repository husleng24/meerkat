import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  test: {
    alias: { electron: resolve('tests/no-electron-runtime.ts') },
    // Windows CI is slow at building historical SQLite schemas; leave headroom
    // for migration tests without weakening their assertions.
    testTimeout: 30_000
  }
})
