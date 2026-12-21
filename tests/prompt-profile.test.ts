import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, it, expect } from 'vitest'
import { createMemoryStore, createStore } from '../src/adapters/store-sqlite/store'
import {
  promptTextForTopic,
  promptWarnings,
  renderPromptTemplate,
  saveTopicPrompt
} from '../src/app/prompt-profile'
import type { PromptProfile } from '../src/core/domain/types'

const NOW = Date.now()

function profile(over: Partial<PromptProfile> = {}): PromptProfile {
  return {
    id: 'pp-1',
    name: '时装简报',
    version: 1,
    systemMd: '你是{fashion}主编，主题 {topic}，日期 {date}。\n{editorialFocus}\n三句话速览\n链接必须来自素材',
    createdAt: NOW,
    updatedAt: NOW,
    ...over
  }
}

describe('主题提示词解析', () => {
  it('未绑定主题时用内置模板', () => {
    const store = createMemoryStore()
    const topic = store.topics.get('ai')!
    expect(promptTextForTopic(store, topic, 'BUILTIN')).toBe('BUILTIN')
  })

  it('绑定后使用自定义提示词', () => {
    const store = createMemoryStore()
    const topic = store.topics.get('ai')!
    store.prompts.create(profile())
    store.topics.upsert({ ...topic, promptProfileId: 'pp-1' })
    expect(promptTextForTopic(store, store.topics.get('ai')!, 'BUILTIN')).toContain('{fashion}')
  })
})

describe('按主题保存简报风格', () => {
  const draft = { topicId: 'ai', profileId: 'builtin', profileVersion: 0, systemMd: '正文 {topic}' }

  it('未编辑的内置模板不创建副本，首次保存只改变目标主题，过期草稿不能再次创建', () => {
    const store = createMemoryStore()
    const topic = store.topics.get('ai')!
    store.topics.upsert({ ...topic, id: 'other', name: '其他' })
    expect(saveTopicPrompt(store, draft, draft.systemMd).ok).toBe(false)
    expect(saveTopicPrompt(store, { ...draft, systemMd: '第一行\n第二行' }, '第一行\r\n第二行').ok).toBe(false)
    expect(store.prompts.list()).toEqual([])
    const saved = saveTopicPrompt(store, draft, '默认')
    expect(saved).toMatchObject({ ok: true, profile: { version: 1, name: `${topic.name} 风格` } })
    expect(promptTextForTopic(store, store.topics.get('ai')!, '默认')).toBe(draft.systemMd)
    expect(promptTextForTopic(store, store.topics.get('other')!, '默认')).toBe('默认')
    expect(saveTopicPrompt(store, draft, '默认').ok).toBe(false)
    expect(store.prompts.list()).toHaveLength(1)
  })

  it('导入长主题名时副本可继续编辑，恢复默认后再保存能区分新旧副本', () => {
    const store = createMemoryStore()
    const topic = { ...store.topics.get('ai')!, name: '长主题'.repeat(20) }
    store.topics.upsert(topic)
    expect(saveTopicPrompt(store, draft, '默认').ok).toBe(true)
    store.topics.upsert(topic)
    expect(saveTopicPrompt(store, { ...draft, systemMd: '第二份' }, '默认').ok).toBe(true)
    const profiles = store.prompts.list()
    expect(new Set(profiles.map(p => p.name)).size).toBe(2)
    for (const p of profiles) expect(p.name.length).toBeLessThanOrEqual(40)
  })

  it('共享模板可以另存到当前主题，旧版本和已解除绑定的草稿不能覆盖当前内容', () => {
    const store = createMemoryStore()
    store.prompts.create(profile())
    const topic = { ...store.topics.get('ai')!, promptProfileId: 'pp-1' }
    store.topics.upsert(topic)
    store.topics.upsert({ ...topic, id: 'other', name: '其他' })
    const custom = { ...draft, profileId: 'pp-1', profileVersion: 1 }
    expect(saveTopicPrompt(store, custom, '默认').ok).toBe(true)
    expect(saveTopicPrompt(store, { ...custom, systemMd: '过期' }, '默认').ok).toBe(false)
    const latest = { ...custom, profileVersion: 2, systemMd: '新副本' }
    expect(saveTopicPrompt(store, { ...latest, name: '只看官方发布', saveAs: 'copy' }, '默认'))
      .toMatchObject({ ok: true, profile: { name: '只看官方发布', version: 1 } })
    expect(saveTopicPrompt(store, latest, '默认').ok).toBe(false)
    expect(promptTextForTopic(store, store.topics.get('ai')!, '默认')).toBe('新副本')
    expect(promptTextForTopic(store, store.topics.get('other')!, '默认')).toBe(draft.systemMd)
    expect(store.prompts.versions('pp-1')).toHaveLength(1)
  })
})

