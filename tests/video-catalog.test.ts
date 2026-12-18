import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import * as youtube from '../src/adapters/youtube/creator'
import { VideoCatalog } from '../src/main/video-catalog'

const creator = { id: 'local', channelId: 'ca', name: '博主甲', createdAt: 1, updatedAt: 1 }
const video = { videoId: 'ca001', title: '原始标题', url: 'https://youtube.com/watch?v=ca001' }
const pair = { creatorId: creator.id, videoId: video.videoId }

afterEach(() => vi.restoreAllMocks())

describe('主进程视频归属', () => {
  it('同一博主的旧请求迟到，不能撤销最新列表的有效归属', async () => {
    const store = createMemoryStore()
    store.videos.upsertCreator(creator)
    const catalog = new VideoCatalog()
    const pending = Promise.withResolvers<youtube.CreatorVideo[]>()
    vi.spyOn(youtube, 'fetchCreatorVideos')
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce([video])
    const oldRequest = catalog.list(store.videos, creator)
    const latest = await catalog.list(store.videos, creator)
    const oldId = 'ca000'
    pending.resolve([{ ...video, videoId: oldId }])
    expect(await oldRequest).toMatchObject({ ok: false })
    expect(latest.videos).toMatchObject([{ creatorId: creator.id, videoId: video.videoId }])
    expect(catalog.select(store.videos, pair)).toMatchObject({ ok: true, video })
    expect(catalog.select(store.videos, { ...pair, videoId: oldId })).toMatchObject({ ok: false })
    store.close()
  })

  it('新增时复用已获取列表，渲染端改标题不影响生成，移除或更换频道后旧列表失效', async () => {
    const store = createMemoryStore()
    store.videos.upsertCreator(creator)
    const catalog = new VideoCatalog()
    const fetch = vi.spyOn(youtube, 'fetchCreatorVideos').mockResolvedValue([])
    const result = await catalog.list(store.videos, creator, [video])
    expect(fetch).not.toHaveBeenCalled()
    result.videos![0]!.title = '界面改写的标题'
    expect(catalog.select(store.videos, pair)).toMatchObject({ ok: true, video: { title: '原始标题' } })
    store.videos.upsertCreator({ ...creator, channelId: 'cb' })
    expect(catalog.select(store.videos, pair)).toMatchObject({ ok: false })
    catalog.forget(creator.id)
    store.videos.upsertCreator(creator)
    expect(catalog.select(store.videos, pair)).toMatchObject({ ok: false })
    store.close()
  })
})
