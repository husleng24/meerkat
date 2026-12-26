/**
 * 反馈：组装材料、写文件、放剪贴板。
 *
 * 只做"生成材料"这件事，不做"提交"——因为没有服务器。
 * 一个点了没反应的提交按钮比没有按钮更糟。
 */
import { app, clipboard, shell } from 'electron'
import { homedir } from 'node:os'
import { redactPath } from '../app/diagnostic'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { buildFeedback, compactDiagnostics, issueUrl, FEEDBACK_REPO, type FeedbackCategory } from '../app/feedback'
import { collectDiagnostic } from './diagnostic'
import { log } from './log'
import type { Store } from '../core/ports/store'

export interface ComposeInput {
  category: FeedbackCategory
  message: string
  includeDiagnostics: boolean
}

export interface ComposeOutput {
  ok: boolean
  title?: string
  body?: string
  issueUrl?: string
  error?: string
}

export function composeFeedback(store: Store, input: ComposeInput): ComposeOutput {
  const result = buildFeedback({
    category: input.category,
    message: redactPath(input.message, homedir()),
    appVersion: app.getVersion(),
    platform: `${process.platform} ${process.arch}`,
    ...(input.includeDiagnostics
      ? { diagnostics: compactDiagnostics(collectDiagnostic(store, { runs: 3, logLines: 60 })) }
      : {}),
    now: Date.now()
  })
  if (!result.ok) return { ok: false, error: result.error }
  const url = issueUrl(FEEDBACK_REPO, result.text)
  return {
    ok: true,
    title: result.text.title,
    body: result.text.body,
    ...(url ? { issueUrl: url } : {})
  }
}

export function saveFeedback(title: string, body: string): { ok: boolean; path?: string; error?: string } {
  try {
    const dir = join(app.getPath('documents'), 'Meerkat')
    mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    const file = join(dir, `反馈-${stamp}.md`)
    writeFileSync(file, redactPath(`# ${title}\n\n${body}\n`, homedir()), 'utf8')
    shell.showItemInFolder(file)
    log('info', `反馈材料已保存：${file}`)
    return { ok: true, path: file }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export function copyFeedback(text: string): { ok: boolean; error?: string } {
  try {
    clipboard.writeText(redactPath(text, homedir()))
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** 供界面显示：路径里的用户名不进界面文案 */
export function documentsFeedbackDir(): string {
  return join(dirname(join(app.getPath('documents'), 'Meerkat', 'x')), '')
}
