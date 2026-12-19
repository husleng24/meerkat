import { useEffect, useRef, useState } from 'react'
import type { DomainPayload, TopicPayload } from '../lib/ipc-types'
import type { TopicsState } from '../lib/useTopics'

interface Props {
  topics: TopicPayload[]
  domains: DomainPayload[]
  activeId: string
  onPick: (id: string) => void
  onCreate: TopicsState['create']
  onChanged: () => void
  /** 跳到「本主题的源」并聚焦到这个主题 */
  onManageSources?: (topicId: string) => void
}

/**
 * 主题管理：按领域分组列出全部主题。
 *
 * 主题是采集与简报的单位；领域只是分组。这里同时负责"把主题放进哪个领域"，
 * 因为新建主题时必须有一个归属。
 */
export function TopicManager({
  topics,
  domains,
  activeId,
  onPick,
  onCreate,
  onChanged,
  onManageSources
}: Props): React.JSX.Element {
  const [draftName, setDraftName] = useState('')
  const [draftDomain, setDraftDomain] = useState(domains[0]?.id ?? 'ai')
  const [rename, setRename] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [focusEditing, setFocusEditing] = useState<string | null>(null)
  const [focusDraft, setFocusDraft] = useState('')
  const [note, setNote] = useState('')
  const [creating, setCreating] = useState(false)
  const selection = useRef(0)
  useEffect(() => () => { selection.current++ }, [activeId])

  const api = window.meerkat?.topics
  if (!api) {
    return <p className="text-[12px] text-ink-3">预览模式下不可用：需要在桌面应用内运行。</p>
  }

  const create = async (): Promise<void> => {
    const name = draftName.trim()
    if (!name || creating) return
    const started = selection.current
    setCreating(true)
    const res = await onCreate({ id: `t-${Date.now().toString(36)}`, name, domainId: draftDomain })
    setCreating(false)
    if (res.ok) {
      setDraftName('')
      if (selection.current !== started) return
      setNote(
        res.sourceCount && res.sourceCount > 0
          ? `已创建「${name}」，按推荐加入了 ${res.sourceCount} 个事实源；下面可以增减`
          : `已创建「${name}」，暂时没有匹配的事实源；下面手动勾选或用推荐`
      )
      const select = onManageSources ?? onPick
      select(res.id)
    } else {
      setNote(res.error)
    }
  }

  const doRename = async (t: TopicPayload): Promise<void> => {
    const name = rename.trim()
    if (!name) return
    const res = await api.update({ id: t.id, name })
    setNote(res.ok ? `已改名为「${name}」` : (res.error ?? '改名失败'))
    if (res.ok) {
      setEditing(null)
      setRename('')
      onChanged()
    }
  }

  const saveFocus = async (t: TopicPayload): Promise<void> => {
    const res = await api.update({ id: t.id, editorialFocus: focusDraft.trim() })
    setNote(res.ok ? `已更新「${t.name}」的编辑重点` : (res.error ?? '保存失败'))
    if (res.ok) {
      setFocusEditing(null)
      onChanged()
    }
  }

  const remove = async (t: TopicPayload): Promise<void> => {
    try {
      const impact = await api.removalImpact(t.id)
      if (!impact) return setNote('无法确认主题的删除范围，未作更改')
      const details = `${impact.briefs} 份简报、${impact.threads} 段对话、${impact.stories} 条跟踪、${impact.evaluations} 条评测`
      if (!window.confirm(
        `永久删除主题「${t.name}」？\n将清除${details}，同时移除排程和源归属。\n事实源、素材、判断与收藏都会保留。此操作不可撤销。`
      )) return
      const res = await api.remove(t.id)
      if (!res.ok) return setNote(res.error ?? '删除失败')
      setNote(`已删除「${t.name}」`)
      onChanged()
    } catch {
      setNote('未能确认删除结果，请刷新主题列表后重试')
    }
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input
          value={draftName}
          disabled={creating}
          onChange={(e) => setDraftName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void create()
          }}
          placeholder="新主题名，例如「芯片与算力」"
          className="min-w-0 flex-1 rounded-lg border border-cream bg-white px-3 py-1.5 text-[12px] outline-none focus:border-accent"
        />
        <select
          value={draftDomain}
          disabled={creating}
          onChange={(e) => setDraftDomain(e.target.value)}
          className="rounded-lg border border-cream bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-accent"
        >
          {domains.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <button
          onClick={() => void create()}
          disabled={creating || !draftName.trim()}
          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-paper transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          新建主题
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-cream">
        {domains.map((d) => {
          const list = topics.filter((t) => t.domainId === d.id)
          return (
            <div key={d.id} className="border-b border-cream/70 last:border-b-0">
              <div className="bg-cream/40 px-3 py-1.5 text-[11px] font-semibold text-ink-3">{d.name}</div>
              {list.length === 0 && <div className="px-3 py-2 text-[11.5px] text-ink-3">这个领域还没有主题</div>}
              {list.map((t) => {
                const isActive = t.id === activeId
                return (
                  <div
                    key={t.id}
                    className={[
                      'flex flex-wrap items-center gap-2 px-3 py-2 text-[12px]',
                      isActive ? 'bg-accent-soft/50' : ''
                    ].join(' ')}
                  >
                    {editing === t.id ? (
                      <input
                        autoFocus
                        value={rename}
                        onChange={(e) => setRename(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void doRename(t)
                          if (e.key === 'Escape') setEditing(null)
                        }}
                        className="w-40 rounded border border-accent/40 px-2 py-1 text-[12px] outline-none"
                      />
                    ) : (
                      <button
                        onClick={() => onPick(t.id)}
                        className={['font-medium', isActive ? 'text-accent' : 'text-ink'].join(' ')}
                      >
                        {t.name}
                      </button>
                    )}
                    <span className="text-[11px] text-ink-3">
                      {t.sourceCount} 个事实源 · {t.hasBrief ? '已有简报' : '还没有简报'}
                    </span>
                    <span className="ml-auto flex gap-1">
                      {onManageSources && (
                        <button
                          onClick={() => onManageSources(t.id)}
                          title="选择这个主题要采集哪些事实源"
                          className="rounded border border-cream px-2 py-1 text-[10.5px] text-accent/90 transition-colors hover:border-accent hover:text-accent"
                        >
                          选事实源
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setFocusEditing(t.id)
                          setFocusDraft(t.editorialFocus ?? '')
                        }}
                        title="只影响选题与解读，不改变简报格式"
                        className="rounded border border-cream px-2 py-1 text-[10.5px] text-ink/60 transition-colors hover:border-accent hover:text-ink"
                      >
                        编辑重点
                      </button>
                      <button
                        onClick={() => {
                          setEditing(t.id)
                          setRename(t.name)
                        }}
                        className="rounded border border-cream px-2 py-1 text-[10.5px] text-ink/60 transition-colors hover:border-accent hover:text-ink"
                      >
                        改名
                      </button>
                      <button
                        onClick={() => void remove(t)}
                        disabled={topics.length <= 1}
                        className="rounded border border-cream px-2 py-1 text-[10.5px] text-ink-3 transition-colors hover:border-alert hover:text-alert disabled:opacity-40"
                      >
                        删除
                      </button>
                    </span>

                    {focusEditing === t.id ? (
                      <div className="w-full">
                        <textarea
                          autoFocus
                          rows={2}
                          maxLength={200}
                          value={focusDraft}
                          onChange={(e) => setFocusDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setFocusEditing(null)
                            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void saveFocus(t)
                          }}
                          placeholder="例如：只保留 AI/Agent 创业公司：融资、估值、裁员、倒闭、转型、负面；不要大公司模型发布。"
                          className="mt-1 w-full resize-y rounded-lg border border-accent/40 bg-white px-2.5 py-1.5 text-[11.5px] leading-relaxed outline-none"
                        />
                        <div className="mt-1 flex items-center gap-2">
                          <button
                            onClick={() => void saveFocus(t)}
                            className="rounded bg-ink px-2 py-1 text-[10.5px] text-paper transition-opacity hover:opacity-90"
                          >
                            保存
                          </button>
                          <button
                            onClick={() => setFocusEditing(null)}
                            className="rounded border border-cream px-2 py-1 text-[10.5px] text-ink-3 hover:text-ink"
                          >
                            取消
                          </button>
                          <span className="text-[10px] tabular-nums text-ink-3">{focusDraft.length}/200</span>
                          <span className="text-[10px] text-ink-3">只影响选题与解读，不改简报格式</span>
                        </div>
                      </div>
                    ) : (
                      t.editorialFocus && (
                        <p className="w-full truncate text-[10.5px] text-ink-3" title={t.editorialFocus}>
                          编辑重点：{t.editorialFocus}
                        </p>
                      )
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
      {note && <p className="mt-2 text-[11px] text-ink-3">{note}</p>}
    </div>
  )
}
