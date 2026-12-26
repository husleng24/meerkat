import { expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { searchEvidence, previewEvidence } from '../src/app/public-evidence'
import { taskCard } from '../scripts/trial/cards'
import { prepareTrial } from '../scripts/trial/seed'
import type { EvidenceRef, ReleaseRecord } from '../src/core/domain/product'

function setup(task = '甲') {
  const store = createMemoryStore()
  onTestFinished(() => store.close())
  const card = taskCard(task)
  const id = prepareTrial(store, card)
  const search = (query = '', offset = 0) => searchEvidence(store, { id, query, offset })!
  const preview = (...items: EvidenceRef[]) => previewEvidence(store, { id, items })
  const text = (...items: EvidenceRef[]) => {
    const answer = preview(...items)
    if (!answer.ok) throw Error(answer.error)
    return answer.text
  }
  let now = card.cutoff
  const record = (records: ReleaseRecord[], warning?: string) =>
    store.stories.recordReleases(card.productId, { records, warning }, ++now, now)
  return { id, store, card, search, preview, text, record }
}

it('只复制 349 的声明和限制，不读取个人条件、上次决定或推进任何状态', () => {
  const { store, id, card, search, text } = setup()
  const before = store.stories.summaries()
  const personal = [vi.spyOn(store.rechecks, 'latest'), vi.spyOn(store.rechecks, 'preference'), vi.spyOn(store.rechecks, 'citations')]
  const page = search('EVENTS')
  expect(page).toMatchObject({ gap: false, hasMore: false, rows: [{ tag: 'v2.1.349', stage: '正式版' }] })
  const copy = text(page.rows[0]!.ref!)
  expect(copy).toContain(card.records[0]!.summary)
  expect(copy).toContain(card.records[0]!.url)
  expect(copy).not.toMatch(/350|351|技能/)
  expect(store.stories.summaries()).toEqual(before)
  for (const read of personal) expect(read).not.toHaveBeenCalled()
  expect(store.rechecks.revision(id)).toBe('0/0')
})

it('空正文可追溯，预发布仍可查，阶段跟随官方记录', () => {
  const { search, text } = setup('乙')
  const rows = search('0.179.0').rows
  expect(rows).toHaveLength(2)
  const selected = rows.find(r => r.stage === '正式版')!
  const copy = text(selected.ref!)
  expect(copy).toContain('正式版')
  expect(copy).toContain('没有功能正文')
  expect(copy).toContain('https://github.com/openai/codex/releases/tag/rust-v0.179.0')
  expect(copy).not.toMatch(/alpha|0\.180|已兼容/)
  expect(search('alpha').rows.map(r => r.stage)).toEqual(['预发布', '预发布'])
})

it('检查定位只返回该版本，不误用同前缀的预发布或正文提及，普通检索仍可模糊查找', () => {
  const { store, id, search } = setup('乙')
  const locate = (query: string) => searchEvidence(store, { id, query, offset: 0, exactTag: true })!
  expect(search('rust-v0.179.0').rows).toHaveLength(2)
  expect(locate('rust-v0.179.0').rows.map(r => r.tag)).toEqual(['rust-v0.179.0'])
  expect(locate('rust-v0.180.0').rows).toEqual([])
  expect(locate('rust-v0.179.0-alpha.5.2').rows.map(r => r.stage)).toEqual(['预发布'])
})

it('选基线和新声明，取消和清空均不混入同批发布或个人推断', () => {
  const { search, text, preview } = setup('丙')
  const [a, b] = ['部分云环境', 'generally'].map(q => search(q).rows[0]!.ref!) as [EvidenceRef, EvidenceRef]
  expect(text(a, b)).toMatch(/347[\s\S]*概述[\s\S]*353[\s\S]*原文/)
  expect(text(b)).not.toMatch(/347|352|非交互|概述/)
  expect(text(b)).toContain('适用范围')
  expect(preview()).toMatchObject({ ok: false })
  expect(preview(b, b)).toMatchObject({ ok: false })
})

it('跨页查找靠后原文，保留命中附近限定，按页限制输出，查询不拼进预览', () => {
  const { search, text, record, card } = setup()
  const rows = Array.from({ length: 17 }, (_, i) => {
    const tag = 'v3.2.' + i
    return { ...card.records[0]!, publishedAt: card.cutoff + i, tag, title: tag, releaseId: String(100 + i),
      url: 'https://github.com/anthropics/claude-code/releases/tag/' + tag,
      summary: '☀️ Release notes.\n'.repeat(300) + '仅限云端。\n工具 A[2] is NOT available offline.\n仍在试用。' + '后文。'.repeat(800) }
  })
  record(rows)
  const page = search('A[2]')
  expect(page.hasMore).toBe(true)
  expect(page.rows).toHaveLength(10)
  expect(JSON.stringify(page).length).toBeLessThan(20000)
  const later = search('工具', 10)
  expect(later.hasMore).toBe(false)
  expect(later.rows).toHaveLength(7)
  expect(new Set([...page.rows, ...later.rows].map(r => r.tag)).size).toBe(17)
  const copy = text(later.rows[0]!.ref!)
  expect(copy.split('\n').findIndex(line => line.includes('A[2]'))).toBeLessThan(12)
  expect(copy).toContain('仅限云端。\n工具 A[2] is NOT available offline.\n仍在试用。')
  expect(copy).toMatch(/节选.*原文/)
  expect(copy.length).toBeLessThan(1400)
  expect(search('PRIVATE_MARKER').rows).toEqual([])
  expect(search('349').rows[0]?.tag).toBe('v2.1.349')
})

it.each([
  ['已撤回', 'This release has been withdrawn.'],
  ['已更正', 'Correction: the original information was inaccurate.']
])('补写和%s使旧选择失效，当前反证可读，旧摘录不能重新选中', (stage, summary) => {
  const { search, preview, record, card } = setup()
  const original = card.records[0]!
  const old = search('349').rows[0]!.ref!
  const edited = { ...original, summary: original.summary + ' Now with examples.' }
  record([edited])
  expect(preview(old)).toMatchObject({ ok: false })
  const current = search('349').rows[0]!.ref!
  expect(preview(current)).toMatchObject({ ok: true })
  record([{ ...edited, summary }])
  expect(preview(current)).toMatchObject({ ok: false })
  const hit = search('349').rows[0]!
  expect(hit.stage).toBe(stage)
  expect(hit.note).toContain(summary.slice(0, -1))
  expect(hit.previous).toContain(edited.summary)
  expect(hit.ref).toBeUndefined()
  // The withdrawal itself may not name the feature users are still looking for.
  expect(search('opt-in beta').rows).toMatchObject([{ stage, ref: undefined }])
})

it('超过预览长度的修订，或另一条发布撤回旧版，都不能复用原选择', () => {
  const { record, search, preview, card } = setup()
  const old = card.records[0]!
  const summary = 'Release details. '.repeat(90)
  record([{ ...old, summary }])
  const original = search('349').rows[0]!.ref!
  record([{ ...old, summary: summary + ' Restricted.' }])
  expect(preview(original).ok).toBe(false)
  const selected = search('349').rows[0]!.ref!
  const follow = { ...card.records[1]!, summary: 'We withdrew v2.1.349.' }
  record([follow])
  expect(preview(selected).ok).toBe(false)
  expect(search('349').rows).toContainEqual(expect.objectContaining({
    stage: '已撤回', tag: old.tag, url: follow.url, ref: undefined
  }))
})

it('来源缺页时保留最后完整核实时间和通用缺口提示，不外带原始错误', () => {
  const { search, text, record, card } = setup()
  const reference = search('349').rows[0]!.ref!
  record([], '503 PRIVATE_MARKER')
  expect(search('NO RESULTS')).toMatchObject({ rows: [], gap: true, verifiedAt: card.cutoff })
  expect(text(reference)).toContain('检查存在缺口')
  expect(text(reference)).not.toContain('PRIVATE_MARKER')
})

it('不接受其他产品、未知标识、伪造位置和不属于官方仓库的记录', () => {
  const { store, id, card, search, preview, record } = setup()
  const ref = search('349').rows[0]!.ref!
  const other = setup('乙')
  expect(other.preview(ref).ok).toBe(false)
  expect(preview({ ...ref, anchor: 4 }).ok).toBe(false)
  expect(preview({ ...ref, releaseId: '123456' }).ok).toBe(false)
  expect(searchEvidence(store, { id: id + 'x', query: '', offset: 0 })).toBeNull()
  record([{ ...card.records[0]!, url: 'https://example.invalid/PRIVATE_MARKER' }])
  expect(search('349').rows).toEqual([])
  expect(preview(ref).ok).toBe(false)
})
