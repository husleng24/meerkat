/**
 * 简报生成端口。
 *
 * 信息隐藏的关键：`ComposeInput` 里**不含 prompt**——prompt 由适配器从磁盘读取。
 * 核心只知道"要一份 markdown"，不知道模型、温度、协议（见 ARCHITECTURE.md 接缝②）。
 *
 * 这条设计让"编辑方针可改"成为可能：prompt 是内容文件，改了不需要重新编译。
 */
import type { Bucket } from '../domain/types'

export interface ComposeItem {
  title: string
  url: string
  sourceName: string
  bucket: Bucket
  publishedAt?: number
  summary: string
  score: number
  alsoIn: string[]
}

export interface ComposeInput {
  /** 例如 "2026-10-30" */
  dateLabel: string
  /** 例如 "周四" */
  weekday: string
  /**
   * 主题名（例如「芯片与算力」）。
   *
   * 简报标题必须带上它：同一台机器上可以并行多个主题，「AI 简报」只对默认主题成立。
   */
  topicName: string
  /** 这个主题的编辑重点；只影响选题与解读，不改变输出格式 */
  editorialFocus?: string
  targetMin?: number
  targetMax?: number
  bucketList?: string
  windowHours: number
  items: ComposeItem[]
  /** 传给适配器做模板替换，例如板块名映射 */
  bucketLabels: Record<Bucket, string>
}

export interface TokenUsage {
  input: number
  output: number
}

export type ComposeFailureReason =
  | 'no-key'
  | 'rate-limit'
  | 'context-overflow'
  | 'provider-error'
  | 'empty-output'
  | 'aborted'

export type ComposeResult =
  | { ok: true; markdown: string; usage: TokenUsage; model: string; finishReason?: string }
  | { ok: false; reason: ComposeFailureReason; detail: string }

/** Output limits can stop a draft before or after its first visible token. */
export function isOutputTruncated(finishReason?: string): boolean {
  return finishReason === 'length' || finishReason === 'max_tokens'
}

export interface Composer {
  readonly model: string
  compose(input: ComposeInput, signal?: AbortSignal): Promise<ComposeResult>
}
