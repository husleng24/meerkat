// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { prepareTrial } from '../scripts/trial/seed'
import { taskCard } from '../scripts/trial/cards'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { productHistory } from '../src/app/product-watch'

it('B 组不读取个人匹配，原文仅在本题离线范围内打开', async () => {
  const card = taskCard('甲')
  const store = createMemoryStore()
  onTestFinished(() => { store.close(); vi.unstubAllGlobals() })
  prepareTrial(store, card)
  const recheck = vi.fn()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('meerkat', { stories: {
    list: async () => store.stories.summaries(),
    productHistory: async ({ id }: { id: string }) => productHistory(store, id, 0),
    recheck
  } })
  document.body.innerHTML = '<div id="root"></div>'
  location.hash = encodeURIComponent(JSON.stringify({ mode: 'B', card }))
  await act(async () => {
    const { root } = await import('../scripts/trial/view')
    onTestFinished(async () => { await act(async () => root.unmount()) })
  })
  expect(recheck).not.toHaveBeenCalled()
  expect(document.body.textContent).not.toMatch(/个人条件|规则核对|参考处置/)
  const beta = card.records[0]!
  const link = document.querySelector<HTMLAnchorElement>('a[href="' + beta.url + '"]')!
  const dialog = document.querySelector('dialog')!
  dialog.showModal = vi.fn()
  async function follow() {
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => { link.dispatchEvent(click) })
    expect(click.defaultPrevented).toBe(true)
  }
  await follow()
  expect(dialog.textContent).toContain(beta.summary)
  expect(dialog.textContent).toContain(beta.url)
  link.href = 'https://example.invalid/'
  await follow()
  expect(dialog.textContent).toContain('本题不提供该链接的材料')
  expect(dialog.textContent).not.toContain(beta.url)
})
