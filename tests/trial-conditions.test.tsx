// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryStore } from '../src/adapters/store-sqlite/store'
import { productHistory } from '../src/app/product-watch'
import { productRecheck, reviewProduct } from '../src/app/review-product'
import { taskCard } from '../scripts/trial/cards'
import { prepareTrial } from '../scripts/trial/seed'

it('C 在同一作答区只增加条件和核对结果，计时期间不展示处置入口和整批复制', async () => {
  const store = createMemoryStore()
  onTestFinished(() => { store.close(); vi.unstubAllGlobals() })
  const card = taskCard('丙')
  const id = prepareTrial(store, card)
  const recheck = vi.fn(async () => productRecheck(store, id))
  const save = vi.fn(async (command) => reviewProduct(store, command))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('meerkat', { stories: {
    list: async () => store.stories.summaries(),
    productHistory: async () => productHistory(store, id, 0),
    recheck, reviewProduct: save
  } })
  document.body.innerHTML = '<div id="root"></div>'
  location.hash = encodeURIComponent(JSON.stringify({ mode: 'C', card }))
  await act(async () => {
    const { root } = await import('../scripts/trial/view')
    onTestFinished(async () => { await act(async () => root.unmount()) })
  })
  expect(recheck).toHaveBeenCalledWith({ id })
  expect(document.body.textContent).not.toMatch(/我的判断|处置依据|复制公开说明|参考处置|安排重测/)
  expect(document.body.textContent).toContain('查找与复制依据')
  expect(document.body.textContent).toContain('设置个人条件')
  expect(document.querySelector('[aria-label="本题作答"]')).not.toBeNull()
  const select = document.querySelector('select')!
  await act(async () => {
    select.value = 'mcp-skills'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === '保存条件')!.click())
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ preference: expect.objectContaining({ condition: 'mcp-skills' }) }))
  expect(document.body.textContent).toContain('规则核对')
  expect(store.rechecks.latest(id)).toBeUndefined()
})
