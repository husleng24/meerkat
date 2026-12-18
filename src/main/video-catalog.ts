import { fetchCreatorVideos, type CreatorVideo } from '../adapters/youtube/creator'
import type { VideoCreator } from '../core/domain/types'
import type { VideoStore } from '../core/ports/store'

/** 每位博主只保留最新一批视频。生成时从主进程的列表还原标题、地址和归属。 */
export class VideoCatalog {
  private readonly lists = new Map<string, { channelId: string; videos: CreatorVideo[] }>()

  forget(creatorId: string): void {
    this.lists.delete(creatorId)
  }

  async list(store: VideoStore, creator: VideoCreator, loaded?: CreatorVideo[]) {
    const batch = { channelId: creator.channelId, videos: [] as CreatorVideo[] }
    this.lists.set(creator.id, batch)
    batch.videos = loaded ?? await fetchCreatorVideos(creator.channelId)
    if (this.lists.get(creator.id) !== batch) return { ok: false, error: '视频列表已过期' }

    const reports = new Set(store.listReports(creator.id).map((report) => report.videoId))
    return {
      ok: true,
      creator,
      videos: batch.videos.map((video) => ({
        ...video, creatorId: creator.id, hasReport: reports.has(video.videoId)
      }))
    }
  }

  select(store: VideoStore, { creatorId, videoId }: { creatorId: string; videoId: string }) {
    const creator = store.getCreator(creatorId)
    if (!creator) return { ok: false as const, error: '博主不存在' }
    const batch = this.lists.get(creatorId)
    const video = batch?.videos.find((v) => v.videoId === videoId)
    if (!video || batch?.channelId !== creator.channelId) {
      return { ok: false as const, error: '视频归属无法确认，请重新加载博主列表' }
    }
    const cached = store.getReport(videoId)
    if (cached && cached.creatorId !== creatorId) {
      return { ok: false as const, error: '已有解读的博主归属与当前视频不符' }
    }
    return { ok: true as const, creator, video, cached }
  }
}
