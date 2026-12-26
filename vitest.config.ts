import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Windows CI is slow at building historical SQLite schemas; leave headroom
    // for migration tests without weakening their assertions.
    testTimeout: 30_000
  }
})
