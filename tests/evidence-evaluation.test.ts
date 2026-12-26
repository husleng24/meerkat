import { expect, it } from 'vitest'
import { evaluateEvidence } from '../scripts/evaluate-evidence'

it('固定跟踪及引用样本逐项校验，独立保留正例、静默和转载分母', async () => {
  const { watches, drafts, metrics } = await evaluateEvidence()
  expect(watches.filter(row => !row.passed)).toEqual([])
  expect(drafts.filter(row => !row.passed)).toEqual([])
  expect(metrics).toEqual({
    observations: 24, expectedAlerts: 5, hits: 5, falsePositives: 0, misses: 0,
    repeats: 7, duplicates: 0, drafts: 8, inputCards: 13, missing: 5, acceptedCards: 4, acceptedMissing: 0
  })
})
