import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import { seedSources } from '../src/app/seed-sources'
import { seedDefaultMembership } from '../src/app/topics'
import { parseTopicPresets, seedTopicPresets } from '../src/app/topic-presets'
import {
  ONBOARDING_DIRECTIONS,
  ONBOARDING_KEY,
  ONBOARDING_VERSION,
  grandfatherOnboarding,
  markOnboardingComplete,
  onboardingSourcePreviews,
  prepareOnboarding,
  onboardingStatus,
  shouldDeferSchedule
} from '../src/app/onboarding'
import type { Brief } from '../src/core/domain/types'

const topicPresets = parseTopicPresets(JSON.parse(readFileSync('resources/topic-presets.json', 'utf8')))

function freshStore(store = createMemoryStore()) {
  seedSources(store, JSON.parse(readFileSync('resources/sources.json', 'utf8')))
  seedDefaultMembership(store)
  seedTopicPresets(store, topicPresets)
  return store
}

describe('首启方向', () => {
  it.each(ONBOARDING_DIRECTIONS)('新库没有历史素材时，$name 仍挂上对应的真实源', (direction) => {
    const store = freshStore()
    const preview = onboardingSourcePreviews(store)[direction.id]!
    expect(preview.count).toBeGreaterThan(0)
    prepareOnboarding(store, direction.id)
    const ids = store.topics.sourceIds(direction.id)
    expect(ids.length).toBe(preview.count)
    expect(preview.examples).toHaveLength(2)
    expect(ids.map((id) => store.sources.get(id)?.name)).toEqual(expect.arrayContaining(preview.examples))
    expect(ids.every((id) => store.sources.get(id)?.enabled)).toBe(true)
    if (direction.id !== 'ai') {
      expect(ids.sort()).toEqual([...direction.sourceIds].sort())
      expect(store.topics.get(direction.id)?.editorialFocus).toBe(direction.editorialFocus)
    }
    store.close()
  })

  it('引导不自动覆盖或创建同名的自建主题', () => {
    const store = freshStore()
    try {
      const direction = ONBOARDING_DIRECTIONS.find((d) => d.id !== 'ai')!
      store.topics.upsert({ ...store.topics.get('ai')!, id: 'custom', name: direction.name })
      expect(() => prepareOnboarding(store, direction.id)).toThrow(/主题.*重复/)
      expect(store.topics.get(direction.id)).toBeUndefined()
      expect(store.topics.sourceIds('custom')).toEqual([])
    } finally {
      store.close()
    }
  })

  it('已配置的主题只统计启用源，保留原归属；空主题按可用预设补齐', () => {
    const store = freshStore()
    const disabled = store.sources.get('openai-blog')!
    store.sources.upsert({ ...disabled, enabled: false })
    store.topics.setSources('ai', [disabled.id, 'hf-blog'])
    expect(onboardingSourcePreviews(store).ai).toEqual({ count: 1, examples: ['Hugging Face'] })
    prepareOnboarding(store, 'ai')
    expect(store.topics.sourceIds('ai').sort()).toEqual(['hf-blog', 'openai-blog'])
    store.topics.setSources('ai', [])
    const { count } = onboardingSourcePreviews(store).ai!
    expect(count).toBeGreaterThan(0)
    prepareOnboarding(store, 'ai')
    expect(store.topics.sourceIds('ai')).toHaveLength(count)
    expect(store.topics.sourceIds('ai')).not.toContain(disabled.id)
    store.close()
  })

  it('没有可用源时不创建空主题，也不标记完成', () => {
    const store = createMemoryStore()
    expect(onboardingSourcePreviews(store).chip).toEqual({ count: 0, examples: [] })
    expect(() => prepareOnboarding(store, 'chip')).toThrow('没有可用源')
    expect(store.topics.get('chip')).toBeUndefined()
    expect(onboardingStatus(store).shouldShow).toBe(true)
    store.close()
  })

  it.each(['chip', 'dev'])('首跑中断后重启，只开启最终确认的 %s 排程', (selected) => {
    const dir = mkdtempSync(join(tmpdir(), 'meerkat-first-run-'))
    const file = join(dir, 'test.db')
    let store = freshStore(createStore(file))
    try {
      prepareOnboarding(store, 'chip')
      expect(store.topics.get('chip')?.enabled).toBe(false)
      store.briefs.save(saveBrief('chip'))
      store.close()
      store = freshStore(createStore(file))
      expect(grandfatherOnboarding(store)).toBe(false)
      expect(shouldDeferSchedule(store)).toBe(true)
      const ids = store.topics.sourceIds('chip')
      prepareOnboarding(store, selected)
      expect(store.topics.get(selected)?.enabled).toBe(false)
      markOnboardingComplete(store, { topicId: selected })
      expect(shouldDeferSchedule(store)).toBe(false)
      expect(store.topics.get(selected)?.enabled).toBe(true)
      expect(store.topics.get('chip')?.enabled).toBe(selected === 'chip')
      expect(store.topics.sourceIds('chip')).toEqual(ids)
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('跳过后所有首跑新建主题仍暂停，预置排程不受影响', () => {
    const store = freshStore()
    const before = store.topics.list()
    prepareOnboarding(store, 'chip')
    prepareOnboarding(store, 'dev')
    markOnboardingComplete(store, { skipped: true })
    expect(store.topics.get('chip')?.enabled).toBe(false)
    expect(store.topics.get('dev')?.enabled).toBe(false)
    for (const topic of before) expect(store.topics.get(topic.id)).toEqual(topic)
    store.close()
  })

  it.each([false, true])('已有主题的开关（%s）、时间和归属原样保留', (enabled) => {
    const store = freshStore()
    const topic = { ...store.topics.get('ai')!, enabled, hour: 12, minute: 34 }
    store.topics.upsert(topic)
    store.topics.setSources('ai', ['hf-blog'])
    prepareOnboarding(store, 'chip')
    prepareOnboarding(store, 'ai')
    markOnboardingComplete(store, { topicId: 'ai' })
    expect(store.topics.get('ai')).toEqual(topic)
    expect(store.topics.sourceIds('ai')).toEqual(['hf-blog'])
    expect(store.topics.get('chip')?.enabled).toBe(false)
    store.close()
  })
})

function saveBrief(topicId = 'ai'): Brief {
  return {
    id: 'b1',
    date: '2026-11-22',
    topicId,
    markdown: '# 今天的简报',
    model: 'test',
    tokensIn: 0,
    tokensOut: 0,
    createdAt: Date.now()
  }
}

describe('首启判定', () => {
  it('新库显示引导', () => {
    const store = createMemoryStore()
    const status = onboardingStatus(store)
    expect(status.shouldShow).toBe(true)
    expect(status.version).toBe(ONBOARDING_VERSION)
    expect(status.completedVersion).toBe(0)
    expect(status.grandfathered).toBe(false)
    expect(shouldDeferSchedule(store)).toBe(true)
    store.close()
  })

  it('完成或跳过后不再显示，并且定时器恢复', () => {
    const store = createMemoryStore()
    markOnboardingComplete(store, { skipped: true })
    const status = onboardingStatus(store)
    expect(status.shouldShow).toBe(false)
    expect(status.completedVersion).toBe(ONBOARDING_VERSION)
    expect(shouldDeferSchedule(store)).toBe(false)
    expect(store.settings.get<{ skipped?: boolean }>(ONBOARDING_KEY)?.skipped).toBe(true)
    store.close()
  })

  it('版本号落后于当前引导时重新显示', () => {
    const store = createMemoryStore()
    store.settings.set(ONBOARDING_KEY, { version: 0, at: Date.now() })
    expect(onboardingStatus(store).shouldShow).toBe(true)
    store.close()
  })

  it('损坏的标记按未完成处理，不抛异常', () => {
    const store = createMemoryStore()
    store.settings.set(ONBOARDING_KEY, 'not-an-object')
    expect(onboardingStatus(store).shouldShow).toBe(true)
    store.close()
  })
})

describe('老用户 grandfather', () => {
  it('有简报的老库补标记并放行', () => {
    const store = createMemoryStore()
    store.briefs.save(saveBrief())
    expect(onboardingStatus(store).shouldShow).toBe(false)
    expect(onboardingStatus(store).grandfathered).toBe(true)

    expect(grandfatherOnboarding(store)).toBe(true)
    expect(store.settings.get<{ grandfathered?: boolean }>(ONBOARDING_KEY)?.grandfathered).toBe(true)
    expect(onboardingStatus(store).shouldShow).toBe(false)
    expect(shouldDeferSchedule(store)).toBe(false)
    // 第二次不重复写
    expect(grandfatherOnboarding(store)).toBe(false)
    store.close()
  })

  it('没有使用痕迹的新库不补标记', () => {
    const store = createMemoryStore()
    expect(grandfatherOnboarding(store)).toBe(false)
    expect(store.settings.get(ONBOARDING_KEY)).toBeUndefined()
    expect(onboardingStatus(store).shouldShow).toBe(true)
    store.close()
  })

  it('已经有引导标记时 grandfather 不覆盖它', () => {
    const store = createMemoryStore()
    markOnboardingComplete(store)
    store.briefs.save(saveBrief())
    expect(grandfatherOnboarding(store)).toBe(false)
    expect(onboardingStatus(store).completedVersion).toBe(ONBOARDING_VERSION)
    store.close()
  })
})
