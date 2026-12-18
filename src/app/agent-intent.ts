/** Only explicit commands can change a subscription. */
export type AgentIntent = 'track' | 'untrack' | 'timeline' | 'ask'

const TRACK = /(?:持续)?(?:跟踪|追踪|盯着|关注|留意|跟进)|持续看着|有(?:实质)?进展再(?:告诉|提醒|通知)我/
const COMMAND_PREFIX = /^(?:请|麻烦|帮我|给我|为我|这件事|这条新闻|这个事件|后续|继续|先|再|[，,\s])*/
const CANCEL = /^(?:别|不要|停止|取消|不用|关闭|结束)(?:再)?\s*(?:帮我|开启|启用)?\s*/
const ENABLE = /^(?:开启|启用|打开|设置)\s*/
const QUOTED = /^(?:“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|'[^']*'|`[^`]*`)$/
const TARGET = /^(?:一下)?(?:这件事|这条新闻|这个事件|这条消息|此事|它)?$/
const TIMELINE = /时间线|整理|梳理|脉络|来龙去脉|经过|发生了什么|前因后果/
const QUESTION = /[?？]|吗|是否|真的|怎么|如何|多少|哪|谁|什么|解释|请问|了解/

export const AGENT_MENTION = /@(agent|meerkat)\b/i

export function hasAgentMention(text: string): boolean {
  return AGENT_MENTION.test(text)
}

export function stripMention(text: string): string {
  return text.replace(/@(agent|meerkat)\b/gi, '').replace(/\s{2,}/g, ' ').trim()
}

/** Only a complete command can authorize a change. Unconsumed text is a question. */
function subscriptionIntent(request: string, title?: () => string | undefined): AgentIntent {
  const body = request.replace(COMMAND_PREFIX, '')
  const stop = CANCEL.test(body)
  const action = body.replace(stop ? CANCEL : ENABLE, '')
  // A quoted label names an action only after an explicit operator.
  const label = action !== body && QUOTED.test(action) ? action.slice(1, -1) : action
  const match = TRACK.exec(label)
  if (!match || match.index !== 0) return 'ask'
  const suffix = label.slice(match[0].length).trim()
  if (TARGET.test(stop ? suffix.replace(/了$/, '') : suffix)) return stop ? 'untrack' : 'track'
  // The named form must refer to this article, never a new target from the comment.
  if (!stop && match[0] === '持续关注' && /^[\p{L}\p{N}._+-]+$/u.test(suffix) && !QUESTION.test(suffix)) {
    return !title || title()?.includes(suffix) ? 'track' : 'ask'
  }
  return 'ask'
}

/** Supply the current title for preview and execution. Only named commands need to read it. */
export function classifyIntent(text: string, title?: () => string | undefined): AgentIntent {
  const request = stripMention(text).replace(/[。！!]+$/, '').trim()
  // The selection shortcut carries arbitrary article text after its fixed command.
  if (request.startsWith('帮我盯着这件事：')) return 'track'
  if (TRACK.test(request)) return subscriptionIntent(request, title)
  if (TIMELINE.test(request)) return 'timeline'
  return QUESTION.test(request) || QUOTED.test(request) ? 'ask' : 'timeline'
}