describe('版本历史', () => {
  it('正文更新失败时回滚归档，重试后只归档一次并保留该版本实际保存时间', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meerkat-prompt-'))
    const file = join(dir, 'test.db')
    const store = createStore(file)
    const db = new Database(file)
    try {
      const current = profile({ version: 2, createdAt: 100, updatedAt: 200 })
      store.prompts.create(current)
      db.exec(`CREATE TRIGGER fail_prompt BEFORE UPDATE ON prompt_profiles
               BEGIN SELECT RAISE(ABORT, '写入中断'); END`)
      const update = () => store.prompts.update(current.id, { systemMd: '第三版' })
      expect(update).toThrow('写入中断')
      expect(store.prompts.get(current.id)).toEqual(current)
      expect(store.prompts.versions(current.id)).toEqual([])
      db.exec('DROP TRIGGER fail_prompt')
      expect(update()?.version).toBe(3)
      expect(store.prompts.versions(current.id)).toMatchObject([{ version: 2, createdAt: 200 }])
    } finally {
      db.close()
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('保存新版本会归档旧内容，可恢复', () => {
    const store = createMemoryStore()
    store.prompts.create(profile({ systemMd: 'v1' }))
    const updated = store.prompts.update('pp-1', { systemMd: 'v2' })
    expect(updated?.version).toBe(2)
    expect(store.prompts.versions('pp-1')).toEqual([
      expect.objectContaining({ version: 1, systemMd: 'v1' })
    ])
    const restored = store.prompts.restore('pp-1', 1)
    expect(restored?.version).toBe(3)
    expect(restored?.systemMd).toBe('v1')
  })

  it('删除 profile 后主题退回内置模板', () => {
    const store = createMemoryStore()
    const topic = store.topics.get('ai')!
    store.prompts.create(profile())
    store.topics.upsert({ ...topic, promptProfileId: 'pp-1' })
    store.prompts.remove('pp-1')
    expect(store.topics.get('ai')?.promptProfileId).toBeUndefined()
    expect(promptTextForTopic(store, store.topics.get('ai')!, 'BUILTIN')).toBe('BUILTIN')
  })
})

describe('变量与提示', () => {
  it('预览只渲染原模板中的公共变量，保留替换语法、嵌套变量和未知占位符', () => {
    const rendered = renderPromptTemplate('{topic} {topic} {date} {editorialFocus} {targetMin} {unknown} {constructor}', {
      topic: 'R$&D {date}', date: '2026-10-01', weekday: '周四', editorialFocus: '  $$ {weekday}  '
    })
    expect(rendered).toBe('R$&D {date} R$&D {date} 2026-10-01 $$ {weekday} {targetMin} {unknown} {constructor}')
  })

  it('渲染四个变量', () => {
    const out = renderPromptTemplate('{topic} {date} {weekday} {editorialFocus}', {
      topic: '时装',
      date: '2026-11-22',
      weekday: '周日',
      editorialFocus: '关注供应链'
    })
    expect(out).toBe('时装 2026-11-22 周日 关注供应链')
  })

  it('缺少关键占位符会提示', () => {
    const w = promptWarnings('随便写')
    expect(w.join('')).toContain('{topic}')
    expect(w.join('')).toContain('三句话速览')
    expect(promptWarnings('')).toContain('提示词不能为空')
  })
})
