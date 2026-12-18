export type ClaimKind = 'fact' | 'inference' | 'rumor'

const RUMOR = [
  'rumor', 'rumour', 'reportedly', 'allegedly', 'unconfirmed', 'sources say', 'it is said',
  '传闻', '据说', '据称', '网传', '未确认', '未经证实', '有小道消息'
]

const INFERENCE = [
  'may ', 'might ', 'could ', 'likely', 'probably', 'expect', 'forecast', 'predict', 'estimate',
  '可能', '预计', '或许', '有望', '看起来', '分析认为', '我认为', '判断', '推测', '似乎'
]

/** A fact here is a reported claim. It has not been independently verified. */
export function classifyClaim(title: string, body = ''): ClaimKind {
  const text = `${title}\n${body}`.toLowerCase()
  if (RUMOR.some((k) => text.includes(k))) return 'rumor'
  if (INFERENCE.some((k) => text.includes(k))) return 'inference'
  return 'fact'
}
