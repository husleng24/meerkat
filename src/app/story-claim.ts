import type { StoryWatch } from '../core/domain/types'
import { condition, proposition } from '../core/domain/story-claim'

export { inspect } from '../core/domain/story-claim'

export const labels = {
  correction: '更正或撤回', trial: '开放测试', completed: '明确的事件进展', release: '正式发布或可用', negative: '明确否定'
}

export function watchConditionError(watch: StoryWatch): string | undefined {
  if (!watch.condition?.trim()) return watch.mode === 'condition' ? '请填写等待的条件' : undefined
  if (!condition(watch.condition)) return '无法识别等待条件，请写明关键词、版本或动作，例如“正式发布”或“撤回支持”'
}

export function watchConditionHint(watch: StoryWatch): string | undefined {
  const goal = condition(watch.condition ?? '')
  if (!goal) return
  let action = goal.phase ? labels[goal.phase] : '明确进展'
  if (goal.withdrawn) action = '撤回或停止支持'
  if (goal.restored) action = '恢复支持或重新发布'
  return '等待' + action + '，同时核对指定的关键词、范围和版本'
}

export function watchJudgmentHint(judgment: string): string | undefined {
  if (!proposition(judgment)) return '当前只能核对明确的支持、发布或完成判断，请写明对象和肯定或否定方向'
}
