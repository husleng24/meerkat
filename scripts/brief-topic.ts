import type { Topic } from '../src/core/domain/types'

/** The read and write commands must agree on the default and the meaning of a name. */
export function resolveTopic(topics: Topic[], raw: string | undefined): Topic {
  if (raw === undefined) {
    if (!topics[0]) throw new Error('库里没有主题')
    return topics[0]
  }
  const byId = topics.find((topic) => topic.id === raw)
  if (byId) return byId
  const matches = topics.filter((topic) => topic.name === raw)
  if (matches.length > 1) throw new Error(`主题名称重复，请指定主题 ID：${raw}`)
  if (!matches[0]) throw new Error(`主题不存在：${raw}`)
  return matches[0]
}
