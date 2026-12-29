import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { configureWatch, refreshStories, setStoryStatus, startWatch, storiesToReview } from '../src/app/story-tracking'
import { weeklyReview } from '../src/app/weekly-review'
import { listStoryProgress, topicProgress } from '../src/app/story-progress'
import { runStoriesAfterCollect } from '../src/main/story-runner'
import type { StoryWatch } from '../src/core/domain/types'

const ui = vi.hoisted(() => ({
  notify: vi.fn(), send: vi.fn(), focus: vi.fn(), focused: vi.fn(), click: undefined as undefined | (() => void)
}))
vi.mock('electron', () => ({
  BrowserWindow: {
    getFocusedWindow: ui.focused,
    getAllWindows: () => [{ isDestroyed: () => false, show: vi.fn(), focus: ui.focus, webContents: { send: ui.send } }]
  },
  Notification: class {
    static isSupported() { return true }
    constructor(public options: { title: string; body: string }) {}
    on(_: string, fn: () => void) { ui.click = fn }
    show() { ui.notify(this.options) }
  }
}))
vi.mock('../src/main/log', () => ({ log: vi.fn() }))

const NOW = Date.UTC(2026, 11, 18)
const DAY = 86_400_000
const seed = 'Orbit 计划支持自托管 SAML 登录'
const release = 'Orbit 3.8 自托管正式版已支持 SAML 登录'
const correction = 'Orbit 3.8 官方撤回自托管正式版支持 SAML 的公告'
const condition = { mode: 'condition', condition: '自托管正式版支持 SAML' } as const

function setup(watch: StoryWatch, thread = false) {
  const s = createMemoryStore()
  s.sources.upsert({ id: 's', name: '官方公告', kind: 'rss', enabled: true, tier: 1, bucketHint: 'product', failStreak: 0 })
  s.topics.setSources('ai', ['s'])
  const item = (id: string, title: string, fetchedAt: number) => ({
    id, title, summary: '', sourceId: 's', url: 'https://example.org/' + id,
    bucket: 'product' as const, score: 10, formulaVersion: 1, alsoIn: [], fetchedAt
  })
  s.items.upsertMany([item('base', seed, NOW - DAY)])
  if (thread) s.chat.create({ id: 'thread', title: seed, topicId: 'ai', scope: 'item', itemId: 'base',
    model: 'demo', createdAt: NOW, updatedAt: NOW, archived: false })
  s.stories.create({ id: 'w', title: seed, query: seed, aliases: ['Orbit'], itemId: 'base', topicId: 'ai',
    threadId: thread ? 'thread' : undefined, status: 'active', missCount: 0, watch, createdAt: NOW, updatedAt: NOW })
  s.stories.addItems('w', ['base'], NOW)
  const batch = (t: number, id: string, title: string) => {
    s.items.upsertMany([item(id, title, NOW + t)])
    return { topicId: 'ai', now: NOW + t, itemIds: [id] }
  }
  return { s, batch }
}

