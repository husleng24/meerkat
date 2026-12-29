/** 主题排程与全局诊断使用不同的上次运行时间。 */
export function lastRunKey(topicId?: string): string {
  return topicId === undefined ? 'schedule.lastRunAt' : `schedule.lastRunAt.${topicId}`
}

/** 跳过的是排程的触发点，不能当作一次采集成功。 */
export function skippedSlotKey(topicId: string): string {
  return `schedule.skippedSlot.${topicId}`
}

/** A completed collection is independent of the scheduler's last attempted run. */
export function latestCollectionKey(topicId: string): string {
  return `collection.latest.${topicId}`
}