describe('有实质进展再提醒', () => {
  beforeEach(() => { vi.clearAllMocks(); ui.click = undefined })

  it('同一主题重复、正式上线、再转载依次保留 0、1、1 条待看，最近检查不能抹掉仍未读的变化', () => {
    const { s, batch } = setup(condition)
    const counts = [seed, release, release].map((title, i) => {
      runStoriesAfterCollect(s, batch(i + 1, 'news-' + i, title))
      const { pending } = topicProgress(listStoryProgress(s), 'ai')
      if (i > 0) expect(pending[0]?.pending[0]?.evidence.title).toBe(release)
      return pending.reduce((sum, row) => sum + row.pendingCount, 0)
    })
    expect(counts).toEqual([0, 1, 1])
    expect(ui.notify).toHaveBeenCalledOnce()
  })

  it('同一话题的预告、测试、转载静默记录，正式发布和撤回分别提醒，事件没有评论串也能收到', () => {
    const { s, batch } = setup(condition)
    for (const [i, title] of [seed, 'Orbit 自托管版开放 SAML 测试', 'Orbit 云端版正式支持 SAML'].entries()) {
      runStoriesAfterCollect(s, batch(i + 1, 'r' + i, title))
    }
    expect(ui.notify).not.toHaveBeenCalled()
    expect(storiesToReview(s, NOW + 4)).toEqual([])
    expect(s.stories.itemIds('w')).toHaveLength(4)
    const news = batch(4, 'new', release)
    runStoriesAfterCollect(s, news)
    expect(ui.notify).toHaveBeenCalledOnce()
    ui.click?.()
    expect(ui.send).toHaveBeenCalledWith('stories:open', 'w')
    expect(s.stories.updates('w')).toMatchObject([{
      kind: 'condition', previous: seed, reason: expect.any(String),
      evidence: { title: release, url: 'https://example.org/new', sourceName: '官方公告' }
    }])
    runStoriesAfterCollect(s, news)
    runStoriesAfterCollect(s, batch(5, 'copy', release))
    expect(ui.notify).toHaveBeenCalledOnce()
    runStoriesAfterCollect(s, batch(6, 'new', correction))
    expect(ui.notify).toHaveBeenCalledTimes(2)
    expect(s.stories.updates('w')).toMatchObject([
      { kind: 'correction', previous: release, evidence: { title: correction } },
      { kind: 'condition', evidence: { title: release } }
    ])
  })

  it('跟踪起始条目原址更新也能识别，同一批次至多一次提醒，重放和暂停不重复', () => {
    const { s, batch } = setup({ mode: 'progress' }, true)
    const news = batch(1, 'base', release)
    batch(1, 'copy', release)
    news.itemIds.push('copy')
    runStoriesAfterCollect(s, news)
    expect(s.chat.messages('thread')).toHaveLength(1)
    expect(s.chat.messages('thread')[0]!.content).toContain(release)
    expect(s.stories.updates('w')).toHaveLength(1)
    runStoriesAfterCollect(s, news)
    setStoryStatus(s, 'w', 'paused')
    runStoriesAfterCollect(s, batch(2, 'other', correction))
    expect(ui.notify).toHaveBeenCalledOnce()
  })

  it('周汇总仅进入对应业务周，之后修改提醒偏好不改变历史记录', () => {
    const { s, batch } = setup({ mode: 'weekly' }, true)
    runStoriesAfterCollect(s, batch(1, 'a', release))
    expect(ui.notify).not.toHaveBeenCalled()
    expect(s.chat.messages('thread')).toHaveLength(0)
    s.stories.update('w', { watch: { mode: 'progress' } })
    expect(weeklyReview(s, NOW + DAY).storyUpdates).toMatchObject([{ storyTitle: seed, evidence: { title: release } }])
    expect(weeklyReview(s, NOW + 8 * DAY).storyUpdates).toEqual([])
  })

  it('证据不足显示覆盖缺口，连续失败不会触发空跑询问，恢复后清除警示', () => {
    const { s } = setup({ mode: 'progress' })
    const gap = { topicId: 'ai', itemIds: [], sourceStats: [{ name: '官方公告', ok: false }] }
    for (let i = 1; i <= 4; i++) runStoriesAfterCollect(s, { ...gap, now: NOW + i })
    expect(s.stories.get('w')?.coverageWarning).toContain('官方公告')
    expect(s.stories.get('w')?.missCount).toBe(0)
    expect(ui.notify).not.toHaveBeenCalled()
    refreshStories(s, { ...gap, now: NOW + 5, sourceStats: [{ name: '官方公告', ok: true }] })
    expect(s.stories.get('w')?.coverageWarning).toBeUndefined()
  })

  it('删除判断后反证模式暂停判断，恢复判断后按当前内容复查，隐私文字不写入系统通知', () => {
    const { s, batch } = setup({ mode: 'counter' })
    const note = 'Orbit 自托管版还不支持 SAML'
    runStoriesAfterCollect(s, batch(1, 'a', 'Orbit 自托管版开放 SAML 测试'))
    expect(s.stories.get('w')?.missCount).toBe(0)
    expect(s.stories.updates('w')).toEqual([])
    s.decisions.upsert({ itemId: 'base', note, createdAt: NOW, updatedAt: NOW + 1 })
    runStoriesAfterCollect(s, batch(2, 'b', release))
    expect(s.stories.updates('w')[0]?.kind).toBe('counter')
    expect(ui.notify).toHaveBeenCalledOnce()
    expect(JSON.stringify(ui.notify.mock.calls)).not.toContain(note)
  })

  it('从中文条目直接开启跟踪，标题从计划变为正式上线时也能提醒', () => {
    const { s, batch } = setup({ mode: 'progress' })
    const start = Date.now()
    const input = batch(start - NOW - 1, 'zh', '星图计划推出离线地图')
    const { storyId } = startWatch(s, { itemId: input.itemIds[0]!, topicId: 'ai', watch: { mode: 'progress' } })
    const change = batch(start - NOW + 1000, 'new', '星图正式上线离线地图')
    runStoriesAfterCollect(s, change)
    expect(s.stories.updates(storyId!)).toMatchObject([{ kind: 'progress' }])
  })

  it('发布新版本后旧版本被撤回，对照旧版本的原始提醒', () => {
    const { s, batch } = setup(condition)
    runStoriesAfterCollect(s, batch(1, 'v38', release))
    runStoriesAfterCollect(s, batch(2, 'v39', release.replace('3.8', '3.9')))
    runStoriesAfterCollect(s, batch(3, 'v38', correction))
    expect(s.stories.updates('w')[0]).toMatchObject({ kind: 'correction', previous: release })
  })

  it('原文撤回后再次转载旧版发布说明，不能把已撤回内容当成新进展', () => {
    const { s, batch } = setup(condition)
    runStoriesAfterCollect(s, batch(1, 'base', release))
    runStoriesAfterCollect(s, batch(2, 'base', correction))
    runStoriesAfterCollect(s, batch(3, 'copy', release))
    expect(s.stories.updates('w').map((u) => u.kind)).toEqual(['correction', 'condition'])
    expect(ui.notify).toHaveBeenCalledTimes(2)
  })

  it('标题相同仅摘要发生变化，进展保留此前摘要以供对照', () => {
    const { s, batch } = setup(condition)
    const title = 'Orbit 3.8 自托管 SAML 登录公告'
    const news = batch(1, 'a', title)
    const entry = s.items.get('a')!
    s.items.upsertMany([{ ...entry, summary: '开放测试' }])
    runStoriesAfterCollect(s, news)
    s.items.upsertMany([{ ...entry, summary: '正式版已支持 SAML', fetchedAt: NOW + 2 }])
    runStoriesAfterCollect(s, { ...news, now: NOW + 2 })
    expect(s.stories.updates('w')[0]?.previous).toContain('开放测试')
    expect(ui.notify.mock.calls.at(-1)?.[0].body).toContain('正式版已支持 SAML')
  })

  it.each([condition, { mode: 'progress' } as const])('先看到撤回时保留原始时间，迟到的旧稿不得倒退 · $mode', (watch) => {
    const { s, batch } = setup(watch)
    for (const [offset, title, published] of [[3, correction, 2], [4, release, 1], [5, release, 1]] as const) {
      const id = 'late' + offset
      const input = batch(offset, id, title)
      s.items.upsertMany([{ ...s.items.get(id)!, publishedAt: NOW + published }])
      refreshStories(s, input)
    }
    expect(s.stories.updates('w').map((u) => u.kind)).toEqual(watch.mode === 'progress' ? ['correction'] : [])
    expect(s.stories.evidence('w').find((e) => e.title === correction)).toMatchObject({
      publishedAt: NOW + 2, observedAt: NOW + 3
    })
  })

  it('未提醒的撤回被旧稿原址覆盖，首次真正恢复时仍能通知', () => {
    const { s, batch } = setup(condition)
    const title = 'Orbit 3.8 自托管 SAML 登录公告'
    for (const [i, summary] of ['官方撤回正式发布公告', '已正式上线', '已重新正式上线'].entries()) {
      const input = batch(i + 1, 'a', title)
      s.items.upsertMany([{ ...s.items.get('a')!, summary, publishedAt: NOW + [2, 1, 3][i]! }])
      refreshStories(s, input)
    }
    expect(s.stories.updates('w')).toMatchObject([
      { at: NOW + 3, kind: 'condition', evidence: { summary: '已重新正式上线' } }
    ])
  })

  it('同轮无发布时间的冲突不能以抓取速度判断先后', () => {
    const { s, batch } = setup(condition)
    batch(1, 'corrected', correction)
    batch(2, 'release', release)
    refreshStories(s, { topicId: 'ai', itemIds: ['corrected', 'release'], now: NOW + 3 })
    expect(s.stories.updates('w')[0]).toMatchObject({ kind: 'correction', evidence: { title: correction } })
  })

  it('转载不能撤销更正，明确恢复之后仍可再次撤回', () => {
    const { s, batch } = setup(condition)
    const restored = 'Orbit 3.8 自托管正式版重新发布，已支持 SAML 登录'
    for (const [i, title] of [release, correction, release, restored, restored, correction].entries()) {
      refreshStories(s, batch(i + 1, 'r' + i, title))
    }
    expect(s.stories.updates('w').map((u) => [u.kind, u.evidence.title])).toEqual([
      ['correction', correction], ['condition', restored], ['correction', correction], ['condition', release]
    ])
  })

  it('原稿发布时间不变，摘要更正和明确恢复都按观测顺序辨认', () => {
    const { s, batch } = setup(condition)
    const title = 'Orbit 3.8 自托管 SAML 登录公告'
    for (const [i, summary] of ['已正式上线', '更正公告，尚未上线', '已重新正式上线'].entries()) {
      const input = batch(i + 1, 'a', title)
      s.items.upsertMany([{ ...s.items.get('a')!, summary, publishedAt: NOW }])
      refreshStories(s, input)
    }
    expect(s.stories.updates('w').map((u) => u.kind)).toEqual(['condition', 'correction', 'condition'])
  })

  it('首发未注明版本不吞掉后续具名版本，各版本转载静默', () => {
    const { s, batch } = setup(condition)
    const versions = ['', '3.8', '3.8', '3.9', '4.0', '3.9']
    for (const [i, version] of versions.entries()) {
      refreshStories(s, batch(i + 1, 'v' + i, release.replace('3.8', version)))
    }
    expect(s.stories.updates('w').map((u) => u.evidence.itemId)).toEqual(['v4', 'v3', 'v1', 'v0'])
  })

  it.each(['Orbit 云端版已支持 SAML 登录', 'Orbit 自托管 SAML 进入公测'])('从不同基线开启跟踪，延期后真正上线只提醒一次 · %s', (initial) => {
    const { s, batch } = setup(condition)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      batch(-1, 'start', initial)
      const result = startWatch(s, { topicId: 'ai', itemId: 'start', watch: condition })
      expect(result.ok).toBe(true)
      for (const [i, title] of ['Orbit 3.8 自托管 SAML 暂缓发布', release, release].entries()) {
        refreshStories(s, batch(i + 1, 'news' + i, title))
      }
      expect(s.stories.updates(result.storyId!)).toMatchObject([
        { kind: 'condition', batchId: NOW + 2, previous: initial, evidence: { title: release } }
      ])
    } finally {
      clock.mockRestore()
      s.close()
    }
  })

  it('保存和编辑都拒绝无法执行的条件，不覆盖有效订阅', () => {
    const { s, batch } = setup(condition)
    const watch = { mode: 'condition', condition: '自托管版尚未支持 SAML' } as const
    batch(1, 'other', seed)
    expect(startWatch(s, { topicId: 'ai', itemId: 'other', watch })).toMatchObject({ ok: false, error: expect.any(String) })
    expect(configureWatch(s, 'w', watch)).toMatchObject({ ok: false, error: expect.any(String) })
    expect(s.stories.get('w')?.watch).toEqual(condition)
  })

  it('原来源不再参与采集时提示缺口，切换提醒方式不能抹掉本轮警告', () => {
    const { s } = setup({ mode: 'progress' })
    s.topics.setSources('ai', [])
    refreshStories(s, { topicId: 'ai', now: NOW + 1, itemIds: [], sourceStats: [{ name: '其他来源', ok: true }] })
    expect(s.stories.get('w')?.coverageWarning).toContain('官方公告')
    configureWatch(s, 'w', { mode: 'weekly' })
    expect(s.stories.get('w')?.coverageWarning).toContain('官方公告')
  })

  it('归档、重新跟踪后不能再启用旧订阅造成双重通知', () => {
    const { s } = setup({ mode: 'progress' })
    setStoryStatus(s, 'w', 'archived')
    const result = startWatch(s, { itemId: 'base', topicId: 'ai', watch: condition })
    expect(setStoryStatus(s, 'w', 'active')).toBeUndefined()
    expect(s.stories.list('active').map((story) => story.id)).toEqual([result.storyId])
  })

  it('公告和更正的发布时间相同，始终展示更正，不能由条目 ID 决定用户看到什么', () => {
    const { s, batch } = setup(condition)
    const releaseBatch = batch(1, 'z-release', release)
    batch(1, 'a-correction', correction)
    releaseBatch.itemIds.push('a-correction')
    runStoriesAfterCollect(s, releaseBatch)
    expect(ui.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: correction }))
    expect(s.stories.updates('w').map((change) => change.kind)).toEqual(['correction', 'condition'])
  })

  it('一个窗口退出时不会破坏其他提醒，已保存的更新仍能通知', () => {
    const { s, batch } = setup({ mode: 'progress' })
    ui.send.mockImplementationOnce(() => { throw new Error('窗口已退出') })
    runStoriesAfterCollect(s, batch(1, 'new', release))
    expect(ui.notify).toHaveBeenCalledOnce()
    expect(s.stories.updates('w')).toHaveLength(1)
  })

  it('前台投递已提交的进展标识，不再弹系统通知', () => {
    const { s, batch } = setup({ mode: 'progress' })
    ui.focused.mockReturnValueOnce({ webContents: { send: ui.send } })
    runStoriesAfterCollect(s, batch(1, 'new', release))
    expect(ui.send).toHaveBeenCalledWith('stories:updated')
    expect(ui.send).toHaveBeenCalledWith('stories:notice', [
      expect.objectContaining({ storyId: 'w', at: NOW + 1, itemId: 'new' })
    ])
    expect(ui.notify).not.toHaveBeenCalled()
  })

  it('同一主题同轮多次实质变化只追加一条评论和一条通知，保留每个变化的证据', () => {
    const { s, batch } = setup({ mode: 'progress' }, true)
    const b = batch(1, 'a', 'Orbit 自托管版开放 SAML 测试')
    batch(1, 'b', release)
    runStoriesAfterCollect(s, { ...b, itemIds: ['b', 'a'] })
    expect(s.stories.updates('w')).toHaveLength(2)
    expect(s.chat.messages('thread')).toHaveLength(1)
    expect(ui.notify).toHaveBeenCalledOnce()
  })

  it('写评论失败时不能吞掉本次提醒，重试仍能成功', () => {
    const { s, batch } = setup(condition, true)
    const news = batch(1, 'a', release)
    vi.spyOn(s.chat, 'addMessage').mockImplementationOnce(() => { throw new Error('写入失败') })
    expect(() => runStoriesAfterCollect(s, news)).toThrow('写入失败')
    expect(s.stories.itemIds('w')).toEqual(['base'])
    expect(s.stories.get('w')?.lastMatchAt).toBeUndefined()
    expect(ui.notify).not.toHaveBeenCalled()
    runStoriesAfterCollect(s, news)
    expect(ui.notify).toHaveBeenCalledOnce()
  })
})
